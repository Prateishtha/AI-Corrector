# CodeCorrector

**Trust the change. Verify the impact.** CodeCorrector is a local, browser-based regression validator for supported JavaScript functions that accept numeric arrays. It compares a baseline implementation and an edited implementation against expected outputs, helping surface regressions before a change is merged.

## Run locally

1. Open this folder in VS Code.
2. Install/enable the VS Code **Live Server** extension if it is not already available.
3. Right-click `index.html` and choose **Open with Live Server** (or open the folder's served URL).
4. Choose a demo in the sidebar and click **Run regression tests**.

No build step, API key, account, or package install is required. The interface uses local system-font fallbacks and has no runtime dependency on a remote service.

## Deploy on GitHub Pages

The `Deploy to GitHub Pages` workflow publishes the site on every push to `main`. In the repository settings, open **Pages** and set the build source to **GitHub Actions**. The site will be available at `https://prateishtha.github.io/AI-Corrector/` after the workflow completes.

## Architecture

- `index.html` — dashboard layout and controls.
- `styles.css` — responsive midnight developer interface.
- `app.js` — UI state, analytics, custom cases, diff view, timeline, and report downloads.
- `engine.js` — edge/fuzz generation, expected-output comparison, classification, risk metrics, and bounded counterexample minimization.
- `worker.js` — executes each baseline and modified function in a short-lived Web Worker; each worker is terminated after its response or timeout.
- `demos.js` — three original/buggy/fixed examples and their demonstration inputs.
- `tests.js` — browser-run acceptance checks available with `?test=1`.

The three supported demo contracts are `findMax(array)` (empty input returns `null`), `binarySearch(sortedArray, target)` (returns an index or `-1`), and `removeDuplicates(array)` (preserves first-seen order). Expected outputs are computed by independent reference logic in the engine; custom tests use the expected value supplied by the user.

## Demonstration workflow

1. Select **Maximum element**. The baseline works while the modified version initializes its maximum to zero.
2. Run tests and inspect the red regression cells; a negative-only array is a minimal counterexample. Rule-based analysis explains the suspicious initialization.
3. Click **Apply suggested fix**. CodeCorrector applies the known minimal fix and reruns the same suite, then shows before/after trust and modified success rates.
4. Add a custom array and expected value. The new custom case is executed with the suite.
5. Export the verification results as JSON or CSV.
6. Repeat with Binary search and Remove duplicates to demonstrate an inclusive-boundary regression and unsorted duplicate handling.

**Generate edge cases** adds contract-aware arrays; **Seeded fuzz** adds 12 reproducible cases using seed `1337`. **Code DNA diff** shows line-level additions and removals. Select a regression heatmap cell to inspect outputs and try the bounded counterexample minimizer.

## Metrics and classifications

Every test is classified as Passed, Regression, Existing failure, Improved, Runtime error, or Timeout. Regression risk is `regressions / original-passing tests × 100`; trust score is `100 − risk`. When no original tests pass, risk and trust are **N/A**. The deployment gate blocks regressions, requests review for other failures, and says **Verified on test suite** only when all cases pass. This score measures observed risk in this specific test suite; it is not a correctness guarantee.

## Testing

With Live Server running, open `?test=1` (for example `http://127.0.0.1:5500/?test=1`). The browser executes the acceptance suite and writes its JSON result to `document.body.dataset.testResults` and the developer console. Checks cover regressions and suggested fixes for all three demos, custom expected outputs, worker timeouts, and malformed code.

## Limitations and security

- The prototype intentionally supports JavaScript functions with numeric-array inputs only. It is not a general-purpose test runner or language-agnostic validator.
- Rule-based root-cause explanations recognize a few known patterns; they do not call or emulate an AI model.
- Test coverage is finite. Passing this suite does not establish universal correctness; expected outputs and input contracts still matter.
- Workers isolate execution from the page's main JavaScript context and are terminated on timeout, but **a Web Worker is not a complete security sandbox for hostile code**. Do not execute untrusted code in a sensitive browser profile. This prototype does not provide a hardened network or operating-system sandbox.
- Run from a local web server such as VS Code Live Server so `worker.js` can be loaded consistently; `file://` worker behavior varies by browser.
