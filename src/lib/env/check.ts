import { buildTasksRequestUrl, extractRawTasks } from "@/lib/calendar/tasks";
import { redactSensitive } from "@/lib/log/redact";
import { buildChatBody, shouldRetryWithoutReasoning, type ReasoningEffort } from "@/lib/xai/request";

export type EnvInput = {
  xaiApiKey?: string;
  xaiBaseUrl: string;
  xaiModel: string;
  reasoningEffort?: string;
  icsUrl?: string;
  tasksUrl?: string;
  tasksKey?: string;
  httpsProxy?: string;
  httpProxy?: string;
  nodeExtraCaCerts?: string;
  sslCertFile?: string;
};

export type EnvPlan = {
  warnings: string[];
  probeXai: boolean;
  probeIcs: boolean;
  probeTasks: boolean;
  reasoningEffort?: ReasoningEffort;
};

export type ProbeResult = {
  ok: boolean;
  detail: string;
};

const PROBE_SCHEMA = {
  name: "probe",
  schema: {
    type: "object",
    properties: { ok: { type: "boolean" } },
    required: ["ok"],
    additionalProperties: false,
  },
};

export function readEnv(source: NodeJS.ProcessEnv): EnvInput {
  const rawIcs = blankToUndefined(source.GOOGLE_CALENDAR_ICS_URL);
  const rawTasks = blankToUndefined(source.GOOGLE_TASKS_URL);
  const isAppsScriptInIcs = Boolean(rawIcs && /\/macros\/s\//.test(rawIcs));
  return {
    xaiApiKey: blankToUndefined(source.XAI_API_KEY),
    xaiBaseUrl: blankToUndefined(source.XAI_BASE_URL) ?? "https://api.x.ai/v1",
    xaiModel: blankToUndefined(source.XAI_MODEL) ?? "grok-4.7",
    reasoningEffort: blankToUndefined(source.XAI_REASONING_EFFORT),
    icsUrl: isAppsScriptInIcs ? undefined : rawIcs,
    tasksUrl: rawTasks ?? (isAppsScriptInIcs ? rawIcs : undefined),
    tasksKey: blankToUndefined(source.GOOGLE_TASKS_KEY),
    httpsProxy: blankToUndefined(source.HTTPS_PROXY),
    httpProxy: blankToUndefined(source.HTTP_PROXY),
    nodeExtraCaCerts: blankToUndefined(source.NODE_EXTRA_CA_CERTS),
    sslCertFile: blankToUndefined(source.SSL_CERT_FILE),
  };
}

export function planEnvCheck(env: EnvInput): EnvPlan {
  const warnings: string[] = [];
  let reasoningEffort: ReasoningEffort | undefined;
  if (env.reasoningEffort === "low" || env.reasoningEffort === "medium") {
    reasoningEffort = env.reasoningEffort;
  } else if (env.reasoningEffort) {
    warnings.push("XAI_REASONING_EFFORT 不是 low 或 medium，這次檢查會略過該欄位。");
  }
  if (!env.xaiApiKey) {
    warnings.push("未設定 XAI_API_KEY。離線流程仍可使用。若之後填上金鑰，請在 xAI 控制台開啟 Zero Data Retention。");
  }
  if (!env.icsUrl && !env.tasksUrl) {
    warnings.push("未設定 GOOGLE_TASKS_URL 或 GOOGLE_CALENDAR_ICS_URL。可改為稍後貼上日曆內容。");
  }
  if (env.httpsProxy || env.httpProxy) {
    warnings.push("偵測到代理環境變數。對外請求會經過該代理；請確認公司網絡允許連到 api.x.ai。");
  }
  if (env.nodeExtraCaCerts || env.sslCertFile) {
    warnings.push("偵測到自訂 CA 憑證設定。TLS 握手會使用該憑證。");
  }
  return {
    warnings,
    probeXai: Boolean(env.xaiApiKey),
    probeIcs: Boolean(env.icsUrl),
    probeTasks: Boolean(env.tasksUrl),
    reasoningEffort,
  };
}

export async function probeXai(env: EnvInput, fetchImpl: typeof fetch = fetch): Promise<ProbeResult> {
  const key = env.xaiApiKey ?? "";
  const secrets = secretsIn(env);
  const endpoint = `${env.xaiBaseUrl.replace(/\/$/, "")}/chat/completions`;
  const plan = planEnvCheck(env);
  let includeReasoning = Boolean(plan.reasoningEffort);
  let dropped = false;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const body = buildChatBody(
      {
        model: env.xaiModel,
        messages: [
          { role: "system", content: "Return only the requested JSON object." },
          { role: "user", content: "ok" },
        ],
        reasoningEffort: plan.reasoningEffort,
        jsonSchema: PROBE_SCHEMA,
      },
      includeReasoning,
    );
    let response: Response;
    try {
      response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, detail: redactSensitive(`xAI 連線失敗：${message}`, secrets) };
    }
    const text = await response.text();
    if (response.ok) {
      const schema = hasProbeOk(text);
      const reasoning = dropped ? "模型不接受 reasoning_effort，已略過該欄位並重試成功。" : "";
      return {
        ok: schema,
        detail: schema ? `xAI 連線成功，JSON schema 回應可用。${reasoning}` : "xAI 有回應，但不是約定的 JSON schema。",
      };
    }
    if (includeReasoning && shouldRetryWithoutReasoning(text)) {
      includeReasoning = false;
      dropped = true;
      continue;
    }
    return {
      ok: false,
      detail: redactSensitive(`xAI 連線失敗（HTTP ${response.status}）：${text.slice(0, 180)}`, secrets),
    };
  }

  return { ok: false, detail: "xAI 連線失敗。" };
}

