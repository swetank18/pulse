/*
 * pulse-core: periodic real-time control workload on QNX 8.0 that measures its own timing
 * and writes one evidence record (contracts/evidence.schema.json v1.0) per run.
 *
 * Works alone in a terminal: it prints a per-task summary to stderr, and the evidence JSON to
 * the --out file. The host collector and Forge are optional consumers.
 *
 * Fault injection is NOT done here: pulse-load (sim/qnx-load) runs beside pulse-core, and the
 * operator names the faults with -f so the record says what the run was exposed to.
 */
#include <errno.h>
#include <inttypes.h>
#include <pthread.h>
#include <sched.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <sys/mman.h>
#include <sys/neutrino.h>
#include <sys/syspage.h>
#include <sys/utsname.h>

#include "evidence.h"
#include "task.h"
#include "trace.h"

#define PULSE_CORE_VERSION "0.1.0"
#define STARTUP_NS 50000000ull   /* first releases 50 ms after setup, so all threads are waiting */
#define MAX_DURATION_S 3600u

/* The control workload. task_id and timing match the requirements in demo-data and vectors. */
static const pulse_task_spec_t TASKS[] = {
    /* task_id         prio  period   deadline  work  traced */
    { "brake_ctrl",      50,   1000,     2000,   100,  1 },
    { "sensor_fusion",   40,   5000,     5000,   600,  0 },
    { "logger",          10, 100000,   100000,  2000,  0 },
};
#define N_TASKS (int)(sizeof TASKS / sizeof TASKS[0])

typedef struct {
    const char *out;
    const char *run_id;
    const char *build_id;
    const char *target;
    const char *qnx_version;
    const char *trace_file;
    uint32_t duration_s;
    uint32_t trace_s;
    const char *faults[PULSE_MAX_FAULTS];
    int n_faults;
} options_t;

static void usage(FILE *f, const char *prog)
{
    fprintf(f,
            "usage: %s -o FILE [options]\n"
            "  -o FILE     evidence JSON output (\"-\" for stdout)\n"
            "  -d SECONDS  run length (default 60, max %u)\n"
            "  -b ID       build_id (default \"dev\")\n"
            "  -r ID       run_id (default <UTC time>-<target>)\n"
            "  -t TARGET   target name (default qemu-x86_64 or rpi5-aarch64 by CPU)\n"
            "  -q VERSION  qnx_version (default from uname, e.g. 8.0)\n"
            "  -f FAULT    fault applied by pulse-load during the run; repeat for several\n"
            "  -T FILE     kernel trace: start `tracelogger -d1 -n 0 -f FILE &` first\n"
            "  -s SECONDS  how long to trace, from the first release (default 2)\n"
            "Needs root (or the priority and trace abilities) for SCHED_FIFO and tracing.\n",
            prog, MAX_DURATION_S);
}

static int parse_u32(const char *s, uint32_t lo, uint32_t hi, uint32_t *out)
{
    char *end;
    errno = 0;
    const unsigned long v = strtoul(s, &end, 10);
    if (errno || *end || end == s || v < lo || v > hi) return -1;
    *out = (uint32_t)v;
    return 0;
}

static uint64_t mono_ns(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000u + (uint64_t)ts.tv_nsec;
}

static void sleep_until_ns(uint64_t ns)
{
    struct timespec ts = { .tv_sec = (time_t)(ns / 1000000000u), .tv_nsec = (long)(ns % 1000000000u) };
    while (clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &ts, NULL) == EINTR) {
    }
}

static const char *default_target(void)
{
#if defined(__aarch64__)
    return "rpi5-aarch64";
#else
    return "qemu-x86_64";
#endif
}

/* "8.0.0" -> "8.0" */
static void qnx_version_from_uname(char *buf, size_t len)
{
    struct utsname u;
    if (uname(&u) == -1) { snprintf(buf, len, "8.0"); return; }
    snprintf(buf, len, "%s", u.release);
    char *dot = strchr(buf, '.');
    if (dot && (dot = strchr(dot + 1, '.'))) *dot = '\0';
}

