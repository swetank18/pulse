# PULSE: PARALLEL

**Two companies. Same code. One has PULSE.**

You are the release manager for a self-driving car. Each sprint you ship one Jira story. Company A tests with CI (200 pass/fail runs). Company B also runs PULSE: 1,000 runs, qnx-load stress, drift checks and kernel-trace lock checks. Both cars then meet a pedestrian at 60 km/h.

Nothing is scripted. A discrete-event model of a QNX-style scheduler runs in your browser (in a Web Worker). It models fixed-priority preemption, chained camera → perception → decision → brake threads, and mutexes with or without priority inheritance. The brake latency it produces sets where each car stops: every 1 ms late moves the stop 1.7 cm further.

## What's inside
- **Guided tour (about 2:20, under the 3-minute QNX limit):** one click, hands-free. A spotlight moves over each part of the screen while captions explain it (`#tour` or press `T`, Esc to exit).
- **Play:** pick cards, read PULSE's check, ship with or without PULSE's fix.
- **PULSE panel:** Jira story check with Teamwork Graph links (rule, owner, Confluence spec, evidence file), Rovo explanation plus four questions you can ask it, an MCP log, and evidence export. The export validates against `contracts/evidence.schema.json` with `origin: synthetic`.
- **Chip panel, three views** (press `C` for full screen):
  - *Timeline:* the worst frame of 3,000 field drives, thread by thread, like QNX System Profiler.
  - *Runs ("averages lie"):* the 3,000 drives as dots, the 200 CI runs as ticks, and PULSE's Gumbel tail fit from those 200 runs.
  - *Trend:* six sprints for both companies, PULSE flags, and a CUSUM drift alarm on Company A's own numbers.
- **Every rule:** six timing rules from different machines (highway braking, Mars Pathfinder, press guard, airbag, robot arm, pacemaker), each over 12 builds with CI-only and PULSE verdicts.
- **Break it:** qnx-load cpu-hog, rogue-task and burst loads on both builds.
- **Real runs:** load an evidence JSON from the QNX rig (or the sample file). Company B's car then brakes with the real worst-case time.
- **Live pipeline strip:** QNX target → evidence file → collector → Jira.

## Files
`src/rtos.js` (scheduler), `src/model.js` (car computer, cards, PULSE verdict), `src/game.js` (release game, evidence export), `src/engine.js` + `src/worker.js` (sim in a Web Worker), `src/rules.js` (six-rule model with median/MAD + CUSUM trend detector), `src/views.js` (runs and trend charts), `src/city.js` (3D worlds), `src/timeline.js` (chip view), `src/app.js` (UI and tour).

Static site with no build step; it works offline (three.js is vendored). Serve the folder, for example `python -m http.server 8030`, then open `http://localhost:8030/#tour`.

The thread costs model a realistic but made-up car computer, not measurements from a real vehicle. Owners are example people. The Sources drawer in the app lists every reference.
