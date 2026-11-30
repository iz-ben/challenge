import { modelTimeoutMs } from "./conversation";
import { InputError } from "./errors";

export async function boundedInference<T>(
  execute: (signal: AbortSignal) => Promise<T>,
  signal: AbortSignal,
  label: string,
): Promise<T> {
  const cancelled = () =>
    new InputError("Agent turn was cancelled by session reset or expiry.");
  if (signal.aborted) throw cancelled();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      execute(AbortSignal.any([signal, controller.signal])),
      new Promise<never>((_, reject) => {
        onAbort = () => reject(cancelled());
        signal.addEventListener("abort", onAbort, { once: true });
        if (signal.aborted) onAbort();
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(
            new InputError(`${label} timed out; no completed turn was saved.`),
          );
        }, modelTimeoutMs);
      }),
    ]);
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError(`${label} failed; no completed turn was saved.`);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}
