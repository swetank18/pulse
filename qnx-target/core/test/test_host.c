/*
 * Host unit tests for the portable parts of pulse-core (stats.c, evidence.c).
 * Writes sample evidence files into the folder given as argv[1]; `make host-test` then runs
 * contracts/tools/validate.py on them, so the writer is checked against the real schema.
 */
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "evidence.h"
#include "stats.h"

static int failures;

#define CHECK(cond)                                                              \
    do {                                                                         \
        if (!(cond)) {                                                           \
            fprintf(stderr, "%s:%d: CHECK failed: %s\n", __FILE__, __LINE__, #cond); \
            failures++;                                                          \
        }                                                                        \
    } while (0)

#define CHECK_EQ(a, b)                                                                            \
    do {                                                                                          \
        const uint64_t a_ = (uint64_t)(a), b_ = (uint64_t)(b);                                     \
        if (a_ != b_) {                                                                           \
            fprintf(stderr, "%s:%d: %s == %" PRIu64 ", expected %" PRIu64 "\n", __FILE__, __LINE__, #a, a_, b_); \
            failures++;                                                                           \
        }                                                                                         \
    } while (0)

static void test_stats_empty(void)
{
    pulse_stats_t s = { 1, 1, 1, 1, 1 };
    pulse_stats_compute(NULL, 0, &s);
    CHECK_EQ(s.min_us, 0);
    CHECK_EQ(s.max_us, 0);
    CHECK_EQ(s.jitter_us, 0);
}

static void test_stats_single(void)
{
    uint32_t v[] = { 42 };
    pulse_stats_t s;
    pulse_stats_compute(v, 1, &s);
    CHECK_EQ(s.min_us, 42);
    CHECK_EQ(s.p50_us, 42);
    CHECK_EQ(s.p99_us, 42);
    CHECK_EQ(s.max_us, 42);
    CHECK_EQ(s.jitter_us, 0);
}

static void test_stats_nearest_rank(void)
{
    /* 1..100 shuffled: p50 is rank 50, p99 rank 99. */
    uint32_t v[100];
    for (int i = 0; i < 100; i++) v[i] = (uint32_t)((i * 37) % 100 + 1);
    pulse_stats_t s;
    pulse_stats_compute(v, 100, &s);
    CHECK_EQ(s.min_us, 1);
    CHECK_EQ(s.p50_us, 50);
    CHECK_EQ(s.p99_us, 99);
    CHECK_EQ(s.max_us, 100);
    /* population sd of 1..100 = sqrt(833.25) = 28.866 -> 29 */
    CHECK_EQ(s.jitter_us, 29);

    /* n = 10: p50 rank 5, p99 rank ceil(9.9) = 10. */
    uint32_t w[] = { 10, 9, 8, 7, 6, 5, 4, 3, 2, 1 };
    pulse_stats_compute(w, 10, &s);
    CHECK_EQ(s.p50_us, 5);
    CHECK_EQ(s.p99_us, 10);
    /* n = 3: p50 rank ceil(1.5) = 2. */
    uint32_t x[] = { 300, 100, 200 };
    pulse_stats_compute(x, 3, &s);
    CHECK_EQ(s.p50_us, 200);
    CHECK_EQ(s.p99_us, 300);
}

static void test_stats_jitter_exact(void)
{
    /* {2,4,4,4,5,5,7,9}: sd exactly 2, must not round up to 3. */
    uint32_t v[] = { 2, 4, 4, 4, 5, 5, 7, 9 };
    pulse_stats_t s;
    pulse_stats_compute(v, 8, &s);
    CHECK_EQ(s.jitter_us, 2);
    /* {0, 1}: sd 0.5 -> 1. */
    uint32_t w[] = { 0, 1 };
    pulse_stats_compute(w, 2, &s);
    CHECK_EQ(s.jitter_us, 1);
    /* All equal: 0. */
    uint32_t x[] = { 7, 7, 7, 7 };
    pulse_stats_compute(x, 4, &s);
    CHECK_EQ(s.jitter_us, 0);
    /* Extremes: {0, UINT32_MAX}: sd = 2147483647.5 -> 2147483648, no overflow. */
    uint32_t y[] = { 0, UINT32_MAX };
    pulse_stats_compute(y, 2, &s);
    CHECK_EQ(s.jitter_us, 2147483648u);
}

static void test_cycles_to_us(void)
{
    CHECK_EQ(pulse_cycles_to_us_ceil(0, 1000000000u), 0);
    CHECK_EQ(pulse_cycles_to_us_ceil(1, 1000000000u), 1);    /* 1 ns -> 1 us, rounded up */
    CHECK_EQ(pulse_cycles_to_us_ceil(1000, 1000000000u), 1);
    CHECK_EQ(pulse_cycles_to_us_ceil(1001, 1000000000u), 2);
    CHECK_EQ(pulse_cycles_to_us_ceil(54000000, 54000000u), 1000000); /* Pi 5 generic timer */
    CHECK_EQ(pulse_cycles_to_us_ceil(UINT64_MAX, 1000u), UINT32_MAX); /* saturates */
}

static void test_validators(void)
{
    CHECK(pulse_valid_id("run-0007"));
    CHECK(pulse_valid_id("20261114T101500Z-qemu-x86_64"));
    CHECK(pulse_valid_id("a1b2c3d"));
    CHECK(!pulse_valid_id(""));
    CHECK(!pulse_valid_id("-run"));
    CHECK(!pulse_valid_id("run 7"));
    char long_id[66];
    memset(long_id, 'a', 65);
    long_id[65] = '\0';
    CHECK(!pulse_valid_id(long_id));
    long_id[64] = '\0';
    CHECK(pulse_valid_id(long_id));

    CHECK(pulse_valid_target("qemu-x86_64"));
    CHECK(pulse_valid_target("rpi5-aarch64"));
    CHECK(!pulse_valid_target("QEMU"));
    CHECK(!pulse_valid_target("_qemu"));

    CHECK(pulse_valid_fault("cpu_hog_prio_10"));
    CHECK(pulse_valid_fault("_x"));
    CHECK(!pulse_valid_fault("cpu-hog"));
    CHECK(!pulse_valid_fault(""));
}

static pulse_evidence_t base_evidence(const char *run_id)
{
    pulse_evidence_t ev = {
        .run_id = run_id,
        .build_id = "a1b2c3d",
        .target = "qemu-x86_64",
        .qnx_version = "8.0",
        .started_at = "2026-11-14T10:15:00Z",
        .duration_s = 60,
        .producer_version = "0.1.0",
    };
    return ev;
}

static pulse_task_result_t task_from(const char *id, int prio, uint32_t period, uint32_t deadline, uint32_t *lat,
                                     size_t n, uint64_t misses)
{
    pulse_task_result_t t = { .task_id = id, .priority = prio, .period_us = period, .deadline_us = deadline,
                              .samples = n, .deadline_misses = misses };
    pulse_stats_compute(lat, n, &t.stats);
    return t;
}

static int write_file(const char *dir, const char *name, const pulse_evidence_t *ev)
{
    char path[512];
    snprintf(path, sizeof path, "%s/%s", dir, name);
    FILE *f = fopen(path, "w");
    if (!f) { perror(path); return -1; }
    const int rc = pulse_evidence_write(f, ev);
    if (fclose(f) || rc) { perror(path); return -1; }
    return 0;
}

static void write_samples(const char *dir)
{
    uint32_t brake[1000], fusion[200], logger[10];
    for (int i = 0; i < 1000; i++) brake[i] = 40 + (uint32_t)(i % 97);
    for (int i = 0; i < 200; i++) fusion[i] = 600 + (uint32_t)(i * 7 % 300);
    for (int i = 0; i < 10; i++) logger[i] = 2100 + (uint32_t)i;

    /* Clean three-task run with a kernel trace. */
    pulse_evidence_t ev = base_evidence("run-clean");
    ev.tasks[0] = task_from("brake_ctrl", 50, 1000, 2000, brake, 1000, 0);
    ev.tasks[1] = task_from("sensor_fusion", 40, 5000, 5000, fusion, 200, 0);
    ev.tasks[2] = task_from("logger", 10, 100000, 100000, logger, 10, 0);
    ev.n_tasks = 3;
    ev.trace_file = "/tmp/pulse.kev";
    ev.trace_task_id = "brake_ctrl";
    CHECK(write_file(dir, "clean.json", &ev) == 0);

    /* Faults declared, logger starved (samples 0 -> latency_us null, jitter 0). */
    ev = base_evidence("run-starved");
    ev.faults[0] = "cpu_hog_prio_45";
    ev.faults[1] = "rogue_task";
    ev.n_faults = 2;
    for (int i = 0; i < 1000; i++) brake[i] = 40 + (uint32_t)(i % 97);
    ev.tasks[0] = task_from("brake_ctrl", 50, 1000, 2000, brake, 1000, 0);
    ev.tasks[1] = task_from("logger", 10, 100000, 100000, NULL, 0, 600);
    ev.n_tasks = 2;
    CHECK(write_file(dir, "starved.json", &ev) == 0);

    /* Strings that need JSON escaping, and the largest values. */
    ev = base_evidence("run-escape");
    ev.qnx_version = "8.0 \"beta\"\\\n";
    ev.trace_file = "C:\\traces\\run\t1.kev";
    ev.trace_task_id = "brake_ctrl";
    uint32_t big[] = { UINT32_MAX, 0 };
    ev.tasks[0] = task_from("brake_ctrl", 255, UINT32_MAX, UINT32_MAX, big, 2, UINT64_MAX);
    ev.n_tasks = 1;
    CHECK(write_file(dir, "escape.json", &ev) == 0);
}

int main(int argc, char **argv)
{
    if (argc != 2) {
        fprintf(stderr, "usage: %s OUTPUT_DIR\n", argv[0]);
        return 2;
    }
    test_stats_empty();
    test_stats_single();
    test_stats_nearest_rank();
    test_stats_jitter_exact();
    test_cycles_to_us();
    test_validators();
    write_samples(argv[1]);

    if (failures) {
        fprintf(stderr, "test_host: %d failure(s)\n", failures);
        return 1;
    }
    printf("test_host: all checks passed, sample evidence in %s\n", argv[1]);
    return 0;
}
