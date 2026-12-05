# qnx-target (Dev 3)

Real-time core of PULSE on QNX 8.0. It must build and run on its own, in a terminal, with no
Atlassian dependency.

| Path | What | Phase |
|---|---|---|
| `probe/` | `pulse-probe`: SCHED_FIFO + timer pulses + `ClockCycles()` hello world; also the build template | 0 |
| `core/` | `pulse-core`: periodic tasks, measurement, kernel event tracing, evidence JSON (see below) | 1 |

## Phase 0 setup (host: Ubuntu)

Steps marked *verify* are from memory of the SDP 8.0 docs. Check them against the docs installed
with the SDP, and fix this file when they differ.

1. **Licence and SDP.** Create a myQNX account, get the free non-commercial licence, install the
   QNX Software Center, then install **QNX SDP 8.0** (default location `~/qnx800`).
2. **Environment.** Run this in every shell: `source ~/qnx800/qnxsdp-env.sh`. Then `which qcc`
   should print a path.
3. **QEMU with KVM.**
   `sudo apt install qemu-system-x86 qemu-utils bridge-utils`. Check that `/dev/kvm` exists, and
   add yourself to the `kvm` group.
4. **Target image** (*verify*). The SDP ships `mkqnximage`. From an empty working folder:
   `mkqnximage --type=qemu --arch=x86_64 --build --run`. Log in on the console, and note the
   target IP for `scp`/`ssh`.
5. **Build and run the probe.**
   ```bash
   cd qnx-target/probe && make
   scp out/x86_64/pulse-probe root@<target-ip>:/tmp/
   ssh root@<target-ip> /tmp/pulse-probe 1000 5000 50
   ```
   Expected result: a line of interval statistics, then `pulse-probe: OK`.

**Phase 0 is done for QNX** once the probe prints OK on QEMU. Record the output (tick size, worst
deviation) in the daily sync. Notes:

* The default QNX tick limits how precise the timer can be. If the worst deviation is close to
  `tick`, that is expected. `pulse-core` measures latency from the scheduled release, so the
  tick becomes part of the measured latency, not a measurement error.
* Never commit the SDP, the target image (`*.ifs`, `*.img`, `*.qcow2`) or licence files.
  `.gitignore` blocks the usual names.

## pulse-core (Phase 1)

Three periodic tasks, each its own `SCHED_FIFO` thread woken by a timer pulse on a private
channel. Task set and timing match the requirements used in `contracts/test_vectors/`:

| task_id | prio | period | deadline | work per job | traced |
|---|---|---|---|---|---|
| `brake_ctrl` | 50 | 1 ms | 2 ms | 100 µs | yes |
| `sensor_fusion` | 40 | 5 ms | 5 ms | 600 µs | |
| `logger` | 10 | 100 ms | 100 ms | 2 ms | |

* **Releases are absolute.** Job *k* is released at `start + k × period` on `CLOCK_MONOTONIC`;
  the timer is re-armed with `TIMER_ABSTIME` for every job, so tick rounding cannot make the
  schedule drift over a long run.
* **Latency** = `ClockCycles()` at completion minus the scheduled release (mapped to cycles via
  one anchor pair taken at startup), rounded up to µs. Statistics and miss counting follow
  `contracts/evidence.schema.json`; released jobs that never complete count as misses.
* **Starvation-safe.** A supervisor thread at the top priority ends the run on time; a task
  starved by `pulse-load` is snapshotted anyway (`samples: 0` gives `latency_us: null`).
* `mlockall()` keeps pages resident so page faults do not show up as latency.

```bash
cd qnx-target/core
make host-test             # on the build host, no SDP: unit tests + schema check of the writer
make                       # or: make ARCH=aarch64le for the Pi 5
scp out/x86_64/pulse-core root@<target-ip>:/tmp/

# on the target
tracelogger -d1 -n 0 -f /tmp/pulse.kev &               # optional kernel trace, waits for us
/tmp/pulse-core -o /tmp/run.json -d 60 -b <git-sha> -T /tmp/pulse.kev
/tmp/pulse-core -o /tmp/run-hog.json -d 60 -b <git-sha> -f cpu_hog_prio_45   # with pulse-load running
```

It prints a per-task table to stderr and writes the evidence JSON atomically (temp file and
rename). Validate it on the host with `python3 contracts/tools/validate.py evidence run.json`.
`-h` lists every option.

**Not yet verified on QNX** (SDP not installed on the dev machine yet). Check against the 8.0
docs on first build: `trace_logi()` / `-ltracelog`, `_NTO_TRACE_SETALLCLASSESFAST`,
`_NTO_CHF_PRIVATE`, `pthread_setname_np()`, and that `uname -r` prints `8.0.x`.
