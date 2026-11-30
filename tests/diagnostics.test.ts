import { describe, expect, it } from "vitest";
import {
  inspectConfiguration,
  selectedEnvironment,
} from "../src/configuration";
import { diagnose } from "../src/diagnostics";
import { fixtures } from "../src/fixtures";
import { inputSchema } from "../src/schema";

function evidence(overrides: Record<string, unknown> = {}) {
  return inputSchema.parse({
    error: "Binding CACHE is missing.",
    configuration: '{"name":"demo"}',
    format: "jsonc",
    command: "wrangler deploy",
    expectedBinding: "CACHE",
    ...overrides,
  });
}

describe("configuration evidence", () => {
  it("does not inherit bindings or vars into a named environment", () => {
    const inspection = inspectConfiguration(
      evidence({
        command: "wrangler deploy --env=production",
        configuration:
          '{"kv_namespaces":[{"binding":"CACHE"}],"vars":{"SETTING":"value"},"env":{"production":{"vars":{"OTHER":"value"}}}}',
      }),
    );
    expect(inspection.bindings).toEqual(["OTHER"]);
    expect(inspection.topLevelBindings).toEqual(["CACHE", "SETTING"]);
  });

  it("parses JSONC comments and trailing commas", () => {
    expect(
      inspectConfiguration(
        evidence({
          configuration: '{// fixture\n"ai":{"binding":"AI"},}',
        }),
      ).bindings,
    ).toEqual(["AI"]);
  });

  it("inherits static assets but not vars into a named environment", () => {
    const input = evidence({
      command: "wrangler deploy --env staging",
      expectedBinding: "ASSETS",
      configuration:
        '{"assets":{"binding":"ASSETS","directory":"./public"},"vars":{"SETTING":"value"},"env":{"staging":{}}}',
    });
    expect(inspectConfiguration(input).bindings).toEqual(["ASSETS"]);
    expect(diagnose(input).issueClass).toBe("missing_binding");
    expect(diagnose(input).disposition).toBe("needs_evidence");
  });

  it("respects an explicit assets override and does not invent missing environments", () => {
    const input = evidence({
      command: "wrangler deploy --env staging",
      configuration:
        '{"assets":{"binding":"ASSETS","directory":"./public"},"env":{"staging":{"assets":{"directory":"./staging-public"}}}}',
    });
    expect(inspectConfiguration(input).bindings).toEqual([]);
    const missing = inspectConfiguration({
      ...input,
      command: "wrangler deploy --env absent",
    });
    expect(missing.environmentExists).toBe(false);
    expect(missing.bindings).toEqual([]);
  });

  it("rejects malformed configurations and unsupported field shapes", () => {
    expect(() =>
      inspectConfiguration(evidence({ configuration: '{"vars":' })),
    ).toThrow("Invalid JSON");
    expect(() =>
      inspectConfiguration(evidence({ configuration: "[]" })),
    ).toThrow("Invalid Wrangler");
    expect(() =>
      inspectConfiguration(
        evidence({
          configuration:
            '{"env":{"production":{},"production":{"vars":{"CACHE":"value"}}}}',
        }),
      ),
    ).toThrow("duplicate keys");
    expect(() =>
      inspectConfiguration(
        evidence({ configuration: '{"kv_namespaces":[{"id":"redacted"}]}' }),
      ),
    ).toThrow("kv_namespaces");
    expect(() =>
      inspectConfiguration(
        evidence({
          format: "toml",
          configuration: 'name = "demo"\nname = "again"',
        }),
      ),
    ).toThrow("Invalid TOML");
  });

  it("rejects ambiguous environment flags and never expands shell variables", () => {
    expect(selectedEnvironment("wrangler deploy -e 'staging'")).toBe("staging");
    expect(() => selectedEnvironment("wrangler deploy --env")).toThrow(
      "without a usable value",
    );
    expect(() => selectedEnvironment("wrangler deploy --env $TARGET")).toThrow(
      "literal environment",
    );
    expect(() =>
      selectedEnvironment("wrangler deploy -e staging --env production"),
    ).toThrow("only one");
  });
});

describe("evidence-based routing", () => {
  it("asks for completeness instead of treating an absent declaration as a confirmed missing secret", () => {
    const report = diagnose(evidence());
    expect(report.disposition).toBe("needs_evidence");
    expect(report.questions.join(" ")).toContain("secret managed separately");
    expect(report.escalationSummary).toBeNull();
  });

  it("requires the command before recommending a binding environment fix", () => {
    const report = diagnose(evidence({ command: "" }));
    expect(report.disposition).toBe("needs_evidence");
    expect(report.questions.join(" ")).toContain("deployment command");
  });

  it("does not mistake a permission failure for a Cloudflare platform fault", () => {
    const report = diagnose(
      evidence({ error: "Unauthorized [code: 10000]", expectedBinding: "" }),
    );
    expect(report.issueClass).toBe("deployment_permission_error");
    expect(report.disposition).toBe("needs_evidence");
    expect(report.questions.join(" ")).toContain("OAuth");
    expect(report.escalationSummary).toBeNull();
  });

  it("produces an evidence-rich account-admin handoff for reported role limitations", () => {
    const fixture = fixtures.find(
      (value) => value.id === "permission-reference",
    );
    if (!fixture) throw new Error("Missing permission fixture.");
    const report = diagnose(fixture.input);
    expect(report.disposition).toBe("account_admin");
    expect(report.escalationSummary).toContain("Account administrator");
    expect(report.escalationSummary).toContain("user-reported");
    expect(report.escalationSummary).toContain("no Cloudflare platform fault");
  });

  it("abstains when uninspected binding types could explain the missing declaration", () => {
    const report = diagnose(
      evidence({
        configuration: '{"hyperdrive":[{"binding":"CACHE","id":"redacted"}]}',
      }),
    );
    expect(report.issueClass).toBe("unsupported");
    expect(report.questions.join(" ")).toContain("hyperdrive");
  });
});
