#include "evidence.h"

#include <inttypes.h>
#include <string.h>

static int is_lower(char c) { return c >= 'a' && c <= 'z'; }
static int is_upper(char c) { return c >= 'A' && c <= 'Z'; }
static int is_digit(char c) { return c >= '0' && c <= '9'; }

static int matches(const char *s, int (*first)(char), int (*rest)(char), size_t max_len)
{
    if (!s || !first(s[0])) return 0;
    const size_t len = strlen(s);
    if (len > max_len) return 0;
    for (size_t i = 1; i < len; i++)
        if (!rest(s[i])) return 0;
    return 1;
}

static int id_first(char c) { return is_lower(c) || is_upper(c) || is_digit(c); }
static int id_rest(char c) { return id_first(c) || c == '.' || c == '_' || c == '-'; }
static int target_first(char c) { return is_lower(c) || is_digit(c); }
static int target_rest(char c) { return target_first(c) || c == '_' || c == '-'; }
static int fault_char(char c) { return is_lower(c) || is_digit(c) || c == '_'; }

int pulse_valid_id(const char *s) { return matches(s, id_first, id_rest, 64); }
int pulse_valid_target(const char *s) { return matches(s, target_first, target_rest, 64); }
int pulse_valid_fault(const char *s) { return matches(s, fault_char, fault_char, 64); }

static void put_string(FILE *out, const char *s)
{
    fputc('"', out);
    for (; *s; s++) {
        const unsigned char c = (unsigned char)*s;
        if (c == '"' || c == '\\') fprintf(out, "\\%c", c);
        else if (c < 0x20) fprintf(out, "\\u%04x", c);
        else fputc(c, out);
    }
    fputc('"', out);
}

static void put_field(FILE *out, const char *name, const char *value)
{
    fprintf(out, "  \"%s\": ", name);
    put_string(out, value);
    fputs(",\n", out);
}

static void put_task(FILE *out, const pulse_task_result_t *t, int last)
{
    fputs("    {\n      \"task_id\": ", out);
    put_string(out, t->task_id);
    fprintf(out, ",\n      \"priority\": %d,\n      \"period_us\": %" PRIu32 ",\n      \"deadline_us\": %" PRIu32
                 ",\n      \"samples\": %" PRIu64 ",\n",
            t->priority, t->period_us, t->deadline_us, t->samples);
    if (t->samples == 0) {
        /* Starved task: the contract requires latency_us null and jitter_us 0. */
        fputs("      \"latency_us\": null,\n      \"jitter_us\": 0,\n", out);
    } else {
        fprintf(out,
                "      \"latency_us\": { \"min\": %" PRIu32 ", \"p50\": %" PRIu32 ", \"p99\": %" PRIu32
                ", \"max\": %" PRIu32 " },\n      \"jitter_us\": %" PRIu32 ",\n",
                t->stats.min_us, t->stats.p50_us, t->stats.p99_us, t->stats.max_us, t->stats.jitter_us);
    }
    fprintf(out, "      \"deadline_misses\": %" PRIu64 "\n    }%s\n", t->deadline_misses, last ? "" : ",");
}

int pulse_evidence_write(FILE *out, const pulse_evidence_t *ev)
{
    fputs("{\n", out);
    put_field(out, "schema_version", PULSE_SCHEMA_VERSION);
    put_field(out, "run_id", ev->run_id);
    put_field(out, "build_id", ev->build_id);
    put_field(out, "origin", "device");
    put_field(out, "target", ev->target);
    put_field(out, "qnx_version", ev->qnx_version);
    put_field(out, "started_at", ev->started_at);
    fprintf(out, "  \"duration_s\": %" PRIu32 ",\n", ev->duration_s);

    fputs("  \"faults_injected\": [", out);
    for (int i = 0; i < ev->n_faults; i++) {
        if (i) fputs(", ", out);
        put_string(out, ev->faults[i]);
    }
    fputs("],\n", out);

    fputs("  \"tasks\": [\n", out);
    for (int i = 0; i < ev->n_tasks; i++) put_task(out, &ev->tasks[i], i == ev->n_tasks - 1);
    fputs("  ],\n", out);

    /* The host collector's anomaly detector fills this in. */
    fputs("  \"anomalies\": [],\n", out);

    if (ev->trace_file) {
        fputs("  \"trace\": { \"file\": ", out);
        put_string(out, ev->trace_file);
        fputs(", \"task_ids\": [", out);
        put_string(out, ev->trace_task_id);
        fputs("] },\n", out);
    }

    fputs("  \"producer\": { \"name\": \"pulse-core\", \"version\": ", out);
    put_string(out, ev->producer_version);
    fputs(" }\n}\n", out);

    return ferror(out) ? -1 : 0;
}
