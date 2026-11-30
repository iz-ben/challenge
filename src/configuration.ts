import {
  type ParseError,
  parse,
  printParseErrorCode,
  visit,
} from "jsonc-parser";
import { parse as parseToml, TomlError } from "smol-toml";
import { z } from "zod";
import { InputError } from "./errors";
import type { DiagnosticInput } from "./schema";

const recordSchema = z.record(z.string(), z.unknown());
const bindingSchema = z.object({ binding: z.string().min(1) }).loose();
const namedBindingSchema = z.object({ name: z.string().min(1) }).loose();
const settingsSchema = z
  .object({
    name: z.string().optional(),
    kv_namespaces: z.array(bindingSchema).optional(),
    r2_buckets: z.array(bindingSchema).optional(),
    d1_databases: z.array(bindingSchema).optional(),
    services: z.array(bindingSchema).optional(),
    queues: z
      .object({ producers: z.array(bindingSchema).optional() })
      .loose()
      .optional(),
    durable_objects: z
      .object({ bindings: z.array(namedBindingSchema) })
      .loose()
      .optional(),
    ai: bindingSchema.optional(),
    assets: z.object({ binding: z.string().optional() }).loose().optional(),
    vars: recordSchema.optional(),
  })
  .loose();

const configurationSchema = settingsSchema.extend({
  env: z.record(z.string(), settingsSchema).optional(),
});

export interface ConfigurationInspection {
  environment: string | null;
  environmentExists: boolean;
  bindings: string[];
  topLevelBindings: string[];
  unknownBindingGroups: string[];
}

function bindings(settings: z.infer<typeof settingsSchema>): string[] {
  const result = [
    ...(settings.kv_namespaces ?? []).map((value) => value.binding),
    ...(settings.r2_buckets ?? []).map((value) => value.binding),
    ...(settings.d1_databases ?? []).map((value) => value.binding),
    ...(settings.services ?? []).map((value) => value.binding),
    ...(settings.queues?.producers ?? []).map((value) => value.binding),
    ...(settings.durable_objects?.bindings ?? []).map((value) => value.name),
    ...Object.keys(settings.vars ?? {}),
  ];
  if (settings.ai) result.push(settings.ai.binding);
  if (settings.assets?.binding) result.push(settings.assets.binding);
  return [...new Set(result)].sort();
}

export function selectedEnvironment(command: string): string | null {
  const matches = [
    ...command.matchAll(
      /(?:^|\s)(?:--env(?:=|\s+)|-e\s+)(?:"([^"]+)"|'([^']+)'|([^\s]+))/g,
    ),
  ];
  if (matches.length > 1) {
    throw new InputError(
      "Supply a single deployment command with only one environment selection.",
    );
  }
  const match = matches[0];
  if (!match) {
    if (/(?:^|\s)(?:--env|-e)(?:\s|=|$)/.test(command)) {
      throw new InputError(
        "The deployment command has an environment flag without a usable value.",
      );
    }
    return null;
  }
  const value = match[1] ?? match[2] ?? match[3];
  if (!value || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new InputError(
      "Supply the literal environment name; shell expansion is not evaluated.",
    );
  }
  return value;
}

export function inspectConfiguration(
  input: DiagnosticInput,
): ConfigurationInspection {
  let raw: unknown;
  if (input.format === "jsonc") {
    const objectKeys: Set<string>[] = [];
    visit(input.configuration, {
      onObjectBegin: () => {
        objectKeys.push(new Set());
      },
      onObjectProperty: (key) => {
        const keys = objectKeys[objectKeys.length - 1];
        if (keys?.has(key))
          throw new InputError(
            "JSON/JSONC contains duplicate keys; supply an unambiguous configuration.",
          );
        keys?.add(key);
      },
      onObjectEnd: () => {
        objectKeys.pop();
      },
    });
    const errors: ParseError[] = [];
    raw = parse(input.configuration, errors, { allowTrailingComma: true });
    if (errors.length) {
      throw new InputError(
        `Invalid JSON/JSONC: ${printParseErrorCode(errors[0]?.error ?? 1)}. Check syntax and redacted placeholders.`,
      );
    }
  } else {
    try {
      raw = parseToml(input.configuration);
    } catch (error) {
      if (error instanceof TomlError) {
        throw new InputError(
          "Invalid TOML. Check syntax, duplicate keys, and quoted redacted placeholders.",
        );
      }
      throw error;
    }
  }
  const result = configurationSchema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new InputError(
      `Invalid Wrangler configuration at ${issue?.path.join(".") || "root"}: ${issue?.message ?? "expected an object"}.`,
    );
  }
  const environment = selectedEnvironment(input.command);
  const selected = environment ? result.data.env?.[environment] : result.data;
  const effective = selected
    ? { ...selected, assets: selected.assets ?? result.data.assets }
    : undefined;
  const unsupportedGroups = [
    "hyperdrive",
    "vectorize",
    "browser",
    "images",
    "dispatch_namespaces",
    "workflows",
    "unsafe",
    "wasm_modules",
    "text_blobs",
    "data_blobs",
    "send_email",
    "secrets_store_secrets",
  ];
  const unknownBindingGroups = unsupportedGroups.filter(
    (key) => key in result.data || (effective && key in effective),
  );
  return {
    environment,
    environmentExists: effective !== undefined,
    bindings: effective ? bindings(effective) : [],
    topLevelBindings: bindings(result.data),
    unknownBindingGroups,
  };
}
