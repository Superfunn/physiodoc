export type ReasoningEffort = "low" | "medium";

export type XaiRequestOptions = {
  model: string;
  messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  reasoningEffort?: ReasoningEffort;
  jsonSchema?: {
    name: string;
    schema: Record<string, unknown>;
  };
};

export function buildChatBody(options: XaiRequestOptions, includeReasoning: boolean) {
  const body: Record<string, unknown> = {
    model: options.model,
    messages: options.messages,
  };
  if (includeReasoning && options.reasoningEffort) {
    body.reasoning_effort = options.reasoningEffort;
  }
  if (options.jsonSchema) {
    body.response_format = {
      type: "json_schema",
      json_schema: {
        name: options.jsonSchema.name,
        schema: options.jsonSchema.schema,
        strict: true,
      },
    };
  }
  return body;
}

export function shouldRetryWithoutReasoning(responseText: string): boolean {
  return /reasoning[_ ]effort/i.test(responseText);
}

const TRANSIENT_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

export type XaiChatCompletionConfig = {
  endpoint: string;
  apiKey: string;
  options: XaiRequestOptions;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  taskLabel?: string;
  signal?: AbortSignal;
};

export function createAbortError(message = "請求已取消"): Error {
  if (typeof DOMException !== "undefined") {
    return new DOMException(message, "AbortError");
  }
  const err = new Error(message);
  err.name = "AbortError";
  return err;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(createAbortError());
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const seconds = Number(headerValue.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.round(seconds * 1000), 8_000);
  }
  return null;
}

function isAbortOrTimeoutError(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return true;
  }
  if (error instanceof Error) {
    return /timeout|timed out|aborted|ECONNRESET|ETIMEDOUT|fetch failed/i.test(
      `${error.name} ${error.message}`,
    );
  }
  return false;
}

/**
 * Executes an xAI `/chat/completions` JSON request with:
 * - Per-attempt timeout (`AbortController`, default 75s) so no worker slot ever hangs forever
 * - Automatic fallback if the model rejects `reasoning_effort`
 * - Exponential backoff retry on transient `429` / `5xx` / timeout / network resets
 */
function assertHttpsOrLocalUrl(rawUrl: string, label: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`${label}網址格式不正確`);
  }
  const isLocal =
    parsed.hostname === "localhost" ||
    parsed.hostname === "127.0.0.1" ||
    parsed.hostname === "[::1]";
  if (parsed.protocol === "https:" || (parsed.protocol === "http:" && isLocal)) {
    return parsed.toString();
  }
  throw new Error(`${label}必須使用 https:// 安全加密連線`);
}

export async function completeXaiChatJson(config: XaiChatCompletionConfig): Promise<string> {
  const {
    endpoint,
    apiKey,
    options,
    fetchImpl = fetch,
    timeoutMs = 75_000,
    maxRetries = 2,
    baseBackoffMs = 600,
    taskLabel = "AI 生成",
    signal,
  } = config;
  const safeEndpoint = assertHttpsOrLocalUrl(endpoint, "AI 伺服器");

  let includeReasoning = Boolean(options.reasoningEffort);
  let transientAttempt = 0;

  while (true) {
    if (signal?.aborted) {
      throw createAbortError();
    }
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort(createAbortError());
    signal?.addEventListener("abort", onExternalAbort, { once: true });
    const timer = setTimeout(() => controller.abort(new Error(`${taskLabel}連線逾時`)), timeoutMs);

    let response: Response;
    try {
      response = await fetchImpl(safeEndpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(buildChatBody(options, includeReasoning)),
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onExternalAbort);
      if (signal?.aborted) {
        throw createAbortError();
      }
      if (isAbortOrTimeoutError(error) && transientAttempt < maxRetries) {
        const delay = baseBackoffMs * Math.pow(2, transientAttempt);
        transientAttempt += 1;
        await sleep(delay, signal);
        continue;
      }
      if (isAbortOrTimeoutError(error)) {
        throw new Error(`模型${taskLabel}逾時，請按重試`);
      }
      throw error;
    }

    let text = "";
    try {
      text = await response.text();
    } catch (error) {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onExternalAbort);
      if (signal?.aborted) {
        throw createAbortError();
      }
      if (isAbortOrTimeoutError(error) && transientAttempt < maxRetries) {
        const delay = baseBackoffMs * Math.pow(2, transientAttempt);
        transientAttempt += 1;
        await sleep(delay, signal);
        continue;
      }
      throw new Error(`讀取模型${taskLabel}回應逾時`);
    }
    clearTimeout(timer);
    signal?.removeEventListener("abort", onExternalAbort);

    if (signal?.aborted) {
      throw createAbortError();
    }

    if (!response.ok) {
      if (includeReasoning && shouldRetryWithoutReasoning(text)) {
        includeReasoning = false;
        continue;
      }
      if (TRANSIENT_HTTP_STATUSES.has(response.status) && transientAttempt < maxRetries) {
        const retryHeaderMs = parseRetryAfterMs(response.headers?.get?.("retry-after") ?? null);
        const delay = retryHeaderMs ?? baseBackoffMs * Math.pow(2, transientAttempt);
        transientAttempt += 1;
        await sleep(delay, signal);
        continue;
      }
      throw new Error(`模型沒有完成${taskLabel}（HTTP ${response.status}）`);
    }

    const payload = JSON.parse(text) as { choices?: Array<{ message?: { content?: string } }> };
    const content = payload.choices?.[0]?.message?.content;
    if (!content) {
      if (transientAttempt < maxRetries) {
        const delay = baseBackoffMs * Math.pow(2, transientAttempt);
        transientAttempt += 1;
        await sleep(delay, signal);
        continue;
      }
      throw new Error("模型回傳是空的");
    }
    return content;
  }
}
