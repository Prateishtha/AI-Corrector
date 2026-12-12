"use strict";

(function () {
  const demos = window.CodeCorrectorDemos;
  const engine = window.CodeCorrectorEngine;
  const state = {
    demo: demos.max, tests: [], custom: [], results: null, stats: null,
    selectedResult: null, timeline: [], running: false, beforeFix: null
  };
  const $ = function (id) { return document.getElementById(id); };

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  }
  function print(value) {
    if (value && value.type === "undefined") return "undefined";
    if (value && value.type === "number") return value.value;
    if (value === undefined) return "undefined";
    return JSON.stringify(value);
  }
  function demoTests(demo) {
    return demo.tests.map(function (test) { return JSON.parse(JSON.stringify(test)); });
  }
  function currentOptions() {
    return {
      demo: state.demo,
      original: $("originalCode").value,
      modified: $("modifiedCode").value,
      functionName: state.demo.functionName,
      tests: state.tests
    };
  }
  function showToast(message) {
    const toast = $("toast");
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(function () { toast.classList.remove("show"); }, 3400);
  }
  function addTimeline(message, tone) {
    state.timeline.unshift({ message: message, tone: tone || "violet", time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) });
    state.timeline = state.timeline.slice(0, 5);
    renderTimeline();
  }
  function renderTimeline() {
    const node = $("timeline");
    const title = '<div class="timeline-title">VERIFICATION TIMELINE</div>';
    if (!state.timeline.length) {
      node.innerHTML = title + '<div class="timeline-empty">Events will appear as you validate changes.</div>';
      return;
    }
    node.innerHTML = title + state.timeline.map(function (entry) {
      return '<div class="timeline-item"><i style="background:' + (entry.tone === "green" ? "#42d9a1" : entry.tone === "red" ? "#fb7185" : "#9b84ff") + '"></i><span>' +
        escapeHtml(entry.message) + '</span><time>' + escapeHtml(entry.time) + '</time></div>';
    }).join("");
  }
  function updateLines(textareaId, linesId) {
    const textarea = $(textareaId);
    $(linesId).textContent = Array.from({ length: Math.max(1, textarea.value.split("\n").length) }, function (_, i) { return i + 1; }).join("\n");
  }
  function setDemo(demo, clearTimeline) {
    state.demo = demo;
    state.tests = demoTests(demo).concat(state.custom.filter(function (test) { return test.demoId === demo.id; }));
    state.results = null;
    state.stats = null;
    state.selectedResult = null;
    state.beforeFix = null;
    $("originalCode").value = demo.original;
    $("modifiedCode").value = demo.modified;
    $("functionName").textContent = demo.functionName + "(array" + (demo.id === "binary" ? ", target" : "") + ")";
    $("originalMeta").textContent = "JavaScript · editable";
    $("modifiedMeta").textContent = "JavaScript · editable";
    document.querySelectorAll(".demo-link").forEach(function (button) {
      button.classList.toggle("selected", button.dataset.demo === demo.id);
    });
    updateLines("originalCode", "originalLines");
    updateLines("modifiedCode", "modifiedLines");
    renderEmpty();
    if (clearTimeline !== false) {
      state.timeline = [];
      addTimeline("Loaded " + demo.name + " demo", "violet");
    }
    $("deploymentGate").className = "gate-bar";
    $("deploymentGate").innerHTML = '<div class="gate-symbol">◉</div><div class="gate-copy"><strong>READY TO VALIDATE</strong><span>Run the suite to evaluate this change</span></div><div class="gate-right">DEPLOYMENT GATE <span class="gate-chevron">⌄</span></div>';
  }
  function renderEmpty() {
    $("totalMetric").textContent = "—";
    $("regressionMetric").textContent = "—";
    $("trustMetric").innerHTML = "—<small>%</small>";
    $("timeMetric").innerHTML = "—<small>ms</small>";
    $("originalRate").textContent = "—";
    $("modifiedRate").textContent = "—";
    $("passedMetric").textContent = "—";
    ["totalBar", "regressionBar", "trustBar", "timeBar", "originalRateBar", "modifiedRateBar", "passedBar"].forEach(function (id) { $(id).style.width = "0%"; });
    $("regressionSub").textContent = "originally passing → now failing";
    $("trustSub").textContent = "observed regression risk";
    $("heatmapCount").textContent = "0 TESTS";
    $("heatmapCells").innerHTML = '<div class="empty-state">Run tests to map behaviour across the suite.</div>';
    $("selectedTest").innerHTML = '<div class="empty-state compact">Test details appear here when you select a heatmap cell.</div>';
    $("resultsBody").innerHTML = '<tr><td class="table-empty" colspan="7">No test results yet. Run regression tests to see the behavioural diff.</td></tr>';
    $("resultCount").textContent = "0";
    $("resultsSummary").textContent = "Waiting for first validation run";
  }
  function renderStats(stats) {
    const successCount = stats.results.filter(function (r) { return r.status === "Passed" || r.status === "Improved"; }).length;
    $("totalMetric").textContent = stats.total;
    $("regressionMetric").textContent = stats.regressions;
    $("trustMetric").innerHTML = stats.trust === null ? "N/A" : Math.round(stats.trust) + "<small>%</small>";
    $("timeMetric").innerHTML = stats.executionTime.toFixed(1) + "<small>ms</small>";
    $("regressionSub").textContent = stats.originalPasses + " originally passing test" + (stats.originalPasses === 1 ? "" : "s");
    $("trustSub").textContent = stats.risk === null ? "No original tests passed; risk unavailable" : "Risk " + stats.risk.toFixed(1) + "% · trust is its inverse";
    $("totalBar").style.width = Math.min(100, stats.total * 5) + "%";
    $("regressionBar").style.width = (stats.originalPasses ? stats.regressions / stats.originalPasses * 100 : 0) + "%";
    $("trustBar").style.width = (stats.trust === null ? 0 : stats.trust) + "%";
    $("timeBar").style.width = Math.min(100, stats.executionTime / 10) + "%";
    $("originalRate").textContent = stats.originalRate.toFixed(0) + "%";
    $("modifiedRate").textContent = stats.modifiedRate.toFixed(0) + "%";
    $("passedMetric").textContent = successCount + " / " + stats.total;
    $("originalRateBar").style.width = stats.originalRate + "%";
    $("modifiedRateBar").style.width = stats.modifiedRate + "%";
    $("passedBar").style.width = (stats.total ? successCount / stats.total * 100 : 0) + "%";

    const gate = $("deploymentGate");
    if (stats.regressions > 0) {
      gate.className = "gate-bar regression";
      gate.innerHTML = '<div class="gate-symbol">!</div><div class="gate-copy"><strong>REGRESSION DETECTED</strong><span>' + stats.regressions + ' previously passing case' + (stats.regressions === 1 ? "" : "s") + ' failed after the change · deployment blocked</span></div><div class="gate-right">DEPLOYMENT GATE <span class="gate-chevron">⌄</span></div>';
    } else if (stats.failures > 0) {
      gate.className = "gate-bar review";
      gate.innerHTML = '<div class="gate-symbol">!</div><div class="gate-copy"><strong>REVIEW REQUIRED</strong><span>No new regressions, but failures or execution issues need review</span></div><div class="gate-right">DEPLOYMENT GATE <span class="gate-chevron">⌄</span></div>';
    } else {
      gate.className = "gate-bar";
      gate.innerHTML = '<div class="gate-symbol">✓</div><div class="gate-copy"><strong>VERIFIED ON TEST SUITE</strong><span>Every case matched its expected behaviour · verification is suite-scoped</span></div><div class="gate-right">DEPLOYMENT GATE <span class="gate-chevron">⌄</span></div>';
    }
    $("resultCount").textContent = stats.total;
    $("resultsSummary").textContent = stats.regressions + " regressions · " + stats.failures + " review item" + (stats.failures === 1 ? "" : "s") + " · " + successCount + " passing";
    renderHeatmap(stats.results);
    renderTable(stats.results);
  }
  function cellClass(status) { return status.replace(/\s+/g, "-"); }
  function renderHeatmap(results) {
    $("heatmapCount").textContent = results.length + " TEST" + (results.length === 1 ? "" : "S");
    $("heatmapCells").innerHTML = results.length ? results.map(function (row, index) {
      return '<button class="heat-cell ' + cellClass(row.status) + (state.selectedResult === index ? " selected" : "") + '" data-index="' + index + '" title="' + escapeHtml(row.id + " · " + row.status) + '" aria-label="' + escapeHtml(row.id + " " + row.status) + '"></button>';
    }).join("") : '<div class="empty-state">No tests in this suite.</div>';
    $("heatmapCells").querySelectorAll(".heat-cell").forEach(function (cell) {
      cell.addEventListener("click", function () { showResult(Number(cell.dataset.index)); });
    });
  }
  function showResult(index) {
    if (!state.results || !state.results.results[index]) return;
    state.selectedResult = index;
    const row = state.results.results[index];
    const expected = print(row.expected);
    const original = row.original.status === "ok" ? print(row.original.value) : row.original.status + ": " + row.original.error;
    const modified = row.modified.status === "ok" ? print(row.modified.value) : row.modified.status + ": " + row.modified.error;
    const detail = '<div><strong>' + escapeHtml(row.id) + '</strong> · <span class="status-badge ' + cellClass(row.status) + '">' + escapeHtml(row.status) + '</span><br><span>' + escapeHtml(row.explanation) + '</span></div>' +
      '<div class="detail-grid"><div class="detail-item"><span>Input</span><code>' + escapeHtml(print(row.input)) + '</code></div><div class="detail-item"><span>Expected</span><code>' + escapeHtml(expected) + '</code></div><div class="detail-item"><span>Original output</span><code>' + escapeHtml(original) + '</code></div><div class="detail-item"><span>Modified output</span><code>' + escapeHtml(modified) + '</code></div></div>' +
      (row.status === "Regression" && Array.isArray(row.input.array) ? '<button class="minimize-button" id="minimizeButton">⌕ Find smaller counterexample</button>' : "");
    $("selectedTest").innerHTML = detail;
    if (row.status === "Regression" && Array.isArray(row.input.array)) {
      $("minimizeButton").addEventListener("click", async function () {
        const button = $("minimizeButton");
        button.disabled = true;
        button.textContent = "Minimizing…";
        try {
          const minimized = await engine.minimize(row, currentOptions());
          if (!minimized) { button.textContent = "Unable to minimize"; return; }
          addTimeline("Counterexample minimized in " + minimized.attempts + " bounded attempts", "red");
          button.textContent = minimized.minimized ? "Minimal input: " + print(minimized.input) : "No smaller input found (" + minimized.attempts + " attempts)";
          showToast(minimized.minimized ? "Smaller counterexample found." : "No smaller counterexample found within the attempt limit.");
        } catch (error) {
          button.textContent = "Minimization failed";
          showToast(error.message);
        }
      });
    }
    renderHeatmap(state.results.results);
  }
  function renderTable(results) {
    const body = $("resultsBody");
    if (!results.length) {
      body.innerHTML = '<tr><td class="table-empty" colspan="7">No test results in this suite.</td></tr>';
      return;
    }
    body.innerHTML = results.map(function (row, index) {
      const orig = row.original.status === "ok" ? print(row.original.value) : row.original.status;
      const mod = row.modified.status === "ok" ? print(row.modified.value) : row.modified.status;
      return '<tr><td>' + escapeHtml(row.id) + '</td><td class="input-cell" title="' + escapeHtml(print(row.input)) + '">' + escapeHtml(print(row.input)) +
        '</td><td>' + escapeHtml(print(row.expected)) + '</td><td>' + escapeHtml(orig) + '</td><td>' + escapeHtml(mod) +
        '</td><td><span class="status-badge ' + cellClass(row.status) + '">' + escapeHtml(row.status) + '</span></td><td>' +
        (row.status === "Regression" ? '<button class="row-action" data-index="' + index + '">Inspect</button>' : "") + '</td></tr>';
    }).join("");
    body.querySelectorAll(".row-action").forEach(function (button) {
      button.addEventListener("click", function () {
        showResult(Number(button.dataset.index));
        $("selectedTest").scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    });
  }
  async function runTests(source) {
    if (state.running) return;
    if (!state.tests.length) state.tests = engine.edgeCases(state.demo);
    state.running = true;
    const runButton = $("runTests");
    runButton.disabled = true;
    runButton.innerHTML = '<span class="play-icon">◌</span> Running suite…';
    const started = performance.now();
    try {
      const stats = await engine.runSuite(currentOptions());
      stats.executionTime = performance.now() - started;
      state.results = stats;
      state.stats = stats;
      renderStats(stats);
      addTimeline((source || "Regression suite") + ": " + stats.total + " tests · " + stats.regressions + " regressions", stats.regressions ? "red" : "green");
      if (state.beforeFix) {
        const before = state.beforeFix;
        const afterTrust = stats.trust === null ? "N/A" : Math.round(stats.trust) + "%";
        const beforeTrust = before.trust === null ? "N/A" : Math.round(before.trust) + "%";
        $("trustSub").textContent = "Before fix " + beforeTrust + " → after " + afterTrust;
        showToast("Fix verification · trust " + beforeTrust + " → " + afterTrust + " · modified success " + before.modifiedRate.toFixed(0) + "% → " + stats.modifiedRate.toFixed(0) + "%");
        if (stats.regressions === 0 && stats.failures === 0) addTimeline("Suggested fix verified: all tests pass", "green");
        state.beforeFix = null;
      } else if (stats.regressions) showToast(stats.regressions + " regression" + (stats.regressions === 1 ? "" : "s") + " detected. Inspect the heatmap for counterexamples.");
      else showToast(stats.failures ? "Suite completed with existing failures or execution issues." : "All test cases passed in this suite.");
    } catch (error) {
      showToast("Could not run tests: " + error.message);
      $("resultsBody").innerHTML = '<tr><td class="table-empty" colspan="7">' + escapeHtml(error.message) + '</td></tr>';
    } finally {
      state.running = false;
      runButton.disabled = false;
      runButton.innerHTML = '<span class="play-icon">▶</span> Run regression tests';
    }
  }
  function addCustomTest() {
    const arrayText = $("customArray").value.trim();
    const arr = arrayText ? arrayText.split(",").map(function (value) { return Number(value.trim()); }) : [];
    if (!arr.every(Number.isFinite)) throw new Error("Enter a comma-separated numeric array.");
    let expected;
    try { expected = JSON.parse($("customExpected").value); }
    catch (_) { throw new Error("Expected output must be valid JSON (examples: -3, null, [1,2])."); }
    const input = { array: arr };
    if (state.demo.id === "binary") {
      const target = Number($("customTarget").value);
      if (!Number.isFinite(target)) throw new Error("Binary search requires a numeric target.");
      if (arr.some(function (value, index) { return index > 0 && value < arr[index - 1]; })) throw new Error("Binary search input must be sorted ascending.");
      input.target = target;
    }
    const test = { id: "C" + String(state.custom.length + 1).padStart(2, "0"), input: input, expected: expected, demoId: state.demo.id };
    state.custom.push(test);
    state.tests.push(test);
    state.results = null;
    renderEmpty();
    $("customDialog").close();
    addTimeline("Added custom test " + test.id, "violet");
    showToast(test.id + " added · running the updated suite");
    runTests("Custom test validation");
  }
  function updateDiff() {
    const left = $("originalCode").value.split("\n");
    const right = $("modifiedCode").value.split("\n");
    const rows = left.length * right.length > 40000 ? null : Array.from({ length: left.length + 1 }, function () { return new Array(right.length + 1).fill(0); });
    if (rows) {
      for (let i = left.length - 1; i >= 0; i--) {
        for (let j = right.length - 1; j >= 0; j--) rows[i][j] = left[i] === right[j] ? rows[i + 1][j + 1] + 1 : Math.max(rows[i + 1][j], rows[i][j + 1]);
      }
    }
    let oldLines = [];
    let newLines = [];
    if (!rows) {
      oldLines = left.map(function (line) { return { type: "removed", line: line }; });
      newLines = right.map(function (line) { return { type: "added", line: line }; });
    } else {
      let i = 0, j = 0;
      while (i < left.length || j < right.length) {
        if (i < left.length && j < right.length && left[i] === right[j]) {
          oldLines.push({ type: "same", line: left[i++] });
          newLines.push({ type: "same", line: right[j++] });
        } else if (j < right.length && (i === left.length || rows[i][j + 1] >= rows[i + 1][j])) newLines.push({ type: "added", line: right[j++] });
        else oldLines.push({ type: "removed", line: left[i++] });
      }
    }
    function renderSide(title, lines) {
      return '<div class="diff-side"><div class="diff-side-title">' + title + '</div>' + lines.map(function (item, index) {
        return '<div class="diff-line ' + (item.type === "same" ? "" : item.type) + '">' + String(index + 1).padStart(2, "0") + '  ' + escapeHtml(item.line || " ") + '</div>';
      }).join("") + '</div>';
    }
    $("diffContent").innerHTML = renderSide("− ORIGINAL", oldLines) + renderSide("+ AI-MODIFIED", newLines);
    $("diffPanel").classList.remove("hidden");
    $("diffPanel").scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  function downloadReport(format) {
    if (!state.results) {
      showToast("Run the suite before exporting a report.");
      return;
    }
    const report = {
      product: "CodeCorrector",
      algorithm: state.demo.name,
      generatedAt: new Date().toISOString(),
      seed: format === "json" ? 1337 : undefined,
      trustScore: state.results.trust,
      regressionRiskPercent: state.results.risk,
      originalSuccessRatePercent: state.results.originalRate,
      modifiedSuccessRatePercent: state.results.modifiedRate,
      totalTests: state.results.total,
      regressions: state.results.regressions,
      deploymentGate: state.results.regressions ? "REGRESSION DETECTED" : state.results.failures ? "REVIEW REQUIRED" : "VERIFIED ON TEST SUITE",
      results: state.results.results.map(function (row) {
        return { id: row.id, input: row.input, expected: row.expected, original: row.original, modified: row.modified, status: row.status, explanation: row.explanation };
      })
    };
    let content, type, filename;
    if (format === "csv") {
      const columns = ["id", "input", "expected", "original", "modified", "status", "explanation"];
      const quote = function (value) { return '"' + String(value).replace(/"/g, '""') + '"'; };
      content = [columns.join(",")].concat(report.results.map(function (row) {
        return columns.map(function (key) { return quote(typeof row[key] === "object" ? JSON.stringify(row[key]) : row[key]); }).join(",");
      })).join("\r\n");
      content = "# regressionRiskPercent=" + report.regressionRiskPercent + ",trustScore=" + report.trustScore + "\r\n" + content;
      type = "text/csv"; filename = "codecorrector-" + state.demo.id + "-report.csv";
    } else {
      content = JSON.stringify(report, null, 2); type = "application/json"; filename = "codecorrector-" + state.demo.id + "-report.json";
    }
    const url = URL.createObjectURL(new Blob([content], { type: type }));
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = filename; anchor.click();
    URL.revokeObjectURL(url);
    $("exportMenu").classList.add("hidden");
    showToast(format.toUpperCase() + " verification report downloaded.");
  }
  function reset() {
    state.custom = [];
    state.beforeFix = null;
    setDemo(demos.max);
    $("diffPanel").classList.add("hidden");
    showToast("Workspace reset to the maximum-element demo.");
  }

  $("runTests").addEventListener("click", function () { runTests("Regression suite"); });
  $("rerunButton").addEventListener("click", function () { runTests("Rerun"); });
  $("edgeButton").addEventListener("click", function () {
    state.tests = engine.edgeCases(state.demo).concat(state.custom);
    addTimeline("Generated " + (state.tests.length - state.custom.length) + " smart edge cases", "violet");
    showToast("Edge cases generated · executing the suite");
    runTests("Edge-case generation");
  });
  $("fuzzButton").addEventListener("click", function () {
    const generated = engine.seededCases(state.demo, 12, 1337).map(function (test, index) {
      return { id: "F" + String(index + 1).padStart(2, "0"), input: test };
    });
    state.tests = state.tests.filter(function (test) { return !/^F\d+$/.test(test.id || ""); }).concat(generated);
    addTimeline("Seeded fuzz: 12 reproducible cases (seed 1337)", "violet");
    showToast("Generated 12 reproducible fuzz cases (seed 1337).");
    runTests("Seeded fuzz validation");
  });
  $("loadDemo").addEventListener("click", function () {
    setDemo(state.demo);
    showToast(state.demo.name + " demo loaded.");
  });
  $("resetButton").addEventListener("click", reset);
  document.querySelectorAll(".demo-link").forEach(function (button) {
    button.addEventListener("click", function () { setDemo(demos[button.dataset.demo]); showToast(demos[button.dataset.demo].name + " demo loaded."); });
  });
  $("applyFix").addEventListener("click", function () {
    state.beforeFix = state.stats;
    $("modifiedCode").value = state.demo.fix;
    updateLines("modifiedCode", "modifiedLines");
    addTimeline("Applied rule-based suggested fix for " + state.demo.name, "violet");
    showToast("Suggested fix applied · running verification suite");
    runTests("Fix verification");
  });
  $("diffButton").addEventListener("click", updateDiff);
  $("closeDiff").addEventListener("click", function () { $("diffPanel").classList.add("hidden"); });
  $("addTestButton").addEventListener("click", function () {
    $("customError").textContent = "";
    $("customTargetWrap").classList.toggle("hidden", state.demo.id !== "binary");
    $("customDialog").showModal();
  });
  $("customForm").addEventListener("submit", function (event) {
    if (event.submitter && event.submitter.id !== "saveCustom") return;
    event.preventDefault();
    try { addCustomTest(); }
    catch (error) { $("customError").textContent = error.message; }
  });
  $("exportButton").addEventListener("click", function () { $("exportMenu").classList.toggle("hidden"); });
  document.querySelectorAll(".export-menu button").forEach(function (button) {
    button.addEventListener("click", function () { downloadReport(button.dataset.format); });
  });
  document.addEventListener("click", function (event) {
    if (!$("exportMenu").contains(event.target) && event.target !== $("exportButton")) $("exportMenu").classList.add("hidden");
  });
  $("helpButton").addEventListener("click", function () {
    showToast("Rule-based analysis only · numeric-array JavaScript functions · worker isolation is not a complete hostile-code sandbox.");
  });
  [["originalCode", "originalLines"], ["modifiedCode", "modifiedLines"]].forEach(function (pair) {
    $(pair[0]).addEventListener("input", function () { updateLines(pair[0], pair[1]); });
    $(pair[0]).addEventListener("scroll", function () { $(pair[1]).scrollTop = $(pair[0]).scrollTop; });
  });

  setDemo(demos.max);
  if (new URLSearchParams(location.search).has("test") && window.CodeCorrectorTests) {
    window.CodeCorrectorTests.run(engine).then(function (result) {
      document.body.dataset.testResults = JSON.stringify(result);
      console.log("CodeCorrector acceptance tests:", result);
    }).catch(function (error) {
      document.body.dataset.testResults = JSON.stringify({ passed: false, error: error.message });
      console.error("CodeCorrector acceptance tests failed:", error);
    });
  }
})();
