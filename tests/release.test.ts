import { describe, expect, it, vi } from "vitest";
import {
  currentRelease,
  releaseInferenceEnabled,
  releaseTarget,
  smokeRelease,
} from "../scripts/release";

const revision = "a".repeat(40);
const url = "https://workers-triage.demo-account.workers.dev";
const health = {
  status: "ok",
  mode: "deterministic-foundation",
  inferenceEnabled: false,
  revision,
};

describe("production release guards", () => {
  it("requires an explicit, exact inference selection instead of accepting truthy strings", () => {
    expect(releaseInferenceEnabled("false")).toBe(false);
    expect(releaseInferenceEnabled("true")).toBe(true);
    for (const raw of [undefined, "", "TRUE", "1", " false "])
      expect(() => releaseInferenceEnabled(raw)).toThrow(
        "RELEASE_INFERENCE_ENABLED must be exactly true or false",
      );
  });

  it("rejects credentials, non-HTTPS/non-demo targets and invalid revisions before fetching", () => {
    for (const target of [
      "http://workers-triage.demo-account.workers.dev",
      "https://workers-triage.demo-account.workers.dev.evil.example",
      `${url}/other`,
      `${url}?token=secret`,
      `${url}#fragment`,
      "https://user:secret@workers-triage.demo-account.workers.dev",
      "https://workers-triage.demo-account.workers.dev:8443",
      "https://another-worker.demo-account.workers.dev",
    ])
      expect(() => releaseTarget(target, revision)).toThrow();
    expect(() => releaseTarget(url, "main")).toThrow();
  });

  it("compares the selected SHA to current main and fails closed on invalid metadata", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(
      Response.json({
        ref: "refs/heads/main",
        object: { type: "commit", sha: revision },
      }),
    );
    expect(
      await currentRelease("owner/repo", revision, "scripted-token", request),
    ).toBe(true);
    expect(request).toHaveBeenCalledWith(
      "https://api.github.com/repos/owner/repo/git/ref/heads/main",
      expect.objectContaining({ redirect: "error", cache: "no-store" }),
    );
    request.mockResolvedValueOnce(
      Response.json({
        ref: "refs/heads/main",
        object: { type: "commit", sha: "b".repeat(40) },
      }),
    );
    expect(
      await currentRelease("owner/repo", revision, "scripted-token", request),
    ).toBe(false);
    request.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(
      currentRelease("owner/repo", revision, "scripted-token", request),
    ).rejects.toThrow("HTTP 403");
    request.mockResolvedValueOnce(Response.json({ sha: revision }));
    await expect(
      currentRelease("owner/repo", revision, "scripted-token", request),
    ).rejects.toThrow("invalid main metadata");
  });

  it("waits for propagation but requests only credential-free health", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(
        Response.json({ ...health, revision: "b".repeat(40) }),
      )
      .mockResolvedValueOnce(Response.json(health));
    const pause = vi.fn(async () => {});
    await smokeRelease(url, revision, false, request, pause);
    expect(pause).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenCalledTimes(3);
    for (const [target, options] of request.mock.calls) {
      expect(String(target)).toBe(`${url}/api/health`);
      expect(options).toEqual({
        headers: { accept: "application/json" },
        redirect: "error",
        cache: "no-store",
        signal: expect.any(AbortSignal),
      });
    }
  });

  it("fails after bounded stale-revision retries and on transport failures", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockImplementation(async () =>
        Response.json({ ...health, revision: "b".repeat(40) }),
      );
    const pause = vi.fn(async () => {});
    await expect(
      smokeRelease(url, revision, false, request, pause),
    ).rejects.toThrow("after 8 attempts");
    expect(request).toHaveBeenCalledTimes(8);
    expect(pause).toHaveBeenCalledTimes(7);
    request.mockRejectedValueOnce(new TypeError("Scripted network failure"));
    await expect(
      smokeRelease(url, revision, false, request, pause),
    ).rejects.toThrow("Scripted network failure");
  });

  it("waits for requested inference mode changes even at the same source revision", async () => {
    const enabled = {
      ...health,
      mode: "agent-demo",
      inferenceEnabled: true,
    };
    for (const inferenceEnabled of [true, false]) {
      const request = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          Response.json(inferenceEnabled ? health : enabled),
        )
        .mockResolvedValueOnce(
          Response.json(inferenceEnabled ? enabled : health),
        );
      const pause = vi.fn(async () => {});
      await smokeRelease(url, revision, inferenceEnabled, request, pause);
      expect(request).toHaveBeenCalledTimes(2);
      expect(pause).toHaveBeenCalledTimes(1);
    }
  });

  it("never accepts a release with the opposite inference mode", async () => {
    for (const inferenceEnabled of [true, false]) {
      const request = vi.fn<typeof fetch>().mockImplementation(async () =>
        Response.json({
          ...health,
          mode: inferenceEnabled ? "deterministic-foundation" : "agent-demo",
          inferenceEnabled: !inferenceEnabled,
        }),
      );
      const pause = vi.fn(async () => {});
      await expect(
        smokeRelease(url, revision, inferenceEnabled, request, pause),
      ).rejects.toThrow(
        `inference is not confirmed ${inferenceEnabled ? "enabled" : "disabled"}`,
      );
      expect(request).toHaveBeenCalledTimes(8);
      expect(pause).toHaveBeenCalledTimes(7);
    }
  });

  it("rejects inconsistent health, malformed JSON, or oversized responses", async () => {
    const request = vi.fn<typeof fetch>();
    for (const response of [
      Response.json({ ...health, inferenceEnabled: true }),
      Response.json({ ...health, mode: "agent-demo" }),
      Response.json({ status: "ok", revision }),
    ]) {
      request.mockResolvedValueOnce(response);
      await expect(smokeRelease(url, revision, false, request)).rejects.toThrow(
        "Health metadata is invalid or inconsistent",
      );
    }
    request.mockResolvedValueOnce(new Response("<html>Error</html>"));
    await expect(smokeRelease(url, revision, false, request)).rejects.toThrow(
      "not valid JSON",
    );
    request.mockResolvedValueOnce(new Response("x".repeat(16385)));
    await expect(smokeRelease(url, revision, false, request)).rejects.toThrow(
      "exceeds 16 KiB",
    );
  });
});
