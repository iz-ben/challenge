import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import snapshots from "../../evaluations/gemma-agent-demo-v3.json" with {
  type: "json",
};
import { agentTurnSchema } from "../../src/agent-schema";
import { demoScenarios } from "../../src/demo-scenarios";
import { fixtures } from "../../src/fixtures";

const recorded = snapshots.results.map((result) =>
  agentTurnSchema.parse(result.turn),
);

interface MockOptions {
  verificationStatus?: number;
  chatStatus?: number;
  scriptFails?: boolean;
  waitForChat?: () => Promise<void>;
}
async function mockAgent(page: Page, options: MockOptions = {}) {
  let exists = false;
  let verifiedUntil = 0;
  let version = 0;
  let cData = crypto.randomUUID();
  let saved: typeof recorded = [];
  const submitted: { id: string; input: unknown; message: string }[] = [];
  await page.route("https://challenges.cloudflare.com/**", async (route) => {
    if (options.scriptFails) return route.abort("failed");
    await route.fulfill({
      contentType: "application/javascript",
      body: `(() => {
        const script = document.currentScript;
        window.__removed = 0;
        window.turnstile = {
          ready(callback) {
            if (script.async || script.defer)
              throw new Error("Remove async/defer before using turnstile.ready().");
            callback();
          },
          render(container, options) { window.__widget = options; return "fixture-widget"; },
          remove() { window.__removed++; }
        };
      })();`,
    });
  });
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    let status = 200;
    let body: unknown;
    let headers: Record<string, string> = {};
    if (url.pathname === "/api/health") body = { inferenceEnabled: true };
    else if (url.pathname === "/api/fixtures")
      body = (
        url.searchParams.get("mode") === "agent"
          ? demoScenarios
          : fixtures.filter((fixture) => fixture.split === "reference")
      ).map(({ id, title, input }) => ({ id, title, input }));
    else if (url.pathname === "/api/session" && request.method() === "POST") {
      exists = true;
      version++;
      cData = crypto.randomUUID();
      status = 201;
      body = { created: true };
    } else if (
      url.pathname === "/api/session" &&
      request.method() === "DELETE"
    ) {
      exists = false;
      verifiedUntil = 0;
      saved = [];
      version++;
      body = { deleted: true };
    } else if (url.pathname === "/api/session") {
      status = exists ? 200 : 401;
      body = exists
        ? { turns: [], agentTurns: saved }
        : { error: "Create a session first." };
    } else if (url.pathname === "/api/session/challenge")
      body = {
        siteKey: "fixture-sitekey",
        action: "triage-session",
        cData,
        verifiedUntil,
      };
    else if (url.pathname === "/api/session/verify") {
      expect(Object.keys(request.postDataJSON())).toEqual(["token"]);
      status = options.verificationStatus ?? 200;
      verifiedUntil = status === 200 ? Date.now() + 3600000 : 0;
      body =
        status === 200
          ? { verifiedUntil }
          : { error: "Challenge verification failed. Refresh the widget." };
    } else if (url.pathname === "/api/chat") {
      const submission = request.postDataJSON();
      submitted.push(submission);
      const requestedVersion = version;
      if (options.waitForChat) await options.waitForChat();
      status = options.chatStatus ?? (requestedVersion !== version ? 403 : 200);
      if (status !== 200) {
        headers = { "retry-after": "15" };
        body = {
          error:
            status === 429
              ? "The demo allowance is exhausted."
              : "The session was reset.",
        };
      } else {
        const sample =
          recorded.find(
            (turn) => turn.input.error === submission.input.error,
          ) ?? recorded[0];
        const turn = agentTurnSchema.parse({
          ...sample,
          id: submission.id,
          input: submission.input,
          message: submission.message,
          createdAt: new Date().toISOString(),
        });
        saved.push(turn);
        body = turn;
      }
    } else throw new Error(`Unexpected mocked endpoint: ${url.pathname}`);
    await route.fulfill({ status, headers, json: body });
  });
  return submitted;
}

async function selectAgent(page: Page, title = "Case-sensitive KV alias") {
  await page.goto("/workbench/");
  await expect(page.locator("#mode")).toBeEnabled();
  await page.locator("#mode").selectOption("agent");
  await page.getByRole("button", { name: title, exact: true }).click();
  await expect.poll(() => page.evaluate("Boolean(window.__widget)")).toBe(true);
}

