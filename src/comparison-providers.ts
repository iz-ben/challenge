import { z } from "zod";
import {
  type ComparisonLabel,
  clefModel,
  comparisonBatchSize,
  comparisonCriteria,
  comparisonInstructions,
  comparisonLabelSchema,
  llamaPredictionSchema,
} from "./comparison-protocol";
import {
  conversationModel,
  maximumContextBytes,
  maximumOutputTokens,
} from "./conversation";
import { validateEmbeddingInputs } from "./embeddings";
import { InputError } from "./errors";
import { decodeWorkersAiJson } from "./workers-ai-json";
import type { WorkersAiRestClient } from "./workers-ai-rest";

export interface ComparisonPrediction {
  label: ComparisonLabel;
  probabilities?: Record<ComparisonLabel, number>;
}
export interface PredictionBatch {
  predictions: ComparisonPrediction[];
  promptTokens: number | null;
  completionTokens: number | null;
  responseEncoding?: "json_string" | "json_object";
}
export interface DirectClassifier {
  predict(inputs: string[]): Promise<PredictionBatch>;
}
function checkRequest(inputs: string[], payload: unknown) {
  validateEmbeddingInputs(inputs);
  if (
    inputs.length > comparisonBatchSize ||
    new TextEncoder().encode(JSON.stringify(payload)).byteLength >
      maximumContextBytes
  )
    throw new InputError(
      "Comparison request exceeds its fixed batch/context budget; nothing was truncated.",
    );
}
const probability = z.number().finite().min(0).max(1);
const clefResponseSchema = z
  .object({
    model: z.enum(["clef-flash", clefModel]),
    answers: z.record(
      z.string(),
      z
        .object({
          type: z.literal("choice"),
          choice: comparisonLabelSchema,
          probabilities: z
            .object({
              missing_binding: probability,
              environment_config_mismatch: probability,
              deployment_permission_error: probability,
              unsupported: probability,
            })
            .strict(),
          confidence: probability,
        })
        .loose(),
    ),
    usage: z
      .object({
        input_tokens: z.number().int().nonnegative().optional(),
        output_tokens: z.number().int().nonnegative().optional(),
      })
      .loose()
      .optional(),
  })
  .loose();

export function clefClassifier(client: WorkersAiRestClient): DirectClassifier {
  return {
    async predict(inputs) {
      const state = Object.fromEntries(
        inputs.map((input, index) => [`case_${index}`, input]),
      );
      const questions = Object.fromEntries(
        inputs.map((_input, index) => [
          `case_${index}`,
          {
            type: "choice",
            instructions: `${comparisonInstructions}\nClassify only evidence state.case_${index}.`,
            criteria: comparisonCriteria,
          },
        ]),
      );
      const payload = { model: "clef-flash", state, questions };
      checkRequest(inputs, payload);
      const parsed = clefResponseSchema.safeParse(
        await client.run(clefModel, payload),
      );
      if (!parsed.success)
        throw new InputError(
          "Clef returned malformed choices, probabilities, model, or usage.",
        );
      const answers = parsed.data.answers;
      if (
        Object.keys(answers).length !== inputs.length ||
        inputs.some((_input, index) => !answers[`case_${index}`])
      )
        throw new InputError(
          "Clef answer IDs do not match the requested cases.",
        );
      const predictions = inputs.map((_input, index) => {
        const answer = answers[`case_${index}`];
        if (!answer) throw new InputError("Clef omitted a requested answer.");
        const values = Object.values(answer.probabilities);
        const highest = Math.max(...values);
        if (
          Math.abs(values.reduce((sum, value) => sum + value, 0) - 1) > 0.001 ||
          answer.probabilities[answer.choice] + 1e-7 < highest
        )
          throw new InputError(
            "Clef probabilities are inconsistent with its choice.",
          );
        return {
          label:
            values.filter((value) => value === highest).length > 1
              ? ("unsupported" as const)
              : answer.choice,
          probabilities: answer.probabilities,
        };
      });
      return {
        predictions,
        promptTokens: parsed.data.usage?.input_tokens ?? null,
        completionTokens: parsed.data.usage?.output_tokens ?? null,
      };
    },
  };
}

export function llamaClassifier(client: WorkersAiRestClient): DirectClassifier {
  return {
    async predict(inputs) {
      const payload = {
        messages: [
          {
            role: "system",
            content: `${comparisonInstructions}\nCriteria: ${JSON.stringify(comparisonCriteria)}\nReturn only indexed labels matching the JSON schema.`,
          },
          {
            role: "user",
            content: JSON.stringify(
              inputs.map((evidence, index) => ({ index, evidence })),
            ),
          },
        ],
        stream: false,
        temperature: 0,
        max_tokens: maximumOutputTokens,
        response_format: {
          type: "json_schema",
          json_schema: z.toJSONSchema(llamaPredictionSchema),
        },
      };
      checkRequest(inputs, payload);
      const response = decodeWorkersAiJson(
        await client.run(conversationModel, payload),
      );
      const result = llamaPredictionSchema.safeParse(response.value);
      if (
        !result.success ||
        result.data.predictions.length !== inputs.length ||
        new Set(result.data.predictions.map((entry) => entry.index)).size !==
          inputs.length ||
        result.data.predictions.some((entry) => entry.index >= inputs.length)
      )
        throw new InputError(
          "Llama classification labels or indexes do not match the requested cases.",
        );
      return {
        predictions: [...result.data.predictions]
          .sort((left, right) => left.index - right.index)
          .map((entry) => ({ label: entry.label })),
        promptTokens: response.promptTokens,
        completionTokens: response.completionTokens,
        responseEncoding: response.responseEncoding,
      };
    },
  };
}
