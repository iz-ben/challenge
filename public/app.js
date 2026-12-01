const form = document.querySelector("#diagnostic");
const status = document.querySelector("#status");
const history = document.querySelector("#history");
const mode = document.querySelector("#mode");
const submit = document.querySelector("#run-diagnostic");
const verificationStatus = document.querySelector("#verification-status");
const widgetContainer = document.querySelector("#turnstile-widget");
const conversationView = document.body.dataset.view === "conversation";
const contextPanel = document.querySelector("#deployment-context");
let initialized = false;
let sessionReady = false;
let busy = false;
let resetting = false;
let generation = 0;
let widgetGeneration = 0;
let modeGeneration = 0;
let widgetId;
let scriptLoading;
let verifiedUntil = 0;
let verificationTimer;
let activeRequest;
let pendingSubmission;
let state = { turns: [], agentTurns: [] };

class ApiError extends Error {
  constructor(body, response) {
    const retry = Number(response.headers.get("retry-after"));
    super(
      (body.error || `Request failed (${response.status}).`) +
        (retry > 0 ? ` Retry in ${retry} seconds.` : ""),
    );
    this.status = response.status;
  }
}

async function api(path, options = {}) {
  const response = await fetch(path, options);
  const body = await response.json();
  if (!response.ok) throw new ApiError(body, response);
  return body;
}

function showError(error) {
  status.textContent =
    error instanceof Error ? error.message : "Unexpected request failure.";
}

function updateControls() {
  mode.disabled = busy || !initialized;
  document.querySelector("#verification").hidden = mode.value !== "agent";
  document.querySelector("#follow-up").hidden =
    !conversationView && mode.value !== "agent";
  for (const field of form.querySelectorAll("input, textarea, select"))
    field.disabled = busy || !initialized;
  form.elements.namedItem("message").disabled =
    busy || !initialized || (!conversationView && mode.value !== "agent");
  submit.disabled =
    busy ||
    !initialized ||
    (mode.value === "agent" && verifiedUntil <= Date.now());
  submit.textContent =
    mode.value === "agent"
      ? conversationView
        ? "Send message"
        : "Run agent"
      : "Inspect evidence";
  document.querySelector("#verify").disabled = busy;
  document.querySelector("#delete-session").disabled = resetting;
  for (const button of document.querySelectorAll("#fixtures button"))
    button.disabled = busy;
  form.setAttribute("aria-busy", String(busy));
  if (conversationView) {
    document.querySelector("#mode-notice").textContent =
      mode.value === "agent"
        ? "Gemma + Llama / Verification required"
        : "Preview / No AI calls";
    document.querySelector("#composer-help").textContent =
      mode.value !== "agent"
        ? "Preview is not live AI. Your message updates the error; attach a redacted configuration or load a case."
        : turns().length
          ? "Follow-ups are unverified reports. Update Deployment context when facts change."
          : "Your first message can supply the error. Attach a redacted configuration or load a case.";
    return;
  }
  document.querySelector("#mode-notice").textContent =
    mode.value === "agent"
      ? "Gemma + Llama agent. Inference consumes a capped demo allowance; classification is only a candidate."
      : "Deterministic preview. No AI calls or Turnstile verification.";
}

async function ensureSession(version = generation, signal) {
  if (!sessionReady) {
    await api("/api/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
      signal,
    });
    if (version !== generation) throw new Error("The session was reset.");
    sessionReady = true;
  }
}

function invalidateVerification() {
  widgetGeneration++;
  clearTimeout(verificationTimer);
  verifiedUntil = 0;
  if (widgetId !== undefined) window.turnstile.remove(widgetId);
  widgetId = undefined;
  widgetContainer.replaceChildren();
  verificationStatus.textContent =
    "Complete Turnstile before starting inference.";
  updateControls();
}

function acceptVerification(until) {
  if (!Number.isFinite(until) || until <= Date.now())
    throw new Error("The server returned expired or invalid verification.");
  verifiedUntil = until;
  clearTimeout(verificationTimer);
  verificationTimer = setTimeout(() => {
    verifiedUntil = 0;
    verificationStatus.textContent =
      "Session verification expired. Verify again.";
    updateControls();
  }, until - Date.now());
  verificationStatus.textContent = `Verified until ${new Date(until).toLocaleTimeString()}. Reset revokes access.`;
  updateControls();
}

