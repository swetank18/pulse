#include "task.h"

#include <errno.h>
#include <signal.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <sys/neutrino.h>
#include <sys/siginfo.h>

#include "trace.h"

#define PULSE_CODE_RELEASE (_PULSE_CODE_MINAVAIL + 0)

typedef unsigned __int128 u128;

uint64_t pulse_released_jobs(const pulse_timebase_t *tb, uint32_t period_us)
{
    if (tb->end_ns <= tb->start_ns) return 0;
    return (tb->end_ns - tb->start_ns) / ((uint64_t)period_us * 1000u);
}

/* CLOCK_MONOTONIC nanoseconds -> ClockCycles() value, using the shared anchor. */
static uint64_t mono_to_cycles(const pulse_timebase_t *tb, uint64_t ns)
{
    if (ns <= tb->mono0_ns) return tb->cyc0;
    return tb->cyc0 + (uint64_t)((u128)(ns - tb->mono0_ns) * tb->cps / 1000000000u);
}

static void spin_until(uint64_t cycles)
{
    while (ClockCycles() < cycles) {
    }
}

static void *task_main(void *arg)
{
    pulse_task_t *t = arg;
    const pulse_timebase_t *tb = t->tb;
    const uint64_t period_ns = (uint64_t)t->spec.period_us * 1000u;
    const uint64_t deadline_cycles = (uint64_t)((u128)t->spec.deadline_us * tb->cps / 1000000u);
    const uint64_t work_cycles = (uint64_t)((u128)t->spec.work_us * tb->cps / 1000000u);

    struct sigevent ev;
    SIGEV_PULSE_INIT(&ev, t->coid, t->spec.priority, PULSE_CODE_RELEASE, 0);
    timer_t timer;
    if (timer_create(CLOCK_MONOTONIC, &ev, &timer) == -1) {
        atomic_store(&t->error, errno);
        atomic_store(&t->finished, 1);
        return NULL;
    }

    for (uint64_t k = 1;; k++) {
        const uint64_t release_ns = tb->start_ns + k * period_ns;
        if (release_ns > tb->end_ns) break;

        /* Absolute one-shot: a release already in the past fires at once (overrun case). */
        struct itimerspec its = { 0 };
        its.it_value.tv_sec = (time_t)(release_ns / 1000000000u);
        its.it_value.tv_nsec = (long)(release_ns % 1000000000u);
        if (timer_settime(timer, TIMER_ABSTIME, &its, NULL) == -1) {
            atomic_store(&t->error, errno);
            break;
        }

        struct _pulse pulse;
        for (;;) {
            if (MsgReceivePulse(t->chid, &pulse, sizeof pulse, NULL) == -1) {
                if (errno == EINTR) continue;
                atomic_store(&t->error, errno);
                goto out;
            }
            if (pulse.code == PULSE_CODE_RELEASE) break;
        }

        if (t->spec.traced) pulse_trace_user(PULSE_EV_RELEASE, (uint32_t)k, 0);

        /* The job: fixed compute, standing in for a control law. */
        spin_until(ClockCycles() + work_cycles);

        const uint64_t done = ClockCycles();
        const uint64_t release_cyc = mono_to_cycles(tb, release_ns);
        const uint64_t lat_cyc = done > release_cyc ? done - release_cyc : 0;
        const uint32_t lat_us = pulse_cycles_to_us_ceil(lat_cyc, tb->cps);

        if (t->spec.traced) pulse_trace_user(PULSE_EV_DONE, (uint32_t)k, lat_us);

        const uint64_t n = atomic_load_explicit(&t->completed, memory_order_relaxed);
        if (n < t->capacity) {
            t->lat_us[n] = lat_us;
            if (lat_cyc > deadline_cycles) atomic_fetch_add_explicit(&t->late, 1, memory_order_relaxed);
            atomic_store_explicit(&t->completed, n + 1, memory_order_release);
        }
    }
out:
    timer_delete(timer);
    atomic_store(&t->finished, 1);
    return NULL;
}

int pulse_task_start(pulse_task_t *t, const pulse_task_spec_t *spec, const pulse_timebase_t *tb)
{
    memset(t, 0, sizeof *t);
    t->spec = *spec;
    t->tb = tb;
    t->chid = t->coid = -1;

    t->capacity = pulse_released_jobs(tb, spec->period_us) + 1;
    t->lat_us = calloc(t->capacity, sizeof t->lat_us[0]);
    if (!t->lat_us) return ENOMEM;
    memset(t->lat_us, 0xff, t->capacity * sizeof t->lat_us[0]); /* touch every page now */

    /* Private channel; the timer sends pulses over a side-channel connection to it. */
    t->chid = ChannelCreate(_NTO_CHF_PRIVATE);
    if (t->chid == -1) return errno;
    t->coid = ConnectAttach(0, 0, t->chid, _NTO_SIDE_CHANNEL, 0);
    if (t->coid == -1) return errno;

    pthread_attr_t attr;
    pthread_attr_init(&attr);
    pthread_attr_setinheritsched(&attr, PTHREAD_EXPLICIT_SCHED);
    pthread_attr_setschedpolicy(&attr, SCHED_FIFO);
    struct sched_param sp = { .sched_priority = spec->priority };
    pthread_attr_setschedparam(&attr, &sp);
    const int rc = pthread_create(&t->thread, &attr, task_main, t);
    pthread_attr_destroy(&attr);
    if (rc != EOK) return rc;

    char name[_NTO_THREAD_NAME_MAX];
    strncpy(name, spec->task_id, sizeof name - 1);
    name[sizeof name - 1] = '\0';
    pthread_setname_np(t->thread, name); /* shows up in pidin and the System Profiler */
    return 0;
}

void pulse_task_result(pulse_task_t *t, pulse_task_result_t *out)
{
    const uint64_t done = atomic_load_explicit(&t->completed, memory_order_acquire);
    const uint64_t late = atomic_load_explicit(&t->late, memory_order_relaxed);
    const uint64_t released = pulse_released_jobs(t->tb, t->spec.period_us);
    const uint64_t unfinished = released > done ? released - done : 0;

    memset(out, 0, sizeof *out);
    out->task_id = t->spec.task_id;
    out->priority = t->spec.priority;
    out->period_us = t->spec.period_us;
    out->deadline_us = t->spec.deadline_us;
    out->samples = done;
    out->deadline_misses = late + unfinished;
    pulse_stats_compute(t->lat_us, (size_t)done, &out->stats);
}
