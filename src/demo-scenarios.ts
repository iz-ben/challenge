import { comparisonHeldOut } from "./comparison-corpus";
import { InputError } from "./errors";
import { fixtures } from "./fixtures";

const namedScenarios = [
  ["cmp-01", "Case-sensitive KV alias"],
  ["cmp-07", "Environment spelling mismatch"],
  ["cmp-15", "Removed account membership"],
  ["cmp-16", "First Worker creation with Editor"],
  ["cmp-23", "Unsupported module resolution"],
  ["environment-reference", "Staging binding not inherited"],
] as const;

export const demoScenarios = namedScenarios.map(([id, title]) => {
  const fixture =
    comparisonHeldOut.find((entry) => entry.id === id) ??
    fixtures.find((entry) => entry.id === id);
  if (!fixture) throw new InputError("Missing named demo scenario.");
  return { ...fixture, title };
});
