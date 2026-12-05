# PULSE: PARALLEL

**Two companies. Same code. One has PULSE.**

You are the release manager for a self-driving car. Each sprint you ship one Jira story. Company A tests with CI (200 pass/fail runs). Company B also runs PULSE: 1,000 runs, qnx-load stress, drift checks and kernel-trace lock checks. Both cars then meet a pedestrian at 60 km/h.

Nothing is scripted. A discrete-event model of a QNX-style scheduler runs in your browser. It models fixed-priority preemption, chained camera → perception → decision → brake threads, and mutexes with or without priority inheritance. The brake latency it produces sets where each car stops: every 1 ms late moves the stop 1.7 cm further.

- **2-minute tour:** one click, hands-free. It highlights every part of the screen and explains it (`#tour` or press `T`, Esc to exit).
- **Play:** pick cards, read PULSE's check, Rovo's explanation and the MCP log, ship with or without the fix, then export the evidence JSON. The export validates against `contracts/evidence.schema.json` with `origin: synthetic`.
- **Real runs:** the Evidence tab loads an evidence JSON from the QNX rig. Company B's car then brakes with the real worst-case time.
- **Inside the chip:** the worst frame of 3,000 field drives, thread by thread (press `C`).
- **Break it:** run the qnx-load cpu-hog, rogue-task and burst loads on both builds.

Static site, works offline (three.js vendored). Files: `src/rtos.js` (scheduler), `src/model.js` (car computer, cards, PULSE verdict), `src/game.js` (release game), `src/engine.js` + `src/worker.js` (runs the sim in a Web Worker), `src/city.js` (3D worlds), `src/timeline.js` (chip view), `src/app.js` (UI).

The thread costs are a realistic made-up car computer, not measurements from a real vehicle. See the Sources drawer in the app.