static int parse_args(int argc, char **argv, options_t *o)
{
    *o = (options_t){ .build_id = "dev", .duration_s = 60, .trace_s = 2 };
    int c;
    while ((c = getopt(argc, argv, "o:d:b:r:t:q:f:T:s:h")) != -1) {
        switch (c) {
        case 'o': o->out = optarg; break;
        case 'b': o->build_id = optarg; break;
        case 'r': o->run_id = optarg; break;
        case 't': o->target = optarg; break;
        case 'q': o->qnx_version = optarg; break;
        case 'T': o->trace_file = optarg; break;
        case 'd':
            if (parse_u32(optarg, 1, MAX_DURATION_S, &o->duration_s)) {
                fprintf(stderr, "-d: whole seconds, 1 to %u\n", MAX_DURATION_S);
                return -1;
            }
            break;
        case 's':
            if (parse_u32(optarg, 1, MAX_DURATION_S, &o->trace_s)) {
                fprintf(stderr, "-s: whole seconds, 1 to %u\n", MAX_DURATION_S);
                return -1;
            }
            break;
        case 'f':
            if (!pulse_valid_fault(optarg)) {
                fprintf(stderr, "-f %s: fault names are [a-z0-9_], 1 to 64 chars\n", optarg);
                return -1;
            }
            for (int i = 0; i < o->n_faults; i++)
                if (strcmp(o->faults[i], optarg) == 0) goto next; /* schema wants unique items */
            if (o->n_faults == PULSE_MAX_FAULTS) {
                fprintf(stderr, "-f: at most %d faults\n", PULSE_MAX_FAULTS);
                return -1;
            }
            o->faults[o->n_faults++] = optarg;
        next:
            break;
        case 'h': usage(stdout, argv[0]); exit(0);
        default: return -1;
        }
    }
    if (optind != argc || !o->out) return -1;
    if (!o->target) o->target = default_target();
    if (!pulse_valid_target(o->target)) {
        fprintf(stderr, "-t %s: targets are [a-z0-9_-], starting with a letter or digit\n", o->target);
        return -1;
    }
    if (!pulse_valid_id(o->build_id) || (o->run_id && !pulse_valid_id(o->run_id))) {
        fprintf(stderr, "run_id and build_id: [A-Za-z0-9._-], up to 64 chars\n");
        return -1;
    }
    if (o->qnx_version && (!*o->qnx_version || strlen(o->qnx_version) > 32)) {
        fprintf(stderr, "-q: 1 to 32 chars\n");
        return -1;
    }
    if (o->trace_file && (!*o->trace_file || strlen(o->trace_file) > 256)) {
        fprintf(stderr, "-T: 1 to 256 chars\n");
        return -1;
    }
    return 0;
}

static void print_summary(FILE *f, const pulse_evidence_t *ev)
{
    fprintf(f, "\n%-14s %4s %8s %8s %7s %7s %7s %7s %7s %6s\n", "task", "prio", "period", "samples",
            "min", "p50", "p99", "max", "jitter", "misses");
    for (int i = 0; i < ev->n_tasks; i++) {
        const pulse_task_result_t *t = &ev->tasks[i];
        if (t->samples == 0) {
            fprintf(f, "%-14s %4d %8" PRIu32 " %8s %7s %7s %7s %7s %7s %6" PRIu64 "\n", t->task_id, t->priority,
                    t->period_us, "0", "-", "-", "-", "-", "-", t->deadline_misses);
            continue;
        }
        fprintf(f, "%-14s %4d %8" PRIu32 " %8" PRIu64 " %7" PRIu32 " %7" PRIu32 " %7" PRIu32 " %7" PRIu32 " %7" PRIu32
                   " %6" PRIu64 "\n",
                t->task_id, t->priority, t->period_us, t->samples, t->stats.min_us, t->stats.p50_us,
                t->stats.p99_us, t->stats.max_us, t->stats.jitter_us, t->deadline_misses);
    }
    fprintf(f, "(all times in microseconds; latency = completion - scheduled release)\n");
}

