/*
 * Evidence record writer: one JSON file per run, matching contracts/evidence.schema.json v1.0.
 * Portable C (no QNX calls), so `make host-test` validates its output against the schema.
 */
#ifndef PULSE_EVIDENCE_H
#define PULSE_EVIDENCE_H

#include <stdint.h>
#include <stdio.h>

#include "stats.h"

#define PULSE_SCHEMA_VERSION "1.0"
#define PULSE_MAX_TASKS 8
#define PULSE_MAX_FAULTS 8

typedef struct {
    const char *task_id;
    int priority;
    uint32_t period_us;
    uint32_t deadline_us;
    uint64_t samples;         /* completed jobs */
    pulse_stats_t stats;      /* ignored when samples == 0 */
    uint64_t deadline_misses; /* late jobs + jobs released but never completed */
} pulse_task_result_t;

typedef struct {
    const char *run_id;
    const char *build_id;
    const char *target;
    const char *qnx_version;
    const char *started_at; /* RFC 3339 UTC, e.g. 2026-11-14T10:15:00Z */
    uint32_t duration_s;
    const char *faults[PULSE_MAX_FAULTS];
    int n_faults;
    pulse_task_result_t tasks[PULSE_MAX_TASKS];
    int n_tasks;
    const char *trace_file;    /* NULL when no kernel trace was captured */
    const char *trace_task_id; /* task that emitted user trace events */
    const char *producer_version;
} pulse_evidence_t;

/* Returns 0 on success, -1 on a write error. `origin` is always "device". */
int pulse_evidence_write(FILE *out, const pulse_evidence_t *ev);

/* Pattern checks from the schema, for values that come from the command line. */
int pulse_valid_id(const char *s);     /* ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$ */
int pulse_valid_target(const char *s); /* ^[a-z0-9][a-z0-9_-]{0,63}$ */
int pulse_valid_fault(const char *s);  /* ^[a-z0-9_]{1,64}$ */

#endif
