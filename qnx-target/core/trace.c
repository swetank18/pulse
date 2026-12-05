#include "trace.h"

#include <errno.h>
#include <stdatomic.h>
#include <sys/neutrino.h>
#include <sys/trace.h>

static _Atomic int tracing;

int pulse_trace_start(void)
{
    /* Every kernel class, in fast mode (smaller events, enough for scheduling analysis). */
    if (TraceEvent(_NTO_TRACE_DELALLCLASSES) == -1) return errno;
    if (TraceEvent(_NTO_TRACE_ADDALLCLASSES) == -1) return errno;
    if (TraceEvent(_NTO_TRACE_SETALLCLASSESFAST) == -1) return errno;
    if (TraceEvent(_NTO_TRACE_START) == -1) return errno;
    atomic_store(&tracing, 1);
    return 0;
}

void pulse_trace_stop(void)
{
    if (atomic_exchange(&tracing, 0)) TraceEvent(_NTO_TRACE_STOP);
}

void pulse_trace_user(int ev, uint32_t a, uint32_t b)
{
    if (atomic_load_explicit(&tracing, memory_order_relaxed))
        trace_logi(_NTO_TRACE_USERFIRST + ev, a, b);
}
