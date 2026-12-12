"use strict";

(function () {
  const MAX_WORKER_MS = 700;
  const MAX_MINIMIZE_ATTEMPTS = 18;

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function same(a, b) {
    return JSON.stringify(normalizeComparable(a)) === JSON.stringify(normalizeComparable(b));
  }

  function normalizeComparable(value) {
    if (value && value.type === "undefined") return "undefined";
    if (value && value.type === "number" && value.value === "NaN") return "NaN";
    return value;
  }

  function expectedFor(demo, test) {
    const array = test.input.array;
    if (demo.id === "max") return array.length ? Math.max.apply(null, array) : null;
    if (demo.id === "binary") {
      const index = array.indexOf(test.input.target);
      return index;
    }
    if (demo.id === "dedupe") return Array.from(new Set(array));
    return test.expected;
  }

  function workerRun(code, functionName, input, timeout) {
    const args = [input.array];
    if (functionName === "binarySearch") args.push(input.target);
    const started = performance.now();
    return new Promise(function (resolve) {
      let worker;
      let settled = false;
      const finish = function (result) {
        if (settled) return;
        settled = true;
        if (worker) worker.terminate();
        resolve(Object.assign({ duration: performance.now() - started }, result));
      };
      try {
        worker = new Worker("worker.js");
        const timer = setTimeout(function () {
          finish({ status: "timeout", error: "Execution exceeded " + timeout + " ms." });
        }, timeout);
        worker.onmessage = function (event) {
          clearTimeout(timer);
          if (event.data.ok) finish({ status: "ok", value: event.data.value });
          else finish({ status: "runtime", error: event.data.error });
        };
        worker.onerror = function (event) {
          clearTimeout(timer);
          finish({ status: "runtime", error: event.message || "Worker failed to load or execute." });
        };
        worker.postMessage({ code: code, functionName: functionName, args: args });
      } catch (error) {
        finish({ status: "runtime", error: error.message || String(error) });
      }
    });
  }

  function classify(original, modified, expected) {
    const originalPass = original.status === "ok" && same(original.value, expected);
    const modifiedPass = modified.status === "ok" && same(modified.value, expected);
    if (original.status === "timeout" || modified.status === "timeout") return { status: "Timeout", originalPass: originalPass, modifiedPass: modifiedPass };
    if (original.status === "runtime" || modified.status === "runtime") return { status: "Runtime error", originalPass: originalPass, modifiedPass: modifiedPass };
    if (originalPass && modifiedPass) return { status: "Passed", originalPass: true, modifiedPass: true };
    if (originalPass && !modifiedPass) return { status: "Regression", originalPass: true, modifiedPass: false };
    if (!originalPass && modifiedPass) return { status: "Improved", originalPass: false, modifiedPass: true };
    return { status: "Existing failure", originalPass: false, modifiedPass: false };
  }

  function buildExplanation(row) {
    if (row.status === "Regression") return row.rule || "The original matched the independent expectation, but the modified code did not.";
    if (row.status === "Existing failure") return "Both versions differ from the independently calculated expected output; this is not a newly introduced regression.";
    if (row.status === "Improved") return "The modified version matches the expected result while the original does not.";
    if (row.status === "Runtime error") return "A version threw an error: " + (row.modified.error || row.original.error || "execution failed");
    if (row.status === "Timeout") return "A version did not finish within the worker time limit.";
    return "Both implementations match the expected output.";
  }

  function ruleFor(demo, code) {
    if (demo.id === "max" && /let\s+max\s*=\s*0\b/.test(code)) return "Maximum starts at zero; a negative-only array can never produce its true maximum. Initialize from array[0].";
    if (demo.id === "binary" && /while\s*\(\s*left\s*<\s*right\s*\)/.test(code)) return "The rightmost candidate is skipped: use an inclusive boundary (left <= right) with right = length - 1.";
    if (demo.id === "dedupe" && /array\s*\[\s*i\s*-\s*1\s*\]/.test(code) && !/new\s+Set/.test(code)) return "Only adjacent values are compared, so unsorted duplicates survive. Track all seen values (for example with Set).";
    return null;
  }

  function normalizeTest(test, index, demo) {
    const input = test.input ? clone(test.input) : clone(test);
    if (!Array.isArray(input.array) || !input.array.every(Number.isFinite)) throw new Error("Test inputs must contain a numeric array.");
    if (demo.id === "binary" && !Number.isFinite(input.target)) throw new Error("Binary search cases require a numeric target.");
    return {
      id: test.id || "T" + String(index + 1).padStart(2, "0"),
      input: input,
      expected: Object.prototype.hasOwnProperty.call(test, "expected") ? test.expected : expectedFor(demo, { input: input })
    };
  }

  async function runSuite(options) {
    const tests = options.tests.map(function (test, index) { return normalizeTest(test, index, options.demo); });
    const results = [];
    for (let i = 0; i < tests.length; i++) {
      const test = tests[i];
      const runs = await Promise.all([
        workerRun(options.original, options.functionName, test.input, options.timeout || MAX_WORKER_MS),
        workerRun(options.modified, options.functionName, test.input, options.timeout || MAX_WORKER_MS)
      ]);
      const classified = classify(runs[0], runs[1], test.expected);
      const row = Object.assign({}, test, {
        original: runs[0], modified: runs[1],
        status: classified.status, originalPass: classified.originalPass, modifiedPass: classified.modifiedPass,
        rule: ruleFor(options.demo, options.modified)
      });
      row.explanation = buildExplanation(row);
      results.push(row);
    }
    return summarize(results);
  }

  function summarize(results) {
    const total = results.length;
    const originalPasses = results.filter(function (r) { return r.originalPass; }).length;
    const modifiedPasses = results.filter(function (r) { return r.modifiedPass; }).length;
    const regressions = results.filter(function (r) { return r.status === "Regression"; }).length;
    const failures = results.filter(function (r) { return r.status !== "Passed" && r.status !== "Improved"; }).length;
    const risk = originalPasses ? regressions / originalPasses * 100 : null;
    const sumTime = results.reduce(function (sum, r) { return sum + r.original.duration + r.modified.duration; }, 0);
    return {
      results: results, total: total, originalPasses: originalPasses, modifiedPasses: modifiedPasses,
      regressions: regressions, failures: failures, risk: risk,
      trust: risk === null ? null : Math.max(0, 100 - risk),
      originalRate: total ? originalPasses / total * 100 : 0,
      modifiedRate: total ? modifiedPasses / total * 100 : 0,
      executionTime: sumTime
    };
  }

  function edgeCases(demo) {
    const cases = demo.tests.map(function (t) { return clone(t); });
    if (demo.id === "max") {
      cases.push({ array: [-20, -1, -8] }, { array: [0, 0] }, { array: [1e12, 4] }, { array: [9, -9, 3] });
    } else if (demo.id === "binary") {
      cases.push({ array: [-9, -3, 0, 8], target: -9 }, { array: [-9, -3, 0, 8], target: 8 });
      cases.push({ array: [0], target: 0 }, { array: [1, 4, 7, 10, 13, 16], target: 16 });
    } else {
      cases.push({ array: [-4, 2, -4, 0, 2] }, { array: [1, 2, 3, 4] }, { array: [1e9, 1e9, -1e9] });
    }
    return cases;
  }

  function seededCases(demo, count, seed) {
    let state = seed >>> 0;
    function random() {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 4294967296;
    }
    const cases = [];
    for (let i = 0; i < count; i++) {
      const length = Math.floor(random() * 9);
      const array = [];
      for (let j = 0; j < length; j++) array.push(Math.floor(random() * 41) - 20);
      if (demo.id === "binary") {
        array.sort(function (a, b) { return a - b; });
        cases.push({ array: array, target: Math.floor(random() * 51) - 25 });
      } else cases.push({ array: array });
    }
    return cases;
  }

  async function minimize(result, options) {
    if (!Array.isArray(result.input.array) || result.status !== "Regression") return null;
    let current = result.input.array.slice();
    let attempts = 0;
    let changed = true;
    while (changed && current.length > 1 && attempts < MAX_MINIMIZE_ATTEMPTS) {
      changed = false;
      for (let i = 0; i < current.length && attempts < MAX_MINIMIZE_ATTEMPTS; i++) {
        const candidate = current.slice(0, i).concat(current.slice(i + 1));
        attempts++;
        const input = Object.assign({}, result.input, { array: candidate });
        const expected = expectedFor(options.demo, { input: input });
        const pair = await Promise.all([
          workerRun(options.original, options.functionName, input, options.timeout || MAX_WORKER_MS),
          workerRun(options.modified, options.functionName, input, options.timeout || MAX_WORKER_MS)
        ]);
        if (classify(pair[0], pair[1], expected).status === "Regression") {
          current = candidate;
          changed = true;
          break;
        }
      }
    }
    return { input: Object.assign({}, result.input, { array: current }), attempts: attempts, minimized: current.length < result.input.array.length };
  }

  window.CodeCorrectorEngine = {
    runSuite: runSuite, edgeCases: edgeCases, seededCases: seededCases, minimize: minimize,
    expectedFor: expectedFor, workerRun: workerRun, MAX_WORKER_MS: MAX_WORKER_MS
  };
})();
