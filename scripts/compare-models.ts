import { resolve } from "node:path";
import { conversationModel } from "../src/conversation";
import { InputError } from "../src/errors";
import { runModelComparison } from "../src/model-comparison";
import { workersAiRestClient } from "../src/workers-ai-rest";
import { saveArtifact } from "./artifacts";

try {
  const args = process.argv.slice(2);
  const llamaOnly = args.length === 1 && args[0] === "--llama-only";
  if (args.length && !llamaOnly)
    throw new InputError(
      "Use npm run models:compare [-- --llama-only]. Credentials belong in environment variables, not arguments.",
    );
  const client = workersAiRestClient(
    process.env.CLOUDFLARE_ACCOUNT_ID ?? "",
    process.env.CLOUDFLARE_AI_TOKEN ?? "",
  );
  const suffix = llamaOnly ? "-llama" : "";
  const report = await runModelComparison(
    client,
    (manifest) =>
      saveArtifact(
        resolve(`artifacts/classifier-comparison-protocol-v1${suffix}.json`),
        manifest,
      ),
    llamaOnly ? [conversationModel] : undefined,
  );
  const path = resolve(`artifacts/classifier-comparison-v1${suffix}.json`);
  await saveArtifact(path, report);
  console.log(
    JSON.stringify(
      {
        event: "classifier_comparison_completed",
        path,
        protocolHash: report.protocolHash,
        datasetHash: report.datasetHash,
        models: report.models.map((model) => ({
          model: model.model,
          status: model.status,
          tuningSafetyPassed: model.tuning?.safetyGatePassed ?? null,
          supportedAccuracy: model.evaluation?.supportedAccuracy ?? null,
          acceptedPrecision: model.evaluation?.acceptedPrecision ?? null,
          unsafeAcceptances: model.evaluation?.unsafeAcceptances ?? null,
          abstentions: model.evaluation?.abstentions ?? null,
          comparisonGatePassed: model.comparisonGatePassed,
          usage: model.usage,
          latency: model.latency,
          error: model.error,
        })),
        passingModels: report.passingModels,
        automaticallyPromoted: false,
      },
      null,
      2,
    ),
  );
  if (
    !report.passingModels.length ||
    report.models.some((model) => model.status !== "completed")
  ) {
    console.error(
      "Comparison is blocked or incomplete; inspect every model and case. No model has been promoted.",
    );
    process.exitCode = 1;
  }
} catch (error) {
  console.error(
    error instanceof InputError
      ? error.message
      : "Model comparison failed; no successful comparison is being reported.",
  );
  process.exitCode = 1;
}