async function loadTurnstile() {
  scriptLoading ??= new Promise((resolve, reject) => {
    let script;
    const timer = setTimeout(() => fail(), 15000);
    function fail() {
      clearTimeout(timer);
      script?.remove();
      reject(
        new Error(
          "Turnstile could not load. Check the connection and verify again.",
        ),
      );
    }
    function ready() {
      if (
        typeof window.turnstile?.render !== "function" ||
        typeof window.turnstile.ready !== "function"
      ) {
        fail();
        return;
      }
      window.turnstile.ready(() => {
        clearTimeout(timer);
        resolve();
      });
    }
    if (window.turnstile) {
      ready();
      return;
    }
    script = document.createElement("script");
    script.src =
      "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    // Dynamic scripts default to async, which Turnstile.ready() rejects.
    script.async = false;
    script.addEventListener("error", fail, { once: true });
    script.addEventListener("load", ready, { once: true });
    document.head.append(script);
  }).catch((error) => {
    scriptLoading = undefined;
    throw error;
  });
  await scriptLoading;
}

async function verifyToken(token, version, widgetVersion) {
  if (version !== generation || widgetVersion !== widgetGeneration) return;
  verificationStatus.textContent = "Checking the challenge on the server...";
  try {
    const result = await api("/api/session/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    if (version !== generation || widgetVersion !== widgetGeneration) return;
    invalidateVerification();
    acceptVerification(result.verifiedUntil);
  } catch (error) {
    if (version !== generation || widgetVersion !== widgetGeneration) return;
    invalidateVerification();
    verificationStatus.textContent =
      "Verification failed. Request a fresh challenge.";
    showError(error);
  }
}

async function prepareVerification() {
  invalidateVerification();
  const version = generation;
  const widgetVersion = widgetGeneration;
  verificationStatus.textContent = "Loading session verification...";
  try {
    await ensureSession(version);
    const challenge = await api("/api/session/challenge");
    if (version !== generation || widgetVersion !== widgetGeneration) return;
    if (challenge.verifiedUntil > Date.now()) {
      acceptVerification(challenge.verifiedUntil);
      return;
    }
    await loadTurnstile();
    if (version !== generation || widgetVersion !== widgetGeneration) return;
    const failed = () => {
      if (version !== generation || widgetVersion !== widgetGeneration) return;
      verifiedUntil = 0;
      verificationStatus.textContent =
        "Challenge failed or expired. Verify again.";
      updateControls();
      return true;
    };
    widgetId = window.turnstile.render(widgetContainer, {
      sitekey: challenge.siteKey,
      action: challenge.action,
      cData: challenge.cData,
      "response-field": false,
      callback: (token) => {
        void verifyToken(token, version, widgetVersion);
      },
      "error-callback": failed,
      "expired-callback": failed,
      "timeout-callback": failed,
    });
    verificationStatus.textContent = "Complete the Turnstile challenge.";
  } catch (error) {
    if (version !== generation || widgetVersion !== widgetGeneration) return;
    verificationStatus.textContent = `Verification is unavailable: ${error.message} No inference was started.`;
    showError(error);
  }
}

function list(parent, title, entries, ordered = false) {
  if (!entries.length) return;
  const heading = document.createElement("h4");
  heading.textContent = title;
  const items = document.createElement(ordered ? "ol" : "ul");
  for (const entry of entries) {
    const item = document.createElement("li");
    item.textContent = entry;
    items.append(item);
  }
  parent.append(heading, items);
}

function turns() {
  return [...state.turns, ...(state.agentTurns ?? [])].sort(
    (left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt),
  );
}

function render() {
  history.replaceChildren();
  const saved = turns();
  if (conversationView) {
    document.querySelector("#welcome").hidden = saved.length > 0;
    document.querySelector("#example-picker").open = saved.length === 0;
  }
  for (const turn of saved) {
    const report = turn.report;
    if (conversationView) {
      const message = document.createElement("div");
      message.className = "user-message";
      const author = document.createElement("span");
      author.className = "message-author";
      author.textContent = turn.message ? "You / Unverified follow-up" : "You";
      const text = document.createElement("p");
      text.textContent = turn.message || turn.input.error;
      message.append(author, text);
      history.append(message);
    }
    const card = document.createElement("article");
    card.dataset.mode = report.mode;
    if (conversationView) {
      card.className = "assistant-message";
      const author = document.createElement("span");
      author.className = "message-author";
      author.textContent = "Workers Triage";
      card.append(author);
    }
    const heading = document.createElement("h3");
    heading.textContent = report.title;
    const badge = document.createElement("p");
    badge.className = "badge";
    badge.textContent = conversationView
      ? `${report.mode === "agent" ? "Gemma + Llama agent" : "Deterministic preview (no AI)"} / ${report.disposition.replaceAll("_", " ")}`
      : `${report.issueClass} / ${report.disposition} / ${report.mode}`;
    card.append(heading, badge);
    let details = card;
    if (conversationView) {
      if (report.evidence.length) {
        const explanation = document.createElement("p");
        explanation.textContent = report.evidence[0];
        card.append(explanation);
      }
      details = document.createElement("details");
      details.className = "response-details";
      const summary = document.createElement("summary");
      summary.textContent = "Evidence and read-only checks";
      details.append(summary);
    } else {
      list(card, "Submitted error", [turn.input.error]);
      if (turn.message)
        list(card, "Follow-up (unverified user report)", [turn.message]);
      list(card, "Evidence", report.evidence);
    }
    list(card, "Missing evidence", report.questions);
    list(card, "Recommended steps", report.steps);
    if (conversationView) {
      list(details, "Submitted error", [turn.input.error]);
      list(details, "Evidence", report.evidence);
    }
    list(
      details,
      "Checks",
      report.observations.map(
        (observation) =>
          `${observation.tool}: ${observation.findings.join(" ")}`,
      ),
    );
    if (turn.candidate) {
      const candidate = turn.candidate;
      list(details, "Classification candidate (not diagnostic authority)", [
        candidate.status === "classified"
          ? `${candidate.abstained ? "Gemma abstained" : `Gemma proposed ${candidate.issueClass}`}. Cosine ${candidate.topSimilarity.toFixed(4)}; margin ${candidate.classMargin.toFixed(4)}. Scores are not probabilities.`
          : "Classifier unavailable in this legacy turn.",
      ]);
      if (candidate.status === "classified")
        list(details, "Candidate provenance", [
          `Index: ${candidate.indexGeneratedAt}; corpus ${candidate.corpusHash}.`,
          ...candidate.matches.map(
            (match) =>
              `${match.id}: ${match.issueClass}, cosine ${match.similarity.toFixed(4)}`,
          ),
        ]);
      list(
        details,
        "Read-only tool sequence",
        turn.trace.map(
          (entry) =>
            `${entry.request.tool} / ${entry.result.provenance} / ${entry.durationMs} ms`,
        ),
        true,
      );
      list(details, "Recorded model usage", [
        `${turn.modelRequests} Llama decisions; input ${turn.usage.promptTokens ?? "unknown"}, output ${turn.usage.completionTokens ?? "unknown"} tokens.`,
        `Gemma input ${candidate.status === "classified" ? (candidate.promptTokens ?? "unknown") : "unknown"} tokens. Reservations are separate from actual usage.`,
      ]);
    }
    const sources = document.createElement("p");
    for (const source of report.sources) {
      const url = new URL(source);
      if (
        url.protocol !== "https:" ||
        url.hostname !== "developers.cloudflare.com"
      )
        throw new Error(
          "A result contained an invalid official-reference URL.",
        );
      const link = document.createElement("a");
      link.href = url.href;
      link.textContent = "Official reference";
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      sources.append(link, document.createTextNode(" "));
    }
    details.append(sources);
    if (conversationView) card.append(details);
    if (report.escalationSummary) {
      const summary = document.createElement("pre");
      summary.textContent = report.escalationSummary;
      const copy = document.createElement("button");
      copy.type = "button";
      copy.textContent = "Copy escalation summary";
      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(report.escalationSummary);
          status.textContent = "Escalation summary copied.";
        } catch (error) {
          showError(error);
        }
      });
      const download = document.createElement("button");
      download.type = "button";
      download.className = "secondary";
      download.textContent = "Download escalation summary";
      download.addEventListener("click", () => {
        const url = URL.createObjectURL(
          new Blob([report.escalationSummary], { type: "text/plain" }),
        );
        const link = document.createElement("a");
        link.href = url;
        link.download = "workers-triage-summary.txt";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
      card.append(summary, copy, download);
    }
    history.append(card);
  }
}

