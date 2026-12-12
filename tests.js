"use strict";

(function () {
  async function run(engine) {
    const demos = window.CodeCorrectorDemos;
    const summary = { passed: true, checks: [], total: 0 };
    async function check(name, fn) {
      try {
        await fn();
        summary.checks.push({ name: name, passed: true });
      } catch (error) {
        summary.passed = false;
        summary.checks.push({ name: name, passed: false, error: error.message });
      }
      summary.total++;
    }
    for (const key of ["max", "binary", "dedupe"]) {
      const demo = demos[key];
      await check(demo.name + " buggy example detects a regression", async function () {
        const stats = await engine.runSuite({ demo: demo, original: demo.original, modified: demo.modified, functionName: demo.functionName, tests: demo.tests });
        if (!stats.regressions) throw new Error("Expected at least one regression; got " + stats.regressions);
      });
      await check(demo.name + " suggested fix passes its suite", async function () {
        const stats = await engine.runSuite({ demo: demo, original: demo.original, modified: demo.fix, functionName: demo.functionName, tests: demo.tests });
        if (stats.regressions || stats.failures) throw new Error(stats.regressions + " regressions, " + stats.failures + " failures");
      });
    }
    await check("custom test uses the user expected output", async function () {
      const demo = demos.max;
      const stats = await engine.runSuite({
        demo: demo, original: demo.original, modified: demo.fix, functionName: demo.functionName,
        tests: [{ id: "CUSTOM", input: { array: [-5, -2] }, expected: -2 }]
      });
      if (stats.results[0].status !== "Passed") throw new Error("Custom case status was " + stats.results[0].status);
    });
    await check("infinite loops hit worker timeout", async function () {
      const demo = demos.max;
      const code = "function findMax(array) { while (true) {} }";
      const stats = await engine.runSuite({
        demo: demo, original: code, modified: demo.fix, functionName: demo.functionName,
        tests: [{ input: { array: [1] } }], timeout: 120
      });
      if (stats.results[0].status !== "Timeout") throw new Error("Expected Timeout; got " + stats.results[0].status);
    });
    await check("malformed code is reported as runtime error", async function () {
      const demo = demos.max;
      const stats = await engine.runSuite({
        demo: demo, original: "function findMax( {", modified: demo.fix, functionName: demo.functionName,
        tests: [{ input: { array: [1] } }]
      });
      if (stats.results[0].status !== "Runtime error") throw new Error("Expected Runtime error; got " + stats.results[0].status);
    });
    await check("trust is unavailable without passing baseline cases", function () {
      const stats = engine.summarize ? engine.summarize([]) : null;
      if (stats && stats.trust !== null) throw new Error("Expected N/A trust score.");
    });
    return summary;
  }
  window.CodeCorrectorTests = { run: run };
})();
