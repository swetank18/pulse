#include "stats.h"

#include <stdlib.h>

typedef unsigned __int128 u128;

static int cmp_u32(const void *a, const void *b)
{
    const uint32_t x = *(const uint32_t *)a, y = *(const uint32_t *)b;
    return (x > y) - (x < y);
}

static uint32_t nearest_rank(const uint32_t *sorted, size_t n, unsigned pct)
{
    size_t rank = (size_t)(((u128)n * pct + 99) / 100); /* ceil(pct * n / 100) */
    if (rank < 1) rank = 1;
    return sorted[rank - 1];
}

/*
 * Smallest integer j with j >= sqrt(variance), in exact integer arithmetic.
 * variance = (n * sumsq - sum^2) / n^2, so the test is (j * n)^2 >= n * sumsq - sum^2.
 */
static uint32_t stddev_ceil(uint64_t sum, u128 sumsq, size_t n)
{
    const u128 num = (u128)n * sumsq - (u128)sum * sum;
    uint64_t lo = 0, hi = UINT32_MAX;
    while (lo < hi) {
        const uint64_t mid = lo + (hi - lo) / 2;
        const u128 jn = (u128)mid * n;
        if (jn * jn >= num) hi = mid; else lo = mid + 1;
    }
    return (uint32_t)lo;
}

void pulse_stats_compute(uint32_t *lat_us, size_t n, pulse_stats_t *out)
{
    *out = (pulse_stats_t){ 0 };
    if (n == 0) return;

    qsort(lat_us, n, sizeof lat_us[0], cmp_u32);

    uint64_t sum = 0;
    u128 sumsq = 0;
    for (size_t i = 0; i < n; i++) {
        sum += lat_us[i];
        sumsq += (u128)lat_us[i] * lat_us[i];
    }

    out->min_us = lat_us[0];
    out->p50_us = nearest_rank(lat_us, n, 50);
    out->p99_us = nearest_rank(lat_us, n, 99);
    out->max_us = lat_us[n - 1];
    out->jitter_us = stddev_ceil(sum, sumsq, n);
}

uint32_t pulse_cycles_to_us_ceil(uint64_t cycles, uint64_t cycles_per_sec)
{
    const u128 us = ((u128)cycles * 1000000u + cycles_per_sec - 1) / cycles_per_sec;
    return us > UINT32_MAX ? UINT32_MAX : (uint32_t)us;
}