function fillEvidence(input, message = "") {
  for (const [name, value] of Object.entries({
    ...input,
    message: conversationView ? "" : message,
  })) {
    const field = form.elements.namedItem(name);
    if (field) field.value = value;
  }
  updateContextSummary();
}

function updateContextSummary() {
  if (!conversationView) return;
  document.querySelector("#context-summary").textContent = form.elements
    .namedItem("configuration")
    .value.trim()
    ? "Configuration attached"
    : "Attach a redacted configuration";
}

form.addEventListener("input", updateContextSummary);

async function refresh(version = generation, restore = false) {
  const result = await api("/api/session");
  if (version !== generation) return;
  state = result;
  render();
  if (restore) {
    const latest = turns().at(-1);
    if (latest) fillEvidence(latest.input, latest.message);
  }
}

async function loadFixtures(version = generation) {
  const selectedMode = mode.value;
  const fixtures = await api(`/api/fixtures?mode=${selectedMode}`);
  if (version !== generation || mode.value !== selectedMode) return;
  const container = document.querySelector("#fixtures");
  container.replaceChildren();
  for (const fixture of fixtures) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary";
    button.textContent = fixture.title;
    button.addEventListener("click", () => {
      fillEvidence(fixture.input);
      status.textContent = `Example loaded; select ${submit.textContent}.`;
    });
    container.append(button);
  }
  updateControls();
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  const version = generation;
  const selectedMode = mode.value;
  const { message: draft = "", ...input } = Object.fromEntries(
    new FormData(form),
  );
  let message = draft;
  if (conversationView) {
    if (message.trim() && (selectedMode !== "agent" || !input.error.trim())) {
      input.error = message;
      message = "";
    }
    if (!input.error.trim() || !input.configuration.trim()) {
      contextPanel.open = true;
      status.textContent =
        "Add a deployment error and redacted Wrangler configuration, or load a sanitized case. No diagnosis was requested.";
      form.elements
        .namedItem(input.error.trim() ? "configuration" : "message")
        .focus();
      return;
    }
    if (!form.checkValidity()) {
      contextPanel.open = true;
      status.textContent = "Review the highlighted fields before sending.";
      form.reportValidity();
      return;
    }
  }
  const signature = JSON.stringify({ input, message, mode: selectedMode });
  if (pendingSubmission?.signature !== signature)
    pendingSubmission = { id: crypto.randomUUID(), signature };
  const id = pendingSubmission.id;
  const controller = new AbortController();
  activeRequest = controller;
  busy = true;
  updateControls();
  status.textContent =
    selectedMode === "agent"
      ? "Classifying evidence and running bounded read-only checks. Delete session to cancel."
      : "Inspecting sanitized evidence...";
  try {
    await ensureSession(version, controller.signal);
    const turn = await api(
      selectedMode === "agent" ? "/api/chat" : "/api/diagnose",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id,
          input,
          ...(selectedMode === "agent" ? { message } : {}),
        }),
        signal: controller.signal,
      },
    );
    if (version !== generation) return;
    pendingSubmission = undefined;
    const key = selectedMode === "agent" ? "agentTurns" : "turns";
    state[key] = [
      ...(state[key] ?? []).filter((entry) => entry.id !== turn.id),
      turn,
    ];
    fillEvidence(turn.input, turn.message);
    if (conversationView) contextPanel.open = false;
    render();
    try {
      await refresh(version);
    } catch (error) {
      throw new Error(
        `The turn was saved, but history refresh failed: ${error.message}`,
      );
    }
    if (conversationView)
      history.lastElementChild?.scrollIntoView({ block: "nearest" });
    if (version === generation)
      status.textContent =
        selectedMode === "agent"
          ? "Turn saved. Update evidence and add a follow-up for the next check."
          : "Diagnostic saved. Update evidence and inspect again.";
  } catch (error) {
    if (version !== generation) return;
    if (error instanceof ApiError) {
      pendingSubmission = undefined;
      if (error.status === 401) sessionReady = false;
      if (error.status === 401 || error.status === 403)
        invalidateVerification();
    }
    showError(error);
  } finally {
    if (activeRequest === controller) activeRequest = undefined;
    if (version === generation) {
      busy = false;
      updateControls();
    }
  }
});

