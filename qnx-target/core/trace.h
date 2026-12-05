/*
 * Kernel event tracing for pulse-core (QNX 8.0 only).
 *
 * Capture flow (needs root or the PROCMGR_AID_TRACE ability):
 *   1. On the target, start tracelogger in daemon mode so it waits for us:
 *        tracelogger -d1 -n 0 -f /tmp/pulse.kev &
 *   2. Run pulse-core with --trace /tmp/pulse.kev. It sets the kernel event filter, starts
 *      tracing for --trace-s seconds, and inserts user events for the traced task:
 *        PULSE_EV_RELEASE (job index, 0)  when the job wakes up
 *        PULSE_EV_DONE    (job index, latency in us)  when the job completes
 *   3. Open the .kev file in the Momentics System Profiler, or run traceprinter on it.
 */
#ifndef PULSE_TRACE_H
#define PULSE_TRACE_H

#include <stdint.h>

#define PULSE_EV_RELEASE 1 /* offset from _NTO_TRACE_USERFIRST */
#define PULSE_EV_DONE 2

/* Configures the filter and starts kernel tracing. Returns 0 or an errno value. */
int pulse_trace_start(void);

/* Stops kernel tracing; tracelogger then flushes its buffers to the file. */
void pulse_trace_stop(void);

/* Inserts one user event, only while tracing is on. Cheap enough for the job loop. */
void pulse_trace_user(int ev, uint32_t a, uint32_t b);

#endif
