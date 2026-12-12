"use strict";

(function () {
  const $ = (id) => document.getElementById(id);
  const state = {
    demos: [], demo: null, latest: null, selectedRow: null, customCases: [],
    projectId: localStorage.getItem("codeguard.project") || "default",
    db: null, running: false, demoMode: true,
    authHeader: sessionStorage.getItem("codeguard.auth") || null,
    loginPromise: null, loginResolver: null
  };
  const caseTypes = [
    ["Boundary", "First, last, absent and empty candidates where permitted."],
    ["Minimum / maximum", "Constraint-edge values and all-negative/all-positive arrays."],
    ["Duplicates", "Repeated, non-adjacent and all-identical values."],
    ["Sorted", "Sorted inputs and ranking or lookup boundaries."],
    ["Reverse-sorted", "Descending sequences where the contract permits them."],
    ["Negative", "Negative-only and mixed-sign arrays."],
    ["Seeded random", "Reproducible randomized cases from the selected seed."],
    ["Stress", "Bounded 64-element inputs in larger suites."]
  ];

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[char]);
  }
  function format(value) {
    try { return JSON.stringify(value); } catch (_) { return String(value); }
  }
  function toast(message) {
    const node = $("toast");
    node.textContent = message;
    node.classList.add("show");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => node.classList.remove("show"), 3300);
  }
  async function request(path, body, authAttempts) {
    const options = body === undefined ? {} : {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    };
    if (state.authHeader) {
      if (!options.headers) options.headers = {};
      options.headers.Authorization = state.authHeader;
    }
    const response = await fetch(path, options);
    if (response.status === 401 && (authAttempts || 0) < 2) {
      state.authHeader = null;
      sessionStorage.removeItem("codeguard.auth");
      try { await response.body.cancel(); } catch (_) {}
      const token = await ensureLogin((authAttempts || 0) ? "Those credentials were rejected. Try again." : "");
      if (!token) throw new Error("Authentication is required to use the CodeGuard API.");
      return request(path, body, (authAttempts || 0) + 1);
    }
    let data;
    try { data = await response.json(); } catch (_) { throw new Error("The local server returned an invalid response."); }
    if (!response.ok) {
      if (response.status === 401) {
        state.authHeader = null;
        sessionStorage.removeItem("codeguard.auth");
      }
      throw new Error(data.error || (response.status === 401 ? "Login rejected. Reload the page to try again." : "Local request failed."));
    }
    return data;
  }
  function ensureLogin(message) {
    if (state.loginPromise) return state.loginPromise;
    state.loginPromise = new Promise((resolve) => {
      state.loginResolver = resolve;
      $("loginError").textContent = message || "";
      $("loginUser").value = "";
      $("loginPassword").value = "";
      $("loginDialog").showModal();
      $("loginUser").focus();
    }).finally(() => { state.loginPromise = null; });
    return state.loginPromise;
  }
  function initializeLogin() {
    $("loginForm").addEventListener("submit", (event) => {
      event.preventDefault();
      const username = $("loginUser").value;
      const password = $("loginPassword").value;
      if (!username || !password) {
        $("loginError").textContent = "Enter both username and password.";
        return;
      }
      const binary = new TextEncoder().encode(username + ":" + password);
      const encoded = btoa(Array.from(binary, (byte) => String.fromCharCode(byte)).join(""));
      state.authHeader = "Basic " + encoded;
      sessionStorage.setItem("codeguard.auth", state.authHeader);
      $("loginPassword").value = "";
      const resolve = state.loginResolver;
      state.loginResolver = null;
      $("loginDialog").close();
      if (resolve) resolve(state.authHeader);
    });
    $("loginDialog").addEventListener("close", () => {
      if (state.loginResolver) {
        const resolve = state.loginResolver;
        state.loginResolver = null;
        resolve(null);
      }
    });
  }
  function currentProject() {
    const id = ($("projectId").value || $("settingsProject").value || "default").trim().slice(0, 80) || "default";
    state.projectId = id;
    $("projectId").value = id;
    $("settingsProject").value = id;
    $("projectBadge").textContent = id + " project";
    localStorage.setItem("codeguard.project", id);
    return id;
  }
  function renderCustomCases() {
    const list = $("customCaseList");
    if (!list) return;
    list.innerHTML = state.customCases.map((item, index) =>
      `<div class="custom-case"><code>C${String(index + 1).padStart(2, "0")} · ${esc(format(item.args))}</code><button class="row-inspect" data-remove-case="${index}">Remove</button></div>`
    ).join("");
    list.querySelectorAll("[data-remove-case]").forEach((button) => button.addEventListener("click", () => {
      state.customCases.splice(Number(button.dataset.removeCase), 1);
      renderCustomCases();
      $("customCaseHint").textContent = `${state.customCases.length} custom case(s) will be included in the next run.`;
    }));
  }
  function demoById(id) { return state.demos.find((demo) => demo.id === id); }
  function selectDemo(id, keepCode) {
    const demo = demoById(id);
    if (!demo) return;
    state.demo = demo;
    state.customCases = [];
    renderCustomCases();
    state.demoMode = !keepCode;
    $("demoSelect").value = demo.id;
    $("statementInput").value = demo.statement;
    $("constraintsInput").value = demo.constraints;
    $("formatText").textContent = demo.input_format;
    $("customCaseHint").textContent = "Expected arguments: " + demo.input_format.replace(/^Python function \w+\(/, "").replace(/\);?.*$/, "");
    $("customArgs").placeholder = demo.id === "binary-search"
      ? "Example: [[1, 4, 8], 8]"
      : demo.id === "kth-smallest" ? "Example: [[8, 2, 5], 1]" : "Example: [[-5, -2, 7]]";
    $("labSeedLabel").textContent = $("seedInput").value || "1337";
    if (!keepCode) {
      $("referenceCode").value = demo.reference;
      $("candidateCode").value = demo.candidate;
    }
    state.latest = null;
    $("resultsTable").innerHTML = '<tr><td colspan="6" class="empty-cell">No completed validation yet.</td></tr>';
    $("resultSummary").textContent = "Results from the latest run appear here.";
    $("diagnosticDetail").innerHTML = '<div class="empty-state">No diagnostic selected.</div>';
    $("latestCaption").textContent = demo.name + " · demonstration example";
    $("latestSignal").innerHTML = '<div class="signal-empty">Ready to validate the editable reference and candidate implementations.</div>';
    updateSummary(null);
    scanCandidate();
    $("customCaseHint").textContent += " · " + demo.constraints;
    document.querySelectorAll(".template-card").forEach((card) => card.classList.toggle("selected", card.dataset.demo === id));
  }
  function populateDemos() {
    $("demoSelect").innerHTML = state.demos.map((demo) => `<option value="${esc(demo.id)}">${esc(demo.name)}</option>`).join("");
    $("templateCards").innerHTML = state.demos.map((demo, index) =>
      `<button class="template-card" data-demo="${esc(demo.id)}"><span class="template-symbol">${["⌕", "∑", "≋", "↕", "±"][index] || "⌘"}</span><span><b>${esc(demo.name)}</b><small>${esc(demo.function)} · supported template</small></span></button>`
    ).join("");
    $("caseTypeGrid").innerHTML = caseTypes.map(([name, description]) =>
      `<div class="case-type"><b>${esc(name)}</b><small>${esc(description)}</small></div>`
    ).join("");
  }
  function buildPayload(caseCount) {
    return {
      demo_id: state.demo.id,
      project_id: currentProject(),
      reference: $("referenceCode").value,
      candidate: $("candidateCode").value,
      case_count: Number(caseCount || $("caseCount").value),
      seed: Number($("seedInput").value || 1337),
      custom_cases: state.customCases,
      demonstration: state.demoMode && $("referenceCode").value === state.demo.reference
        && $("candidateCode").value === state.demo.candidate && state.customCases.length === 0
    };
  }
  function badge(status) {
    const passed = status === "Passed";
    const warning = status === "Unsupported syntax" || status === "Potential complexity problem";
    return `<span class="badge ${passed ? "" : warning ? "warn" : "fail"}">${esc(status)}</span>`;
  }
  function renderRows(results) {
    const maxRows = 250;
    const shown = results.slice(0, maxRows);
    $("resultsTable").innerHTML = shown.length ? shown.map((row, index) => {
      const inputText = `${state.demo.function}(${row.args.map(format).join(", ")})`;
      return `<tr><td><button class="case-button" data-inspect="${index}">${esc(row.id)} · ${esc(inputText)}</button></td><td>${esc(format(row.expected))}</td><td>${esc(row.reference_error ? row.reference_error.category : format(row.reference_output))}</td><td>${esc(row.candidate_error ? row.candidate_error.category : format(row.candidate_output))}</td><td>${badge(row.status)}</td><td>${row.issue ? `<button class="row-inspect" data-inspect="${index}">Inspect</button>` : ""}</td></tr>`;
    }).join("") + (results.length > maxRows ? `<tr><td colspan="6" class="empty-cell">Showing first ${maxRows} of ${results.length} completed cases. Full suite is saved locally.</td></tr>` : "")
      : '<tr><td colspan="6" class="empty-cell">No cases were completed within the execution limit.</td></tr>';
    $("resultsTable").querySelectorAll("[data-inspect]").forEach((button) => {
      button.addEventListener("click", () => inspectRow(Number(button.dataset.inspect)));
    });
  }
  function inspectRow(index) {
    if (!state.latest || !state.latest.results[index]) return;
    state.selectedRow = index;
    const row = state.latest.results[index];
    renderDiagnostic(row);
    document.querySelector("#detector").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function renderDiagnostic(row) {
    if (!row || !row.issue) {
      $("diagnosticDetail").innerHTML = `<div class="diagnostic-card"><h3>No error confirmed for this case</h3><p>Expected: <code>${esc(format(row && row.expected))}</code> · Candidate: <code>${esc(format(row && row.candidate_output))}</code></p></div>`;
      return;
    }
    const trigger = row.candidate_error || row.reference_error;
    const line = row.issue.line || (trigger && trigger.line);
    $("diagnosticDetail").innerHTML = `<div class="diagnostic-card"><h3>${esc(row.issue.category)} · ${row.issue.confirmed ? "Confirmed" : "Heuristic suspicion"}</h3>
      <p>${esc(row.issue.explanation)}</p><div class="diagnostic-grid">
      <div><small>Source line</small><code>${line ? esc(line) : "Not identified"}</code></div>
      <div><small>Triggering input</small><code>${esc(format(row.args))}</code></div>
      <div><small>Expected output</small><code>${esc(format(row.expected))}</code></div>
      <div><small>Actual candidate output</small><code>${trigger ? esc(trigger.category + ": " + trigger.error) : esc(format(row.candidate_output))}</code></div>
      <div><small>Suggested correction</small><code>${esc(row.issue.suggestion || "Inspect the contract and failing branch.")}</code></div>
      <div><small>Evidence</small><code>${row.issue.confirmed ? "Oracle mismatch or interpreter-reported error" : "Static pattern match only"}</code></div>
      </div>${row.status !== "Passed" && row.args[0] instanceof Array ? `<div class="detail-block"><button class="btn ghost" id="minimizeRow">⌕ Minimize this counterexample</button><p id="minimizeOutput">Bounded delta-debugging removes array elements while preserving the failure.</p></div>` : ""}</div>`;
    const minimizeButton = $("minimizeRow");
    if (minimizeButton) minimizeButton.addEventListener("click", () => minimize(row, minimizeButton));
  }
  async function minimize(row, button) {
    button.disabled = true;
    button.textContent = "Minimizing…";
    try {
      const minimized = await request("/api/minimize", {
        demo_id: state.demo.id, args: row.args, project_id: currentProject(),
        reference: $("referenceCode").value, candidate: $("candidateCode").value
      });
      $("minimizeOutput").textContent = `Counterexample: ${format(minimized.args)} · ${minimized.attempts} bounded attempts${minimized.minimized ? " · reduced" : " · no smaller input found"}`;
    } catch (error) {
      $("minimizeOutput").textContent = "Minimization failed: " + error.message;
    } finally {
      button.disabled = false;
      button.textContent = "⌕ Minimize this counterexample";
    }
  }
  function updateSummary(result) {
    if (!result) {
      $("metricTotal").textContent = "—";
      $("metricPass").textContent = "—";
      $("metricConfidence").textContent = "—";
      $("metricTime").textContent = "—";
      $("gaugeValue").innerHTML = "—<small>%</small>";
      $("gaugeArc").style.strokeDashoffset = "267";
      $("confidenceBars").innerHTML = '<div class="empty-state">Run the validator to populate actual metrics.</div>';
      ["totalFill", "passFill", "confidenceFill", "timeFill"].forEach((id) => { $(id).style.width = "0%"; });
      return;
    }
    const metrics = result.metrics;
    $("metricTotal").textContent = `${metrics.total}`;
    $("metricPass").textContent = `${metrics.pass_rate.toFixed(1)}%`;
    $("metricConfidence").textContent = metrics.confidence === null ? "N/A" : `${metrics.confidence.toFixed(1)}%`;
    $("metricTime").textContent = `${metrics.execution_time_ms.toFixed(1)} ms`;
    $("totalFill").style.width = `${Math.min(100, metrics.total / 100)}%`;
    $("passFill").style.width = `${metrics.pass_rate}%`;
    $("confidenceFill").style.width = `${metrics.confidence || 0}%`;
    $("timeFill").style.width = `${Math.min(100, metrics.execution_time_ms / 50)}%`;
    $("gaugeValue").innerHTML = `${metrics.confidence === null ? "N/A" : metrics.confidence.toFixed(1)}<small>%</small>`;
    $("gaugeArc").style.strokeDashoffset = `${267 - (267 * (metrics.confidence || 0) / 100)}`;
    $("coverageDisclosure").textContent = `${metrics.coverage_warning} Executed ${metrics.total} of ${result.selected_case_count} selected cases.${result.execution_limited ? " Suite hit the local 12-second safety limit." : ""}`;
    const bars = [
      ["Actual test pass rate", metrics.pass_rate],
      ["Boundary coverage", metrics.boundary_coverage],
      ["Adversarial case performance", metrics.adversarial_performance],
      ["Stress test performance", metrics.stress_performance],
      ["Execution consistency (repeat runs)", metrics.execution_consistency],
      ["Demo mutation probe detection", metrics.mutation_detection_rate]
    ];
    $("confidenceBars").innerHTML = bars.map(([label, amount]) =>
      `<div><div class="bar-item-head"><span>${esc(label)}</span><b>${amount === null ? "N/A" : `${Number(amount).toFixed(1)}%`}</b></div><div class="bar-track"><i style="width:${amount === null ? 0 : Math.max(0, Math.min(100, amount))}%"></i></div></div>`
    ).join("");
    $("advancedConfidence").textContent = state.db && state.db.pro_unlocked
      ? `Pro local analytics: ${result.history_prioritized ? "historical test priority applied" : "no matching recurring history; default priority used"} · ${result.metrics.adversarial_coverage}% adversarial coverage.`
      : "Pro adds cross-project pattern views and expanded analytics; this does not change the test evidence.";
  }
  function renderLatest(result) {
    const metrics = result.metrics;
    const failed = result.results.filter((row) => row.status !== "Passed");
    $("latestCaption").textContent = `${state.demo.name} · seed ${result.seed} · ${result.demonstration ? "demo" : "local run"}`;
    $("latestSignal").innerHTML = `<div class="signal-result"><div class="signal-score">${metrics.pass_rate.toFixed(1)}%</div><div><b>${failed.length ? `${failed.length} failing case${failed.length === 1 ? "" : "s"}` : "All executed cases passed"}</b><p>${metrics.total} completed · ${metrics.confidence === null ? "confidence unavailable" : `heuristic confidence ${metrics.confidence.toFixed(1)}%`}</p></div></div>`;
    $("resultSummary").textContent = `${metrics.passed} passed · ${metrics.failed} failed · ${metrics.total} executed · ${metrics.coverage_warning}`;
    if (result.execution_limited) $("resultSummary").textContent += ` · suite stopped at local time limit; ${result.selected_case_count} were selected.`;
    renderRows(result.results);
    $("stressSummary").textContent = `Latest run: ${metrics.total} actual cases · ${metrics.stress_performance === null ? "no stress cases in this suite" : `${metrics.stress_performance.toFixed(1)}% stress performance`} · ${metrics.execution_time_ms.toFixed(1)} ms.`;
  }
  async function runValidation(caseCount) {
    if (state.running || !state.demo) return;
    state.running = true;
    const buttons = [$("runButton"), $("runButtonBottom"), $("runLab"), $("stressButton"), $("runStressSettings"), $("rerunButton")].filter(Boolean);
    buttons.forEach((button) => { button.disabled = true; });
    $("runProgress").classList.remove("hidden");
    $("progressText").textContent = `${caseCount || $("caseCount").value} selected`;
    $("runProgress").querySelector("span").textContent = "Interpreting reference and candidate…";
    try {
      const result = await request("/api/validate", buildPayload(caseCount));
      state.latest = result;
      updateSummary(result);
      renderLatest(result);
      if (result.results.length) {
        const firstIssue = result.results.find((row) => row.issue);
        if (firstIssue) renderDiagnostic(firstIssue);
        else renderDiagnostic(result.results[0]);
      }
      if (result.execution_limited) toast(`Stopped at the local safety limit after ${result.metrics.total} cases.`);
      else toast(`${result.metrics.total} tests completed · ${result.metrics.failed} failures.`);
      await refreshState();
      await scanCandidate();
      if (caseCount && Number(caseCount) >= 1000) document.querySelector("#stressSummary").scrollIntoView({ behavior: "smooth", block: "center" });
    } catch (error) {
      toast("Validation failed: " + error.message);
      $("resultSummary").textContent = error.message;
    } finally {
      state.running = false;
      buttons.forEach((button) => { button.disabled = false; });
      $("runProgress").classList.add("hidden");
    }
  }
  async function scanCandidate() {
    if (!state.demo) return;
    try {
      const response = await request("/api/analyze", {
        demo_id: state.demo.id, project_id: currentProject(), candidate: $("candidateCode").value
      });
      const hint = $("predictiveHint");
      if (response.warnings.length) {
        hint.classList.add("warning");
        hint.innerHTML = `<span class="hint-count">${response.warnings.length} evidence-based hint${response.warnings.length === 1 ? "" : "s"}</span> · ${esc(response.warnings.map((item) => item.category + ": " + item.explanation).join(" "))} Static pattern, not a confirmed error.`;
      } else {
        hint.classList.remove("warning");
        hint.textContent = `${response.message} ${response.historical_records} local historical pattern(s) available.`;
      }
    } catch (error) {
      $("predictiveHint").textContent = "Predictive scan unavailable: " + error.message;
    }
  }
  async function refreshState() {
    try {
      state.db = await request(`/api/state?project_id=${encodeURIComponent(currentProject())}`);
      renderDna();
      renderHistory();
      $("sessionCount").textContent = state.db.sessions.length;
      $("entitlementStatus").textContent = state.db.pro_unlocked ? "PRO · DEMO UNLOCKED" : "FREE · ₹0";
      $("upgradeButton").textContent = state.db.pro_unlocked ? "Pro demo entitlement active" : "Unlock demo Pro · ₹10";
      $("upgradeButton").disabled = state.db.pro_unlocked;
      $("crossProjectPanel").classList.toggle("hidden", !state.db.pro_unlocked);
      if (state.db.pro_unlocked) {
        $("crossProjectList").innerHTML = state.db.cross_project_dna.length
          ? state.db.cross_project_dna.map((item) => `<div class="dna-item"><strong>${esc(item.category)}<small>${item.projects} project(s)</small></strong><code>${item.fingerprints} fingerprint(s) · ${item.occurrences} recorded occurrences</code><span class="dna-count">${item.occurrences}</span></div>`).join("")
          : '<div class="empty-state">Cross-project data appears after validation records exist.</div>';
      }
    } catch (error) {
      toast("Could not load local history: " + error.message);
    }
  }
  function renderDna() {
    const dna = state.db.dna;
    const occurrenceCount = dna.reduce((sum, item) => sum + item.count, 0);
    $("dnaPatterns").textContent = dna.length;
    $("dnaOccurrences").textContent = occurrenceCount;
    $("dnaTop").textContent = dna.length ? dna[0].category : "—";
    $("dnaCaption").textContent = `Project ${state.projectId} · ${dna.length} pattern fingerprint(s) · evidence is local to this database.`;
    $("dnaList").innerHTML = dna.length ? dna.map((item) => {
      const trigger = item.trigger || {};
      return `<div class="dna-item"><strong>${esc(item.category)}${item.demo_mode ? '<small class="pro-note-inline">DEMO EXAMPLE</small>' : ""}<small>First ${esc(item.first_seen)}<br>Last ${esc(item.last_seen)}</small></strong><code>Seen ${item.count}× · input ${esc(format(trigger.args))}<br>Expected ${esc(format(trigger.expected))} · actual ${esc(format(trigger.actual))}<br>Suggestion: ${esc(item.suggestion)}${item.verification ? `<br>Correction verified ${item.verification.verified ? "✓" : "not verified"} · ${esc(item.verification.timestamp || "")}` : ""}</code><span class="dna-count">×${item.count}</span>${item.user_correction ? `<button class="btn ghost restore-correction" data-code="${esc(item.user_correction)}">Load verified correction</button>` : ""}</div>`;
    }).join("") : '<div class="empty-state">No recorded mistakes yet. A mismatch is stored after a real validation.</div>';
    $("dnaList").querySelectorAll(".restore-correction").forEach((button) => button.addEventListener("click", () => {
      $("candidateCode").value = button.dataset.code;
      navigateTo("validator");
      scanCandidate();
    }));
  }
  function renderHistory() {
    const versions = state.db.versions;
    $("versionCount").textContent = `${versions.length} VERSION${versions.length === 1 ? "" : "S"}`;
    if (!versions.length) {
      $("historyChart").innerHTML = '<div class="empty-state">Run a validation to start the version timeline.</div>';
      $("versionList").innerHTML = '<div class="empty-state">No saved versions.</div>';
      return;
    }
    const chronological = versions.slice().reverse();
    $("historyChart").innerHTML = buildChart(chronological);
    $("versionList").innerHTML = versions.map((version, index) => {
      const previous = versions[index + 1];
      const changes = previous ? compareCategories(previous.error_categories, version.error_categories) : { resolved: [], introduced: version.error_categories };
      return `<div class="version-item"><div><b>Version ${versions.length - index} · ${esc(demoById(version.demo_id)?.name || version.demo_id)} ${version.demo_mode ? '<span class="pro-note-inline">· DEMO</span>' : ""}</b><small>${esc(version.created_at)} · ${version.error_categories.length ? `errors: ${esc(version.error_categories.join(", "))}` : "no error category recorded"}</small><small>${changes.resolved.length ? `Resolved: ${esc(changes.resolved.join(", "))}. ` : ""}${changes.introduced.length ? `New: ${esc(changes.introduced.join(", "))}` : ""}</small></div><span class="version-rate">${Number(version.pass_rate).toFixed(1)}%</span><div class="version-actions"><button class="row-inspect" data-diff="${version.id}">Diff</button><button class="row-inspect" data-compare="${version.id}">Compare current</button><button class="row-inspect" data-restore="${version.id}">Restore</button></div></div><details class="version-code"><summary>Inspect saved source · ${esc(version.session_id)}</summary><pre>${esc(version.code)}</pre></details>`;
    }).join("");
    $("versionList").querySelectorAll("[data-restore]").forEach((button) => button.addEventListener("click", () => restoreVersion(Number(button.dataset.restore))));
    $("versionList").querySelectorAll("[data-diff]").forEach((button) => button.addEventListener("click", () => showVersionDiff(Number(button.dataset.diff))));
    $("versionList").querySelectorAll("[data-compare]").forEach((button) => button.addEventListener("click", () => compareVersion(Number(button.dataset.compare), button)));
  }
  function compareCategories(oldList, newList) {
    return { resolved: oldList.filter((item) => !newList.includes(item)), introduced: newList.filter((item) => !oldList.includes(item)) };
  }
  function buildChart(versions) {
    const width = 900, height = 180, pad = 32;
    const points = versions.map((version, index) => {
      const x = pad + (versions.length === 1 ? (width - 2 * pad) / 2 : index * (width - 2 * pad) / (versions.length - 1));
      const y = height - pad - (Number(version.pass_rate) / 100) * (height - 2 * pad);
      return { x, y, version };
    });
    const line = points.map((point, index) => `${index ? "L" : "M"}${point.x},${point.y}`).join(" ");
    const horizontal = [0, 50, 100].map((rate) => {
      const y = height - pad - (rate / 100) * (height - 2 * pad);
      return `<line class="chart-gridline" x1="${pad}" y1="${y}" x2="${width - pad}" y2="${y}"/><text class="chart-label" x="0" y="${y + 3}">${rate}%</text>`;
    }).join("");
    return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Pass rate trend">${horizontal}<path class="chart-line" d="${line}"/>${points.map((point, index) => `<circle class="chart-point" cx="${point.x}" cy="${point.y}" r="4"><title>Version ${index + 1}: ${Number(point.version.pass_rate).toFixed(1)}%</title></circle>`).join("")}</svg>`;
  }
  function showVersionDiff(id) {
    const version = state.db.versions.find((item) => item.id === id);
    if (!version) return;
    const current = $("candidateCode").value.split("\n");
    const old = version.code.split("\n");
    const max = Math.max(old.length, current.length);
    let html = "";
    for (let index = 0; index < max; index++) {
      if (old[index] === current[index]) html += `<div class="diff-line">${esc(old[index] || "")}</div>`;
      else {
        if (old[index] !== undefined) html += `<div class="diff-line removed">− ${esc(old[index])}</div>`;
        if (current[index] !== undefined) html += `<div class="diff-line added">+ ${esc(current[index])}</div>`;
      }
    }
    const details = $("versionList").querySelector(`[data-diff="${id}"]`).closest(".version-item");
    const prior = details.nextElementSibling;
    if (prior && prior.classList.contains("version-diff")) prior.remove();
    else details.insertAdjacentHTML("afterend", `<div class="detail-block version-diff"><p>Saved version compared line-by-line with the current editor (simple positional diff).</p>${html}</div>`);
  }
  async function compareVersion(id, button) {
    button.disabled = true;
    button.textContent = "Comparing…";
    try {
      const result = await request("/api/compare", {
        version_id: id, project_id: currentProject(), candidate: $("candidateCode").value
      });
      const item = button.closest(".version-item");
      const existing = item.parentElement.querySelector(`.version-compare[data-version="${id}"]`);
      if (existing) existing.remove();
      const details = result.changed_cases.slice(0, 40).map((row) =>
        `<p><b>${esc(row.status)} ${esc(row.id)}</b> · input ${esc(format(row.args))} · expected ${esc(format(row.expected))} · saved ${esc(format(row.saved))} → current ${esc(format(row.current))}</p>`
      ).join("");
      item.insertAdjacentHTML("afterend", `<div class="detail-block version-compare" data-version="${id}"><b>Same saved suite · ${result.total} cases</b><p>Saved ${result.saved_pass_rate}% → current ${result.current_pass_rate}% · ${result.regressions} regression(s) · ${result.improvements} improvement(s) · ${result.execution_time_ms} ms</p><p>${esc(result.message)} ${result.changed_case_count > 40 ? `Showing 40 of ${result.changed_case_count} changed cases.` : ""}</p>${details || "<p>No pass/fail behavior changed on these saved inputs.</p>"}</div>`);
    } catch (error) {
      toast("Version comparison failed: " + error.message);
    } finally {
      button.disabled = false;
      button.textContent = "Compare current";
    }
  }
  function restoreVersion(id) {
    const version = state.db.versions.find((item) => item.id === id);
    if (!version || !window.confirm("Load this saved candidate into the editor? The current text will be replaced.")) return;
    if (state.demo.id !== version.demo_id) selectDemo(version.demo_id, false);
    $("candidateCode").value = version.code;
    navigateTo("validator");
    scanCandidate();
    toast("Saved source loaded. Run validation to compare it against the current suite.");
  }
  function applySelectedFix() {
    if (!state.demo) return;
    const previous = state.latest && state.latest.metrics ? `${state.latest.metrics.pass_rate}%` : "not yet measured";
    $("candidateCode").value = state.demo.fix;
    scanCandidate();
    toast(`Template correction loaded · previous pass rate ${previous}. Run the same suite to verify it.`);
  }
  function navigateTo(id) {
    const section = $(id);
    if (!section) return;
    section.scrollIntoView({ behavior: "smooth", block: "start" });
    $("crumbLabel").textContent = document.querySelector(`[data-section="${id}"]`)?.textContent.trim() || id;
    document.querySelectorAll(".nav-link").forEach((link) => link.classList.toggle("active", link.dataset.section === id));
    $("sidebar").classList.remove("open");
  }
  function download(name, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function exportReport() {
    if (!state.latest) { toast("Run a validation before exporting a report."); return; }
    try {
      const response = await request("/api/export", { session_id: state.latest.session_id });
      download(`codeguard-${state.demo.id}-report.json`, JSON.stringify(response.report, null, 2), "application/json");
      toast("Diagnostic report downloaded.");
    } catch (error) { toast(error.message); }
  }
  async function exportBackup() {
    try {
      const backup = await request("/api/backup", {});
      download("codeguard-local-backup.json", JSON.stringify(backup, null, 2), "application/json");
      toast("Local workspace backup downloaded.");
    } catch (error) { toast(error.message); }
  }
  async function restoreBackup(file) {
    if (file.size > 2_000_000) { toast("Backup file exceeds the 2 MB request limit."); return; }
    try {
      const data = JSON.parse(await file.text());
      const result = await request("/api/restore", data);
      toast(result.message);
      await refreshState();
    } catch (error) { toast("Backup restore failed: " + error.message); }
  }
  async function addCustomCase() {
    try {
      const args = JSON.parse($("customArgs").value);
      if (!Array.isArray(args)) throw new Error("Arguments must be a JSON array.");
      const signatureCount = state.demo.id === "binary-search" || state.demo.id === "kth-smallest" ? 2 : 1;
      if (args.length !== signatureCount) throw new Error(`This template requires ${signatureCount} function argument(s).`);
      state.customCases.push({ args });
      renderCustomCases();
      $("customArgs").value = "";
      $("customCaseHint").textContent = `${state.customCases.length} custom case(s) will be included in the next run.`;
      await runValidation();
    } catch (error) { toast("Custom case not added: " + error.message); }
  }
  async function checkout() {
    try {
      const result = await request("/api/checkout", {});
      $("upgradeDialog").close();
      toast(result.message);
      await refreshState();
    } catch (error) { toast("Demo checkout failed: " + error.message); }
  }
  async function confirmAction(message, path, body, after) {
    if (!window.confirm(message)) return;
    try {
      await request(path, body);
      toast("Local database updated.");
      if (after) await after();
    } catch (error) { toast(error.message); }
  }

  async function init() {
    try {
      const health = await request("/api/health");
      if (!health.ok || health.native_execution !== false) throw new Error("Safe local execution mode is unavailable.");
      const demos = await request("/api/demos");
      state.demos = demos;
      populateDemos();
      $("seedInput").value = localStorage.getItem("codeguard.seed") || "1337";
      $("caseCount").value = localStorage.getItem("codeguard.caseCount") || "10";
      $("labCount").value = $("caseCount").value;
      currentProject();
      selectDemo("binary-search");
      $("demoSelect").addEventListener("change", () => selectDemo($("demoSelect").value));
      $("projectId").addEventListener("change", () => { currentProject(); refreshState(); scanCandidate(); });
      $("settingsProject").value = state.projectId;
      $("candidateCode").addEventListener("input", () => {
        state.demoMode = false;
        clearTimeout(scanCandidate.timer);
        scanCandidate.timer = setTimeout(scanCandidate, 300);
      });
      $("referenceCode").addEventListener("input", () => { state.demoMode = false; });
      $("seedInput").addEventListener("input", () => {
        $("labSeedLabel").textContent = $("seedInput").value || "1337";
        localStorage.setItem("codeguard.seed", $("seedInput").value || "1337");
      });
      $("caseCount").addEventListener("change", () => {
        localStorage.setItem("codeguard.caseCount", $("caseCount").value);
        $("labCount").value = $("caseCount").value;
      });
      $("runButton").addEventListener("click", () => runValidation());
      $("runButtonBottom").addEventListener("click", () => runValidation());
      $("runLab").addEventListener("click", () => runValidation($("labCount").value));
      $("rerunButton").addEventListener("click", () => runValidation(state.latest ? state.latest.selected_case_count : undefined));
      $("applyFix").addEventListener("click", applySelectedFix);
      $("resetCandidate").addEventListener("click", () => { state.demoMode = true; $("candidateCode").value = state.demo.candidate; scanCandidate(); toast("Template demonstration candidate restored."); });
      $("loadDemo").addEventListener("click", () => { selectDemo(state.demo.id, false); navigateTo("validator"); toast(`${state.demo.name} example loaded.`); });
      $("addCustomCase").addEventListener("click", addCustomCase);
      $("customArgs").addEventListener("keydown", (event) => { if (event.key === "Enter") addCustomCase(); });
      $("minimizeSelected").addEventListener("click", () => {
        if (!state.latest || state.selectedRow === null) return toast("Inspect a failing row first.");
        const row = state.latest.results[state.selectedRow];
        if (!row || row.status === "Passed") return toast("Select a failing case first.");
        inspectRow(state.selectedRow);
        const minimizeButton = $("minimizeRow");
        if (minimizeButton) minimizeButton.click();
      });
      $("stressButton").addEventListener("click", () => { $("stressCount").value = "1000"; $("caseCount").value = "1000"; $("seedInput").value = $("stressSeed").value; runValidation("1000"); });
      $("runStressSettings").addEventListener("click", () => { $("caseCount").value = $("stressCount").value; $("seedInput").value = $("stressSeed").value; runValidation($("stressCount").value); });
      $("stressCount").addEventListener("change", () => { $("labCount").value = $("stressCount").value; });
      $("labCount").addEventListener("change", () => { $("caseCount").value = $("labCount").value; });
      $("exportReport").addEventListener("click", exportReport);
      $("backupButton").addEventListener("click", exportBackup);
      $("restoreFile").addEventListener("change", (event) => { if (event.target.files[0]) restoreBackup(event.target.files[0]); event.target.value = ""; });
      $("saveProject").addEventListener("click", () => { $("projectId").value = $("settingsProject").value; currentProject(); refreshState(); scanCandidate(); toast(`Now using local project "${state.projectId}".`); });
      $("clearHistory").addEventListener("click", () => confirmAction("Clear all saved error fingerprints in every project? Sessions and versions will remain.", "/api/history/clear", {}, refreshState));
      $("clearAllHistory").addEventListener("click", () => confirmAction("Clear all saved error fingerprints in every project?", "/api/history/clear", {}, refreshState));
      $("deleteProject").addEventListener("click", () => confirmAction(`Delete project "${currentProject()}" and its sessions, source versions, and mistake records?`, "/api/project/delete", { project_id: currentProject() }, refreshState));
      $("upgradeButton").addEventListener("click", () => {
        if (!state.db.pro_unlocked) $("upgradeDialog").showModal();
      });
      $("confirmCheckout").addEventListener("click", (event) => { event.preventDefault(); checkout(); });
      $("helpButton").addEventListener("click", () => toast("CodeGuard interprets a bounded Python AST allowlist. It does not execute native Python or support imports, filesystem or networking."));
      $("menuToggle").addEventListener("click", () => $("sidebar").classList.toggle("open"));
      document.querySelectorAll("[data-go]").forEach((button) => button.addEventListener("click", () => navigateTo(button.dataset.go)));
      document.querySelectorAll(".nav-link").forEach((link) => link.addEventListener("click", () => {
        const label = link.textContent.trim();
        $("crumbLabel").textContent = label;
        document.querySelectorAll(".nav-link").forEach((item) => item.classList.toggle("active", item === link));
        $("sidebar").classList.remove("open");
      }));
      document.querySelectorAll(".template-card").forEach((button) => button.addEventListener("click", () => {
        selectDemo(button.dataset.demo);
        navigateTo("validator");
      }));
      $("upgradeDialog").addEventListener("click", (event) => {
        if (event.target === $("upgradeDialog")) $("upgradeDialog").close();
      });
      await refreshState();
      $("overviewMetrics").scrollIntoView({ block: "nearest" });
      if (new URLSearchParams(location.search).has("demo")) {
        $("loadDemo").click();
      }
      const sectionObserver = new IntersectionObserver((entries) => {
        const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible) {
          const link = document.querySelector(`.nav-link[data-section="${visible.target.id}"]`);
          if (link) {
            document.querySelectorAll(".nav-link").forEach((item) => item.classList.toggle("active", item === link));
            $("crumbLabel").textContent = link.textContent.trim();
          }
        }
      }, { rootMargin: "-15% 0px -70% 0px", threshold: [0, 0.1, 0.3] });
      document.querySelectorAll(".view-section").forEach((section) => sectionObserver.observe(section));
    } catch (error) {
      toast("CodeGuard could not initialize: " + error.message);
    }
  }
  initializeLogin();
  init();
})();
