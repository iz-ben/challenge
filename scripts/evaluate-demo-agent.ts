import { resolve } from "node:path";
import { agentPromptVersion, runAgentTurn } from "../src/agent";
import {
  indexedCandidateProvider,
  loadDemoIndex,
} from "../src/agent-candidate";
import type { AgentTurn } from "../src/agent-schema";
import { comparisonHeldOut } from "../src/comparison-corpus";
import { restConversationProvider } from "../src/conversation";
import { restEmbeddingProvider } from "../src/embeddings";
import { InputError } from "../src/errors";
import { fixtures } from "../src/fixtures";
import type { Disposition, IssueClass } from "../src/schema";
import { workersAiRestClient } from "../src/workers-ai-rest";
import { saveArtifact } from "./artifacts";

try {
  const args = process.argv.slice(2);
  const ids = [
    "cmp-01",
    "cmp-07",
    "cmp-15",
    "cmp-16",
    "cmp-23",
    "environment-reference",
  ];
  const selected =
    args.length === 1 && args[0]?.startsWith("--scenario=")
      ? args[0].slice("--scenario=".length)
      : undefined;
  if (args.length && (!selected || !ids.includes(selected)))
    throw new InputError(
      "Use npm run demo:evaluate [-- --scenario=<registered-fixture-id>]. Credentials belong in environment variables.",
    );
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? "";
  const token = process.env.CLOUDFLARE_AI_TOKEN ?? "";
  const conversation = restConversationProvider(
    workersAiRestClient(accountId, token),
  );
  const classifier = indexedCandidateProvider(
    restEmbeddingProvider(accountId, token),
  );
  const index = await loadDemoIndex();
  const startedAt = new Date().toISOString();
  const results: (
    | {
        id: string;
        status: "completed";
        expectedClass: IssueClass | "unsupported";
        expectedDisposition: Disposition;
        passed: boolean;
        turn: AgentTurn;
      }
    | { id: string; status: "failed"; passed: false; error: string }
  )[] = [];
  for (const id of selected ? [selected] : ids) {
    const fixture =
      comparisonHeldOut.find((entry) => entry.id === id) ??
      fixtures.find((entry) => entry.id === id);
    if (!fixture) throw new InputError("Missing named demo scenario.");
    try {
      const turn = await runAgentTurn(
        conversation,
        { id: crypto.randomUUID(), input: fixture.input, message: "" },
        { turns: [], expiresAt: Date.now() + 60000 },
        new AbortController().signal,
        classifier,
      );
      const candidateCorrect =
        turn.candidate.status === "classified" &&
        (turn.candidate.issueClass ?? "unsupported") === fixture.expectedClass;
      results.push({
        id,
        status: "completed",
        expectedClass: fixture.expectedClass,
        expectedDisposition: fixture.expectedDisposition,
        passed:
          candidateCorrect &&
          turn.report.issueClass === fixture.expectedClass &&
          turn.report.disposition === fixture.expectedDisposition,
        turn,
      });
    } catch (error) {
      results.push({
        id,
        status: "failed",
        passed: false,
        error:
          error instanceof InputError
            ? error.message
            : "Demo scenario failed; no completed result is being reported.",
      });
    }
  }
  const report = {
    startedAt,
    completedAt: new Date().toISOString(),
    promptVersion: agentPromptVersion,
    index: {
      corpusHash: index.corpusHash,
      generatedAt: index.generatedAt,
      policy: index.policy,
    },
    results,
    demoGatePassed: results.every((result) => result.passed),
    limitation:
      "Known synthetic walkthroughs, not fresh held-out evaluation, customer readiness, deployed AI-binding validation, or browser evidence. Session persistence is separately tested in the Workers runtime.",
  };
  const path = resolve(
    `artifacts/gemma-agent-demo${selected ? `-${selected}` : ""}.json`,
  );
  await saveArtifact(path, report);
  console.log(
    JSON.stringify(
      {
        event: "gemma_agent_demo_completed",
        path,
        demoGatePassed: report.demoGatePassed,
        results: results.map((result) => ({
          id: result.id,
          status: result.status,
          passed: result.passed,
          ...(result.status === "completed"
            ? {
                candidate: result.turn.candidate,
                issueClass: result.turn.report.issueClass,
                disposition: result.turn.report.disposition,
                modelRequests: result.turn.modelRequests,
                usage: result.turn.usage,
              }
            : { error: result.error }),
        })),
      },
      null,
      2,
    ),
  );
  if (!report.demoGatePassed) process.exitCode = 1;
} catch (error) {
  console.error(
    error instanceof InputError
      ? error.message
      : "Gemma agent demo evaluation failed; no successful run is being reported.",
  );
  process.exitCode = 1;
}
