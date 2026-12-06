import { describe, expect, it, vi } from "vitest";
import { planEnvCheck, probeIcs, probeXai, type EnvInput } from "@/lib/env/check";

const secretKey = "xai-test-key-should-not-leak";
const secretUrl = "https://calendar.example.test/secret-feed.ics";

describe("planEnvCheck", () => {
  it("warns and skips probes when the key and calendar URL are absent", () => {
    const plan = planEnvCheck(baseEnv());
    expect(plan.probeXai).toBe(false);
    expect(plan.probeIcs).toBe(false);
    expect(plan.warnings.join("\n")).toContain("Zero Data Retention");
    expect(plan.warnings.join("\n")).not.toContain(secretKey);
  });

  it("does not print a proxy URL or a mistaken reasoning value", () => {
    const plan = planEnvCheck(
      baseEnv({
        xaiApiKey: secretKey,
        icsUrl: secretUrl,
        httpsProxy: "http://user:password@proxy.internal:8443",
        reasoningEffort: secretKey,
      }),
    );
    const text = plan.warnings.join("\n");
    expect(text).not.toContain(secretKey);
    expect(text).not.toContain(secretUrl);
    expect(text).not.toContain("password");
    expect(plan.reasoningEffort).toBeUndefined();
    expect(plan.probeXai).toBe(true);
    expect(plan.probeIcs).toBe(true);
  });
});

describe("probes", () => {
  it("retries without reasoning_effort and redacts the key from an error body", async () => {
    const env = baseEnv({ xaiApiKey: secretKey, reasoningEffort: "low" });
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response(`unknown reasoning_effort for ${secretKey}`, { status: 400 }))
      .mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }));
    const result = await probeXai(env, fetchImpl);
    expect(result.ok).toBe(true);
    expect(result.detail).toContain("reasoning_effort");
    expect(result.detail).not.toContain(secretKey);
    const secondBody = JSON.parse(String(fetchImpl.mock.calls[1][1]?.body));
    expect(secondBody.reasoning_effort).toBeUndefined();
    expect(secondBody.response_format.type).toBe("json_schema");
  });

  it("redacts the calendar URL when the fetch fails", async () => {
    const env = baseEnv({ icsUrl: secretUrl, xaiApiKey: secretKey });
    const fetchImpl = vi.fn(async () => {
      throw new Error(`ENOTFOUND ${secretUrl}`);
    });
    const result = await probeIcs(env, fetchImpl);
    expect(result.ok).toBe(false);
    expect(result.detail).toContain("[REDACTED]");
    expect(result.detail).not.toContain(secretUrl);
    expect(result.detail).not.toContain(secretKey);
  });
});

function baseEnv(overrides: Partial<EnvInput> = {}): EnvInput {
  return {
    xaiBaseUrl: "https://api.x.ai/v1",
    xaiModel: "grok-4.7",
    ...overrides,
  };
}
