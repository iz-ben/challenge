import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { corpusCases } from "../src/corpus";
import {
  buildEmbeddingIndex,
  evaluateEmbeddingIndex,
} from "../src/embedding-index";
import { restEmbeddingProvider } from "../src/embeddings";
import { InputError } from "../src/errors";

const artifactDirectory = resolve("artifacts");
const indexPath = resolve(artifactDirectory, "embedding-index.json");

async function saveArtifact(path: string, value: unknown): Promise<void> {
  await mkdir(artifactDirectory, { recursive: true });
  const temporary = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, {
      flag: "wx",
    });
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

async function main() {
  const command = process.argv[2];
  if (
    !["generate", "evaluate"].includes(command ?? "") ||
    process.argv.length !== 3
  )
    throw new InputError(
      "Use npm run embeddings:generate or npm run embeddings:evaluate. Credentials belong in environment variables, not arguments.",
    );
  const provider = restEmbeddingProvider(
    process.env.CLOUDFLARE_ACCOUNT_ID ?? "",
    process.env.CLOUDFLARE_AI_TOKEN ?? "",
  );
  if (command === "generate") {
    const index = await buildEmbeddingIndex(provider, corpusCases);
    await saveArtifact(indexPath, index);
    console.log(
      JSON.stringify(
        {
          event: "embedding_index_generated",
          path: indexPath,
          model: index.model,
          corpusHash: index.corpusHash,
          references: index.referenceEmbeddings.length,
          calibration: index.calibration,
          usage: index.generationUsage,
        },
        null,
        2,
      ),
    );
    return;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(indexPath, "utf8"));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      throw new InputError(
        "No embedding index exists. Run embeddings:generate successfully first.",
      );
    if (error instanceof SyntaxError)
      throw new InputError(
        "The embedding index is not valid JSON. Regenerate it.",
      );
    throw error;
  }
  const report = await evaluateEmbeddingIndex(provider, raw, corpusCases);
  const reportPath = resolve(artifactDirectory, "embedding-evaluation.json");
  await saveArtifact(reportPath, report);
  console.log(
    JSON.stringify(
      { event: "embedding_evaluation_completed", path: reportPath, ...report },
      null,
      2,
    ),
  );
  if (!report.releaseGatePassed) {
    console.error(
      "Classification release gate failed; inspect every failed/abstained case. Do not retune against held-out results.",
    );
    process.exitCode = 1;
  }
}

try {
  await main();
} catch (error) {
  console.error(
    error instanceof InputError
      ? error.message
      : `Embedding operation failed (${error instanceof Error ? error.name : "unknown error"}). No successful result is being reported.`,
  );
  process.exitCode = 1;
}
