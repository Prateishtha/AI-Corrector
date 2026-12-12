# CodeGuard — Offline Adversarial Intelligence

CodeGuard is a local-first validation workbench for competitive-programming problem setters. It probes supported Python function templates with reproducible adversarial inputs, compares both reference and candidate implementations with independent template oracles, and keeps validation evidence in SQLite.

## Start on Windows

1. Install Python 3.10 or later (no packages are needed).
2. Open this folder in VS Code and run `.\start.bat`, or start the server directly with `python codeguard.py`.
3. Open **http://127.0.0.1:8765**. The server binds to loopback only. Press Ctrl+C in the terminal to stop it.

The database is created at `.codeguard\codeguard.sqlite3`. Set `CODEGUARD_HOME` to choose another local data directory or `CODEGUARD_PORT` to choose a different port.

## What works

- **Restricted Python AST interpreter:** Executes a constrained subset without calling `exec`, `eval`, or native Python. It accepts a single named function with positional parameters; assignments, `if`, bounded `for`/`while`, return, arithmetic/comparisons, lists/tuples, indexing, and a small set of built-ins (`len`, `range`, `abs`, `max`, `min`, `sum`, `sorted`) are supported. List `.append()` is the only supported method call.
- **Hard source/input/step bounds:** 24 KB of source, 1,200 AST nodes, 25,000 interpreter steps per function call, bounded ranges, 64-element generated arrays, a 12-second suite ceiling, and a 2 MB HTTP request ceiling. Imports, attributes, filesystem operations, networking, subprocesses, native execution, and unsupported syntax are rejected.
- **Five editable templates and working demonstrations:** Binary-search boundary, maximum subarray, duplicate handling, sorting assumption (`kth_smallest`), and off-by-one counting. Statements and constraints are editable notes, while the independent oracle and generators deliberately remain tied to the selected template.
- **Actual differential validation:** Both editable implementations are interpreted per input and compared with an independent built-in oracle. Expected results are never copied from the candidate. A failing case can be minimized by bounded element deletion.
- **Reproducible test design:** Boundary, negative, duplicate, sorted/reverse, randomized, and 64-element stress cases; selectable suites of 10, 50, 100, 500, 1,000, or 10,000 cases; configurable integer seed; custom JSON argument lists.
- **Measured analytics:** Executed/passed/failed counts, observed pass rate, boundary coverage, adversarial and stress pass performance, execution time, repeat-run consistency, and a bundled-demo mutation probe. Heuristic confidence is `pass_rate × (0.55 + 0.25 × boundary_coverage + 0.20 × adversarial_coverage)` and is explicitly not a correctness guarantee.
- **Error analysis and persistent learning:** Exact parser/runtime line numbers where available, confirmed oracle mismatches, rule-based misconception hints, recurring local Error DNA, saved corrections and verification results, version snapshots, simple diffs, and an SVG pass-rate timeline.
- **Offline workspace tools:** Local demo checkout entitlement, JSON diagnostic export, logical SQLite backup/merge-restore, project deletion, and mistake-history clearing. No network calls, accounts, API credentials, external fonts, CDNs, or third-party packages.

## API and tests

The backend uses only Python's standard library. Run its automated tests with:

```powershell
python -m unittest -v test_codeguard.py
```

The loopback-only JSON API is documented by its routes in `codeguard.py`. Key routes are `/api/health`, `/api/demos`, `/api/state`, `/api/validate`, `/api/minimize`, `/api/analyze`, `/api/backup`, and `/api/restore`.

## Important limitations

- CodeGuard is **not** a general Python runtime. Native arbitrary-code execution is intentionally disabled. It cannot safely support arbitrary standard-library algorithms, imports, recursion, classes, comprehensions, generators, external files, C++, or Java. Unsupported syntax fails visibly rather than falling back to execution.
- The five template oracles encode their listed contracts; editing the statement/constraint text does not create a new oracle or automatically validate changed constraints.
- The static misconception and predictive hints are hand-authored pattern rules, not a trained model. Unrecognized algorithms are not claimed to be understood.
- Python integers do not overflow; integer-overflow analysis is not applicable in these Python templates. No native compiler is enabled.
- Suite size is a requested maximum. The 12-second safety limit can stop large suites early; the response and dashboard show actual executed count and mark a limited run.
- Confidence summarizes finite observed evidence only. It is not proof of algorithmic correctness. The mutation metric tests the bundled known faulty example for the selected template, not a general mutation-testing engine.
- CodeGuard is for offline practice and pre-publication validation, not live contest assistance or submissions.

## Files

- `codeguard.py` — loopback server, AST interpreter, adversarial generator, analysis, persistence, reports, and demo entitlement.
- `index.html`, `styles.css`, `app.js` — offline responsive dashboard and local workflows.
- `test_codeguard.py` — automated engine, safety, reproducibility, persistence, and demonstration checks.
- `start.bat` — Windows startup helper.