export async function probeIcs(env: EnvInput, fetchImpl: typeof fetch = fetch): Promise<ProbeResult> {
  const url = env.icsUrl ?? "";
  const secrets = secretsIn(env);
  let response: Response;
  try {
    response = await fetchImpl(url);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, detail: redactSensitive(`讀取日曆失敗：${message}`, secrets) };
  }
  const text = await response.text();
  if (!response.ok) {
    return { ok: false, detail: redactSensitive(`讀取日曆失敗（HTTP ${response.status}）。`, secrets) };
  }
  if (!text.includes("BEGIN:VCALENDAR")) {
    return { ok: false, detail: "日曆網址有回應，但內容不是 iCalendar。" };
  }
  return { ok: true, detail: "日曆網址可讀，內容是 iCalendar。" };
}

export async function probeTasks(env: EnvInput, fetchImpl: typeof fetch = fetch): Promise<ProbeResult> {
  const baseUrl = env.tasksUrl ?? "";
  const secrets = secretsIn(env);
  let fullUrl: string;
  try {
    fullUrl = buildTasksRequestUrl(baseUrl, {
      key: env.tasksKey,
      mode: "date",
      date: new Date().toISOString().slice(0, 10),
    });
  } catch {
    return { ok: false, detail: "GOOGLE_TASKS_URL 格式不正確。" };
  }
  secrets.push(fullUrl);
  let response: Response;
  try {
    response = await fetchImpl(fullUrl, { redirect: "follow" });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, detail: redactSensitive(`讀取 Google Tasks 失敗：${message}`, secrets) };
  }
  const text = await response.text();
  if (!response.ok) {
    return { ok: false, detail: redactSensitive(`讀取 Google Tasks 失敗（HTTP ${response.status}）。`, secrets) };
  }
  try {
    const tasks = extractRawTasks(text);
    return { ok: true, detail: `Google Tasks 連線成功（今日項目數：${tasks.length}）。` };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, detail: redactSensitive(`Google Tasks 回應異常：${message}`, secrets) };
  }
}

function secretsIn(env: EnvInput): string[] {
  return [env.xaiApiKey, env.icsUrl, env.tasksUrl, env.tasksKey, env.httpsProxy, env.httpProxy].filter(
    (value): value is string => Boolean(value),
  );
}

function hasProbeOk(rawText: string): boolean {
  if (rawText.includes('"ok"')) return true;
  try {
    const parsed = JSON.parse(rawText) as { choices?: Array<{ message?: { content?: string } }> };
    const content = parsed.choices?.[0]?.message?.content ?? "";
    return content.includes('"ok"');
  } catch {
    return false;
  }
}

function blankToUndefined(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}
