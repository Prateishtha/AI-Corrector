# CodeGuard — Offline Adversarial Intelligence

CodeGuard is a local-first validation workbench for competitive-programming problem setters. It probes supported Python function templates with reproducible adversarial inputs, compares both reference and candidate implementations with independent template oracles, and keeps validation evidence in SQLite.

## Start on Windows

1. Install Python 3.10 or later (no packages are needed).
2. Open this folder in VS Code and run `.\start.bat`, or start the server directly with `python codeguard.py`.
3. Open **http://127.0.0.1:8765**. The server binds to loopback only. Press Ctrl+C in the terminal to stop it.

The database is created at `.codeguard\codeguard.sqlite3`. Set `CODEGUARD_HOME` to choose another local data directory or `CODEGUARD_PORT` to choose a different port.

## Deploy to Render

The app is configured as a single-user Render web service with HTTP Basic Auth and a persistent 1 GB disk for SQLite.

1. Push this repository to GitHub.
2. In Render, choose **New → Blueprint**, connect `Prateishtha/AI-Corrector`, and select the `main` branch. Render reads `render.yaml`.
3. During setup, enter a private username and a long unique password for `CODEGUARD_USERNAME` and `CODEGUARD_PASSWORD`. These are required before the service is internet-accessible. Never commit credentials.
4. Create the web service. Render supplies HTTPS and the persistent `/var/data` disk. Wait for `/api/health` to pass, then open the service URL and sign in with the credentials you configured.

This deployment uses a paid Render web-service plan because durable SQLite storage requires a persistent disk. Basic Auth protects one shared, single-user workspace; do not share its credentials. The public health endpoint intentionally remains unauthenticated for hosting health checks and exposes only engine status.

For any other public host, configure HTTPS at the reverse proxy, set `CODEGUARD_HOST=0.0.0.0`, provide both authentication environment variables, and mount persistent storage at the `CODEGUARD_HOME` directory. Do not expose the server without both authentication variables configured. Local startup continues to bind only to `127.0.0.1`.

## Deploy the dashboard on Netlify

Netlify serves the static dashboard; the authenticated Python/SQLite API still runs on Render. Netlify Functions proxies `/api/*` server-side, keeping browser requests same-origin. The browser sends the Basic Auth header only to the Netlify site; the proxy forwards it to the Render API over HTTPS.

1. Deploy the Render Blueprint above first and wait for its HTTPS service URL.
2. In Netlify, choose **Add new site → Import an existing project**, connect this GitHub repository, and deploy the `main` branch. Netlify detects `netlify.toml`; its build publishes only `index.html`, `app.js`, `styles.css`, and `_headers`.
3. In the Netlify site settings, add `CODEGUARD_BACKEND_URL` with the Render origin, for example `https://your-codeguard-service.onrender.com` (no path or credentials), then trigger a new deploy.
4. Open the Netlify URL. The dashboard prompts for the Render `CODEGUARD_USERNAME` and `CODEGUARD_PASSWORD`; these are held in the current browser tab's session storage and forwarded only through the Netlify function to the Render backend.

Netlify and Render are separate services; the Netlify frontend alone is not the backend. A working public deployment needs both services and the Render persistent disk. The backend health endpoint is public for Render's health check; application data and API routes require Basic Auth.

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

The JSON API is documented by its routes in `codeguard.py`. Key routes are `/api/health`, `/api/demos`, `/api/state`, `/api/validate`, `/api/minimize`, `/api/analyze`, `/api/backup`, and `/api/restore`. When `CODEGUARD_USERNAME` and `CODEGUARD_PASSWORD` are set, all routes except the hosting health check require HTTP Basic Auth. POST requests also enforce same-origin checks.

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
- `render.yaml` — protected Python API and persistent SQLite service.
- `netlify.toml`, `_headers`, `netlify/functions/codeguard-api.mjs` — static-site build, security headers, and authenticated same-origin API proxy.
