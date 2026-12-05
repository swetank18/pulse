/*
 * Periodic real-time task runtime for pulse-core (QNX 8.0 only).
 *
 * Each task is one thread with:
 *   - SCHED_FIFO at its own priority                  (pthread_attr_setschedparam)
 *   - a private channel and a POSIX timer that wakes   (ChannelCreate, ConnectAttach,
 *     it with a pulse at the task's own priority        timer_create + SIGEV_PULSE_INIT,
 *                                                        MsgReceivePulse)
 *   - ClockCycles() timestamps at completion.
 *
 * Releases are absolute: job k is released at start + k * period on CLOCK_MONOTONIC, and the
 * timer is re-armed with TIMER_ABSTIME for each job. A periodic timer whose period the kernel
 * rounds to the tick would drift away from start + k * period and inflate latency over a long
 * run; absolute releases cannot drift. Latency = completion - scheduled release, so timer
 * latency, the tick, preemption and the job's own work all count.
 */
#ifndef PULSE_TASK_H
#define PULSE_TASK_H

#include <pthread.h>
#include <stdatomic.h>
#include <stdint.h>

#include "evidence.h"

typedef struct {
    const char *task_id;
    int priority;
    uint32_t period_us;
    uint32_t deadline_us;
    uint32_t work_us; /* simulated compute per job (busy loop on ClockCycles) */
    int traced;       /* emit user trace events at release and completion */
} pulse_task_spec_t;

/* Shared time base: one (ClockCycles, CLOCK_MONOTONIC) pair taken together at startup. */
typedef struct {
    uint64_t cps;      /* cycles per second, from the system page */
    uint64_t cyc0;     /* ClockCycles() ... */
    uint64_t mono0_ns; /* ... and CLOCK_MONOTONIC read right after it */
    uint64_t start_ns; /* CLOCK_MONOTONIC; job k is released at start_ns + k * period */
    uint64_t end_ns;   /* jobs released after this are not run */
} pulse_timebase_t;

typedef struct {
    pulse_task_spec_t spec;
    const pulse_timebase_t *tb;

    pthread_t thread;
    int chid;
    int coid;

    /* Written by the task thread. `completed` is published with release ordering after the
     * sample is stored, so the main thread can snapshot a task that never finished. */
    uint32_t *lat_us;
    uint64_t capacity;
    _Atomic uint64_t completed;
    _Atomic uint64_t late;
    _Atomic int finished;
    _Atomic int error; /* errno-style code if the thread failed */
} pulse_task_t;

/* Jobs released in (start_ns, end_ns] for a period. */
uint64_t pulse_released_jobs(const pulse_timebase_t *tb, uint32_t period_us);

/* Starts the task thread. Returns 0 or an errno value. */
int pulse_task_start(pulse_task_t *t, const pulse_task_spec_t *spec, const pulse_timebase_t *tb);

/*
 * Fills the evidence entry from a snapshot of what the thread has published. Safe to call
 * while the thread is still running (a starved task). Released but unfinished jobs count as
 * deadline misses.
 */
void pulse_task_result(pulse_task_t *t, pulse_task_result_t *out);

#endif
