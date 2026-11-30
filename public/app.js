const form = document.querySelector("#diagnostic");
const status = document.querySelector("#status");
const history = document.querySelector("#history");
let sessionReady = false;

async function api(path, options = {}) {
  const response = await fetch(path, options);
  const body = await response.json();
  if (!response.ok)
    throw new Error(body.error || `Request failed (${response.status}).`);
  return body;
}

function showError(error) {
  status.textContent =
    error instanceof Error ? error.message : "Unexpected request failure.";
}

async function ensureSession() {
  if (!sessionReady) {
    await api("/api/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    sessionReady = true;
  }
}

function list(parent, title, entries) {
  if (!entries.length) return;
  const heading = document.createElement("h4");
  heading.textContent = title;
  const items = document.createElement("ul");
  for (const entry of entries) {
    const item = document.createElement("li");
    item.textContent = entry;
    items.append(item);
  }
  parent.append(heading, items);
}

function render(turns) {
  history.replaceChildren();
  for (const turn of [...turns].reverse()) {
    const report = turn.report;
    const card = document.createElement("article");
    const heading = document.createElement("h3");
    heading.textContent = report.title;
    const badge = document.createElement("p");
    badge.className = "badge";
    badge.textContent = `${report.issueClass} / ${report.disposition} / ${report.mode}`;
    card.append(heading, badge);
    list(card, "Evidence", report.evidence);
    list(card, "Missing evidence", report.questions);
    list(card, "Recommended steps", report.steps);
    list(
      card,
      "Checks",
      report.observations.map(
        (observation) =>
          `${observation.tool}: ${observation.findings.join(" ")}`,
      ),
    );
    const sources = document.createElement("p");
    for (const source of report.sources) {
      const link = document.createElement("a");
      link.href = source;
      link.textContent = "Official reference";
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      sources.append(link, document.createTextNode(" "));
    }
    card.append(sources);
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
      card.append(summary, copy);
    }
    history.append(card);
  }
}

async function refresh() {
  const state = await api("/api/session");
  render(state.turns);
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  status.textContent = "Inspecting sanitized evidence...";
  try {
    await ensureSession();
    const input = Object.fromEntries(new FormData(form));
    await api("/api/diagnose", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: crypto.randomUUID(), input }),
    });
    await refresh();
    status.textContent =
      "Diagnostic saved. Update the evidence to answer any follow-up questions.";
  } catch (error) {
    showError(error);
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#reset").addEventListener("click", async () => {
  try {
    if (sessionReady) await api("/api/session", { method: "DELETE" });
    sessionReady = false;
    history.replaceChildren();
    status.textContent = "Session deleted.";
  } catch (error) {
    showError(error);
  }
});

async function initialize() {
  try {
    const fixtures = await api("/api/fixtures");
    for (const fixture of fixtures) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "secondary";
      button.textContent = fixture.title;
      button.addEventListener("click", () => {
        for (const [name, value] of Object.entries(fixture.input)) {
          const field = form.elements.namedItem(name);
          if (field) field.value = value;
        }
        status.textContent = "Example loaded; select Inspect evidence.";
      });
      document.querySelector("#fixtures").append(button);
    }
    const response = await fetch("/api/session");
    if (response.status === 401) return;
    const body = await response.json();
    if (!response.ok)
      throw new Error(body.error || "Could not restore the session.");
    sessionReady = true;
    render(body.turns);
  } catch (error) {
    showError(error);
  }
}

await initialize();
