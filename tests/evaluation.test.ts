import { describe, expect, it } from "vitest";
import { diagnose } from "../src/diagnostics";
import { fixtures } from "../src/fixtures";

describe("preliminary deterministic baseline (not real-model evaluation)", () => {
  for (const fixture of fixtures.filter(
    (value) => value.split === "evaluation",
  )) {
    it(fixture.title, () => {
      const report = diagnose(fixture.input);
      expect(report.issueClass).toBe(fixture.expectedClass);
      expect(report.disposition).toBe(fixture.expectedDisposition);
    });
  }
});
