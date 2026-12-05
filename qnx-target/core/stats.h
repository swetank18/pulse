/*
 * Latency statistics for one task, as defined in contracts/evidence.schema.json.
 * Portable C (no QNX calls), so `make host-test` checks it on the build host.
 */
#ifndef PULSE_STATS_H
#define PULSE_STATS_H

#include <stddef.h>
#include <stdint.h>

typedef struct {
    uint32_t min_us;
    uint32_t p50_us;
    uint32_t p99_us;
    uint32_t max_us;
    uint32_t jitter_us; /* population standard deviation, rounded up */
} pulse_stats_t;

/*
 * Computes the statistics over lat_us[0..n). Sorts lat_us in place.
 * Percentiles use the nearest-rank method: the value at rank ceil(p * n / 100), 1-based.
 * With n == 0 every field is 0 (the evidence writer then emits latency_us: null).
 */
void pulse_stats_compute(uint32_t *lat_us, size_t n, pulse_stats_t *out);

/* cycles -> microseconds, rounded up, saturating at UINT32_MAX. */
uint32_t pulse_cycles_to_us_ceil(uint64_t cycles, uint64_t cycles_per_sec);

#endif