int main(int argc, char **argv)
{
    options_t o;
    if (parse_args(argc, argv, &o)) {
        usage(stderr, argv[0]);
        return 2;
    }

    char qnx_version[33];
    if (o.qnx_version) snprintf(qnx_version, sizeof qnx_version, "%s", o.qnx_version);
    else qnx_version_from_uname(qnx_version, sizeof qnx_version);

    const time_t wall = time(NULL);
    char started_at[32], run_id_buf[80];
    strftime(started_at, sizeof started_at, "%Y-%m-%dT%H:%M:%SZ", gmtime(&wall));
    if (!o.run_id) {
        char stamp[24];
        strftime(stamp, sizeof stamp, "%Y%m%dT%H%M%SZ", gmtime(&wall));
        snprintf(run_id_buf, sizeof run_id_buf, "%s-%s", stamp, o.target);
        run_id_buf[64] = '\0'; /* id pattern allows 64 chars */
        o.run_id = run_id_buf;
    }

    /* Keep every page resident: a page fault inside a job would show up as latency. */
    if (mlockall(MCL_CURRENT | MCL_FUTURE) == -1)
        fprintf(stderr, "pulse-core: warning: mlockall: %s\n", strerror(errno));

    /* The supervisor thread outranks every task, so it can always end the run on time. */
    int top = 0;
    for (int i = 0; i < N_TASKS; i++)
        if (TASKS[i].priority > top) top = TASKS[i].priority;
    struct sched_param sp = { .sched_priority = top + 1 };
    int rc = pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
    if (rc != EOK) {
        fprintf(stderr, "pulse-core: SCHED_FIFO %d: %s (run as root?)\n", top + 1, strerror(rc));
        return 1;
    }

    pulse_timebase_t tb;
    tb.cps = SYSPAGE_ENTRY(qtime)->cycles_per_sec;
    tb.cyc0 = ClockCycles();
    tb.mono0_ns = mono_ns(); /* read second: release times map slightly early, never late */
    tb.start_ns = tb.mono0_ns + STARTUP_NS;
    tb.end_ns = tb.start_ns + (uint64_t)o.duration_s * 1000000000u;

    struct _clockperiod tick = { 0 };
    ClockPeriod(CLOCK_MONOTONIC, NULL, &tick, 0);
    fprintf(stderr, "pulse-core %s: run %s, build %s, target %s, QNX %s, %" PRIu32 " s, tick %lu ns, %" PRIu64
                    " cycles/s\n",
            PULSE_CORE_VERSION, o.run_id, o.build_id, o.target, qnx_version, o.duration_s,
            (unsigned long)tick.nsec, tb.cps);
    for (int i = 0; i < o.n_faults; i++) fprintf(stderr, "  fault declared: %s\n", o.faults[i]);

    static pulse_task_t tasks[N_TASKS];
    for (int i = 0; i < N_TASKS; i++) {
        rc = pulse_task_start(&tasks[i], &TASKS[i], &tb);
        if (rc) {
            fprintf(stderr, "pulse-core: start %s: %s\n", TASKS[i].task_id, strerror(rc));
            return 1;
        }
    }

    int traced = 0;
    if (o.trace_file) {
        rc = pulse_trace_start();
        if (rc) fprintf(stderr, "pulse-core: warning: kernel trace not started: %s\n", strerror(rc));
        else traced = 1;
    }
    if (traced) {
        uint64_t trace_end = tb.start_ns + (uint64_t)o.trace_s * 1000000000u;
        if (trace_end > tb.end_ns) trace_end = tb.end_ns;
        sleep_until_ns(trace_end);
        pulse_trace_stop();
        fprintf(stderr, "pulse-core: kernel trace stopped after %" PRIu32 " s -> %s\n",
                o.trace_s < o.duration_s ? o.trace_s : o.duration_s, o.trace_file);
    }

    sleep_until_ns(tb.end_ns);

    /* Grace period for jobs released just before the end. A task starved by a higher
     * priority hog may never finish: its snapshot is taken anyway, and its unfinished
     * released jobs count as deadline misses. */
    uint32_t max_deadline_us = 0;
    for (int i = 0; i < N_TASKS; i++)
        if (TASKS[i].deadline_us > max_deadline_us) max_deadline_us = TASKS[i].deadline_us;
    const uint64_t give_up = tb.end_ns + (uint64_t)max_deadline_us * 1000u + 1000000000u;
    for (;;) {
        int running = 0;
        for (int i = 0; i < N_TASKS; i++) running += !atomic_load(&tasks[i].finished);
        if (!running) break;
        if (mono_ns() >= give_up) {
            fprintf(stderr, "pulse-core: warning: %d task(s) still running after the grace period\n", running);
            break;
        }
        sleep_until_ns(mono_ns() + 10000000u);
    }

    pulse_evidence_t ev = {
        .run_id = o.run_id,
        .build_id = o.build_id,
        .target = o.target,
        .qnx_version = qnx_version,
        .started_at = started_at,
        .duration_s = o.duration_s,
        .n_faults = o.n_faults,
        .n_tasks = N_TASKS,
        .trace_file = traced ? o.trace_file : NULL,
        .trace_task_id = NULL,
        .producer_version = PULSE_CORE_VERSION,
    };
    memcpy(ev.faults, o.faults, sizeof o.faults);
    int failed = 0;
    for (int i = 0; i < N_TASKS; i++) {
        const int err = atomic_load(&tasks[i].error);
        if (err) {
            fprintf(stderr, "pulse-core: %s failed: %s\n", TASKS[i].task_id, strerror(err));
            failed = 1;
        }
        if (TASKS[i].traced && !ev.trace_task_id) ev.trace_task_id = TASKS[i].task_id;
        pulse_task_result(&tasks[i], &ev.tasks[i]);
    }
    if (failed) return 1; /* a broken task's numbers would be misleading evidence */

    print_summary(stderr, &ev);

    /* Write to a temp file and rename, so a collector never reads a half-written record. */
    if (strcmp(o.out, "-") == 0) {
        if (pulse_evidence_write(stdout, &ev) || fflush(stdout)) return 1;
    } else {
        char tmp[512];
        snprintf(tmp, sizeof tmp, "%s.tmp", o.out);
        FILE *f = fopen(tmp, "w");
        if (!f) { perror(tmp); return 1; }
        const int werr = pulse_evidence_write(f, &ev);
        if (fclose(f) || werr || rename(tmp, o.out)) {
            perror(o.out);
            unlink(tmp);
            return 1;
        }
        fprintf(stderr, "pulse-core: evidence -> %s\n", o.out);
    }
    /* Threads of a starved task may still exist; exit() ends the whole process. */
    exit(0);
}