document
  .querySelector("#delete-session")
  .addEventListener("click", async () => {
    if (resetting) return;
    resetting = true;
    generation++;
    activeRequest?.abort();
    busy = true;
    invalidateVerification();
    pendingSubmission = undefined;
    status.textContent = "Deleting session...";
    try {
      if (sessionReady) await api("/api/session", { method: "DELETE" });
      sessionReady = false;
      state = { turns: [], agentTurns: [] };
      render();
      form.reset();
      updateContextSummary();
      if (conversationView) contextPanel.open = false;
      status.textContent =
        "Session deleted. Load an example; agent mode requires fresh verification.";
    } catch (error) {
      showError(error);
    } finally {
      resetting = false;
      busy = false;
      updateControls();
    }
  });

mode.addEventListener("change", async () => {
  const modeVersion = ++modeGeneration;
  const version = generation;
  invalidateVerification();
  updateControls();
  try {
    await loadFixtures();
    if (modeVersion !== modeGeneration || version !== generation) return;
    if (mode.value === "agent") await prepareVerification();
  } catch (error) {
    showError(error);
  }
});
document.querySelector("#verify").addEventListener("click", () => {
  void prepareVerification();
});

async function initialize() {
  try {
    const health = await api("/api/health");
    mode.querySelector('[value="agent"]').disabled = !health.inferenceEnabled;
    if (conversationView && health.inferenceEnabled) mode.value = "agent";
    try {
      await refresh(generation, true);
      sessionReady = true;
      const latest = turns().at(-1);
      if (health.inferenceEnabled && latest)
        mode.value = latest.report.mode === "agent" ? "agent" : "deterministic";
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
    }
    await loadFixtures();
    initialized = true;
    updateControls();
    if (!health.inferenceEnabled)
      status.textContent =
        "Live inference is disabled. Preview does not call AI.";
    else if (mode.value === "agent") await prepareVerification();
  } catch (error) {
    showError(error);
  }
}

await initialize();