async function verify(page: Page, buttonName = "Run agent") {
  await page.evaluate("window.__widget.callback('fixture-token')");
  await expect(
    page.getByRole("button", { name: buttonName, exact: true }),
  ).toBeEnabled();
}

test("real local preview persists evidence, exports an admin summary, and deletes session data without AI", async ({
  page,
  context,
}) => {
  const aiRequests: string[] = [];
  page.on("request", (request) => {
    if (
      request.url().includes("challenges.cloudflare.com") ||
      request.url().endsWith("/api/chat")
    )
      aiRequests.push(request.url());
  });
  await page.goto("/workbench/");
  await expect(page.locator("#mode")).toBeEnabled();
  await expect(page.locator('#mode option[value="agent"]')).toBeDisabled();
  await page
    .getByRole("button", { name: "Staging binding not inherited", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Inspect evidence", exact: true })
    .click();
  await expect(page.locator("#history article")).toHaveCount(1);
  await expect(page.locator("#history .badge")).toContainText(
    "developer_action",
  );
  await page.reload();
  await expect(page.locator("#history article")).toHaveCount(1);
  await expect(page.getByPlaceholder("CACHE")).toHaveValue("CACHE");
  await page
    .getByRole("button", {
      name: "Account administrator required",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Inspect evidence", exact: true })
    .click();
  await expect(page.locator("#history article")).toHaveCount(2);
  await expect(page.locator("#history article").last()).toContainText(
    "account_admin",
  );
  const downloading = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download escalation summary" })
    .click();
  const download = await downloading;
  const path = await download.path();
  if (!path) throw new Error("No downloaded summary.");
  expect(await readFile(path, "utf8")).toMatch(/account administrator/i);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy escalation summary" }).click();
  await expect(page.locator("#status")).toContainText("copied");
  expect(await page.evaluate("navigator.clipboard.readText()")).toMatch(
    /account administrator/i,
  );
  await page
    .getByRole("button", { name: "Delete session", exact: true })
    .click();
  await expect(page.locator("#status")).toContainText("Session deleted");
  await expect(page.locator("#history article")).toHaveCount(0);
  await expect(page.locator("#configuration")).toHaveValue("");
  expect(aiRequests).toEqual([]);
});

test("agent UI verifies, preserves follow-ups and provenance, and restores memory after reload", async ({
  page,
}) => {
  const submitted = await mockAgent(page);
  await selectAgent(page);
  await expect(
    page.getByRole("button", { name: "Run agent", exact: true }),
  ).toBeDisabled();
  expect(submitted).toHaveLength(0);
  expect(await page.evaluate("window.__widget['response-field']")).toBe(false);
  await verify(page);
  await expect.poll(() => page.evaluate("window.__removed")).toBe(1);
  await page.getByRole("button", { name: "Run agent", exact: true }).click();
  await expect(page.locator("#history article")).toHaveCount(1);
  await expect(page.locator("#history")).toContainText(
    "Gemma proposed missing_binding",
  );
  await expect(page.locator("#history")).toContainText("parsed_configuration");
  await expect(page.locator("#history")).toContainText("needs_evidence");
  await page
    .locator("#message")
    .fill("I checked aliases. <img src=x onerror=window.__injected=true>");
  await page.locator("#configuration").fill('{"name":"updated-demo"}');
  await page.getByRole("button", { name: "Run agent", exact: true }).click();
  await expect(page.locator("#history article")).toHaveCount(2);
  expect(submitted[1]).toMatchObject({
    message: "I checked aliases. <img src=x onerror=window.__injected=true>",
    input: { configuration: '{"name":"updated-demo"}' },
  });
  expect(submitted[1]?.input).not.toHaveProperty("message");
  expect(submitted[1]?.input).not.toHaveProperty("cf-turnstile-response");
  await expect(page.locator("#history img")).toHaveCount(0);
  expect(await page.evaluate("Boolean(window.__injected)")).toBe(false);
  await page.reload();
  await expect(page.locator("#history article")).toHaveCount(2);
  await expect(page.locator("#mode")).toHaveValue("agent");
  await expect(page.locator("#message")).toHaveValue(
    "I checked aliases. <img src=x onerror=window.__injected=true>",
  );
  await expect(
    page.getByRole("button", { name: "Run agent", exact: true }),
  ).toBeEnabled();
});

test("verification and budget failures stay visible without mock diagnostic fallbacks", async ({
  page,
}) => {
  const options: MockOptions = { verificationStatus: 403, chatStatus: 429 };
  const submitted = await mockAgent(page, options);
  await selectAgent(page);
  await page.evaluate("window.__widget.callback('invalid-fixture-token')");
  await expect(page.locator("#status")).toContainText("verification failed");
  await expect(
    page.getByRole("button", { name: "Run agent", exact: true }),
  ).toBeDisabled();
  expect(submitted).toHaveLength(0);
  options.verificationStatus = 200;
  await page
    .getByRole("button", { name: "Verify session", exact: true })
    .click();
  await expect(page.locator("#verification-status")).toContainText(
    "Complete the Turnstile challenge",
  );
  await verify(page);
  await page.getByRole("button", { name: "Run agent", exact: true }).click();
  await expect(page.locator("#status")).toContainText("allowance is exhausted");
  await expect(page.locator("#status")).toContainText("Retry in 15 seconds");
  await expect(page.locator("#history article")).toHaveCount(0);
  expect(submitted).toHaveLength(1);
});

test("unavailable widget fails closed", async ({ page }) => {
  const submitted = await mockAgent(page, { scriptFails: true });
  await page.goto("/workbench/");
  await expect(page.locator("#mode")).toBeEnabled();
  await page.locator("#mode").selectOption("agent");
  await expect(page.locator("#status")).toContainText(
    "Turnstile could not load",
  );
  await expect(
    page.getByRole("button", { name: "Run agent", exact: true }),
  ).toBeDisabled();
  expect(submitted).toHaveLength(0);
});

test("unsupported candidate remains an abstention and reset cancels late UI updates", async ({
  page,
}) => {
  let release!: () => void;
  let start!: () => void;
  const ready = new Promise<void>((resolve) => {
    start = resolve;
  });
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const options: MockOptions = {};
  await mockAgent(page, options);
  await selectAgent(page, "Unsupported module resolution");
  await verify(page);
  await page.getByRole("button", { name: "Run agent", exact: true }).click();
  await expect(page.locator("#history")).toContainText("Gemma abstained");
  await expect(page.locator("#history .badge")).toContainText("unsupported");
  options.waitForChat = async () => {
    start();
    await waiting;
  };
  await page.getByRole("button", { name: "Run agent", exact: true }).click();
  await ready;
  await expect(page.locator("#diagnostic")).toHaveAttribute(
    "aria-busy",
    "true",
  );
  await page
    .getByRole("button", { name: "Delete session", exact: true })
    .click();
  await expect(page.locator("#status")).toContainText("Session deleted");
  release();
  await expect(page.locator("#history article")).toHaveCount(0);
  await expect(page.locator("#configuration")).toHaveValue("");
  await expect(
    page.getByRole("button", { name: "Run agent", exact: true }),
  ).toBeDisabled();
  await expect(page.locator("#diagnostic")).toHaveAttribute(
    "aria-busy",
    "false",
  );
});

test("conversation preview requires context and shares saved evidence and reset with the workbench", async ({
  page,
}) => {
  const modelRequests: string[] = [];
  const diagnostics: string[] = [];
  page.on("request", (request) => {
    if (
      request.url().includes("challenges.cloudflare.com") ||
      request.url().endsWith("/api/chat")
    )
      modelRequests.push(request.url());
    if (request.url().endsWith("/api/diagnose"))
      diagnostics.push(request.url());
  });
  await page.goto("/");
  await expect(page.locator("#message")).toBeEnabled();
  await expect(page.locator("#mode")).toHaveValue("deterministic");
  await page.locator("#message").fill("My staging binding is missing.");
  await page
    .getByRole("button", { name: "Inspect evidence", exact: true })
    .click();
  await expect(page.locator("#status")).toContainText(
    "No diagnosis was requested",
  );
  await expect(page.locator("#deployment-context")).toHaveAttribute("open", "");
  expect(diagnostics).toHaveLength(0);
  await page
    .getByRole("button", { name: "Staging binding not inherited", exact: true })
    .click();
  const error = await page.locator("#error").inputValue();
  await page.locator("#error").fill("");
  await page.locator("#message").fill(error);
  await page
    .getByRole("button", { name: "Inspect evidence", exact: true })
    .click();
  await expect(page.locator("#history article")).toHaveCount(1);
  await expect(page.locator(".user-message")).toContainText(error);
  await expect(page.locator("#history .badge")).toContainText("no AI");
  await expect(page.locator("#message")).toHaveValue("");
  await expect(page.locator("#deployment-context")).not.toHaveAttribute(
    "open",
    "",
  );
  await page.getByRole("link", { name: /Evidence workbench/ }).click();
  await expect(page).toHaveURL(/\/workbench\/$/);
  await expect(
    page.getByRole("heading", { name: "Evidence workbench", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#history article")).toHaveCount(1);
  await expect(page.getByPlaceholder("CACHE")).toHaveValue("CACHE");
  await page.getByRole("link", { name: "Conversation", exact: true }).click();
  await expect(page.locator("#history article")).toHaveCount(1);
  await page.route("**/api/health", (route) =>
    route.fulfill({ json: { inferenceEnabled: true } }),
  );
  await page.reload();
  await expect(page.locator("#message")).toBeEnabled();
  await expect(page.locator("#mode")).toHaveValue("deterministic");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#deployment-context > summary").click();
  expect(
    await page.evaluate<boolean>(
      "document.documentElement.scrollWidth <= window.innerWidth",
    ),
  ).toBe(true);
  await page.getByRole("button", { name: /New conversation/ }).click();
  await expect(page.locator("#history article")).toHaveCount(0);
  await expect(page.locator("#welcome")).toBeVisible();
  await expect(page.locator("#configuration")).toHaveValue("");
  await page.getByRole("link", { name: /Evidence workbench/ }).click();
  await expect(page.locator("#history article")).toHaveCount(0);
  expect(modelRequests).toEqual([]);
});

test("conversation agent preserves first-message retries, unverified follow-ups and restored turns", async ({
  page,
}) => {
  const submitted = await mockAgent(page);
  let interrupted: (typeof submitted)[number] | undefined;
  await page.route("**/api/chat", async (route) => {
    if (!interrupted) {
      interrupted = route.request().postDataJSON();
      return route.abort("failed");
    }
    await route.fallback();
  });
  await page.goto("/");
  await expect(page.locator("#mode")).toBeEnabled();
  await expect(page.locator("#mode")).toHaveValue("agent");
  await page
    .getByRole("button", { name: "Case-sensitive KV alias", exact: true })
    .click();
  const error = await page.locator("#error").inputValue();
  await page.locator("#deployment-context > summary").click();
  await page.locator("#error").fill("");
  await page.locator("#message").fill(error);
  await expect.poll(() => page.evaluate("Boolean(window.__widget)")).toBe(true);
  await expect(
    page.getByRole("button", { name: "Send message", exact: true }),
  ).toBeDisabled();
  expect(submitted).toHaveLength(0);
  await verify(page, "Send message");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.locator("#status")).toContainText("Failed to fetch");
  await expect(page.locator("#message")).toHaveValue(error);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.locator("#history article")).toHaveCount(1);
  expect(submitted[0]).toMatchObject({
    id: interrupted?.id,
    input: { error },
    message: "",
  });
  await expect(page.locator(".user-message")).toContainText(error);
  await expect(page.locator("#message")).toHaveValue("");
  await page.locator(".response-details > summary").click();
  await expect(page.getByText(/Gemma proposed missing_binding/)).toBeVisible();
  await expect(page.locator("#history")).toContainText("parsed_configuration");
  await page
    .locator("#message")
    .fill("I checked aliases. <img src=x onerror=window.__injected=true>");
  await page.locator("#deployment-context > summary").click();
  await page.locator("#configuration").fill('{"name":"updated-demo"}');
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(page.locator("#history article")).toHaveCount(2);
  expect(submitted[1]).toMatchObject({
    input: { error, configuration: '{"name":"updated-demo"}' },
    message: "I checked aliases. <img src=x onerror=window.__injected=true>",
  });
  await expect(page.locator(".user-message").last()).toContainText(
    "Unverified follow-up",
  );
  await expect(page.locator("#history img")).toHaveCount(0);
  expect(await page.evaluate("Boolean(window.__injected)")).toBe(false);
  await page.reload();
  await expect(page.locator("#history article")).toHaveCount(2);
  await expect(page.locator("#message")).toHaveValue("");
  await expect(
    page.getByRole("button", { name: "Send message", exact: true }),
  ).toBeEnabled();
  expect(submitted).toHaveLength(2);
});
