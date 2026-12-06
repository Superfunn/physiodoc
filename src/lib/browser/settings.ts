import { readLocalConfig, type LocalConfig } from "@/lib/config";

export type SecretStorageMode = "local" | "session";

export type BrowserSettings = {
  config: LocalConfig;
  xaiApiKey: string;
  xaiBaseUrl: string;
  xaiModel: string;
  xaiReasoningEffort: "" | "low" | "medium";
  tasksUrl: string;
  tasksKey: string;
  secretStorage: SecretStorageMode;
};

const GENERAL_STORAGE_KEY = "physiodoc:static:settings:v1";
const SECRET_STORAGE_KEY = "physiodoc:static:secrets:v1";

type StoredGeneral = {
  config: LocalConfig;
  xaiBaseUrl: string;
  xaiModel: string;
  xaiReasoningEffort: "" | "low" | "medium";
  tasksUrl: string;
  secretStorage: SecretStorageMode;
};

type StoredSecrets = {
  xaiApiKey: string;
  tasksKey: string;
};

export function defaultBrowserSettings(): BrowserSettings {
  return {
    config: readLocalConfig(null),
    xaiApiKey: "",
    xaiBaseUrl: "https://api.x.ai/v1",
    xaiModel: "grok-4.7",
    xaiReasoningEffort: "low",
    tasksUrl: "",
    tasksKey: "",
    secretStorage: "local",
  };
}

function safeGetItem(storage: Storage | undefined, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(storage: Storage | undefined, key: string, value: string): void {
  if (!storage) return;
  try {
    storage.setItem(key, value);
  } catch {
    // Ignore quota/privacy-mode errors
  }
}

function safeRemoveItem(storage: Storage | undefined, key: string): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

function normalizeReasoning(value: unknown): "" | "low" | "medium" {
  return value === "low" || value === "medium" ? value : "";
}

function normalizeStorageMode(value: unknown): SecretStorageMode {
  return value === "session" ? "session" : "local";
}

function sanitizeSafeRemoteUrl(raw: string | undefined, fallback: string): string {
  const clean = (raw ?? "").trim();
  if (!clean) return fallback;
  try {
    const parsed = new URL(clean);
    const isLocal =
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "[::1]";
    if (parsed.protocol === "https:" || (parsed.protocol === "http:" && isLocal)) {
      return clean;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export function loadBrowserSettings(
  local: Storage | undefined = typeof window !== "undefined" ? window.localStorage : undefined,
  session: Storage | undefined = typeof window !== "undefined" ? window.sessionStorage : undefined,
): BrowserSettings {
  const defaults = defaultBrowserSettings();
  let general: Partial<StoredGeneral> = {};
  const rawGeneral = safeGetItem(local, GENERAL_STORAGE_KEY);
  if (rawGeneral) {
    try {
      general = JSON.parse(rawGeneral) as Partial<StoredGeneral>;
    } catch {
      general = {};
    }
  }

  const secretStorage = normalizeStorageMode(general.secretStorage);
  const activeSecretStore = secretStorage === "session" ? session : local;
  let secrets: Partial<StoredSecrets> = {};
  const rawSecrets = safeGetItem(activeSecretStore, SECRET_STORAGE_KEY);
  if (rawSecrets) {
    try {
      secrets = JSON.parse(rawSecrets) as Partial<StoredSecrets>;
    } catch {
      secrets = {};
    }
  }

  return {
    config: readLocalConfig(general.config ? JSON.stringify(general.config) : null),
    xaiBaseUrl: sanitizeSafeRemoteUrl(
      typeof general.xaiBaseUrl === "string" ? general.xaiBaseUrl : undefined,
      defaults.xaiBaseUrl,
    ),
    xaiModel:
      typeof general.xaiModel === "string" && general.xaiModel.trim()
        ? general.xaiModel.trim()
        : defaults.xaiModel,
    xaiReasoningEffort:
      general.xaiReasoningEffort !== undefined
        ? normalizeReasoning(general.xaiReasoningEffort)
        : defaults.xaiReasoningEffort,
    tasksUrl: sanitizeSafeRemoteUrl(typeof general.tasksUrl === "string" ? general.tasksUrl : undefined, ""),
    xaiApiKey: typeof secrets.xaiApiKey === "string" ? secrets.xaiApiKey.trim() : "",
    tasksKey: typeof secrets.tasksKey === "string" ? secrets.tasksKey.trim() : "",
    secretStorage,
  };
}

export function saveBrowserSettings(
  next: BrowserSettings,
  local: Storage | undefined = typeof window !== "undefined" ? window.localStorage : undefined,
  session: Storage | undefined = typeof window !== "undefined" ? window.sessionStorage : undefined,
): BrowserSettings {
  const normalized: BrowserSettings = {
    config: readLocalConfig(JSON.stringify(next.config)),
    xaiApiKey: next.xaiApiKey.trim(),
    xaiBaseUrl: sanitizeSafeRemoteUrl(next.xaiBaseUrl, "https://api.x.ai/v1"),
    xaiModel: next.xaiModel.trim() || "grok-4.7",
    xaiReasoningEffort: normalizeReasoning(next.xaiReasoningEffort),
    tasksUrl: sanitizeSafeRemoteUrl(next.tasksUrl, ""),
    tasksKey: next.tasksKey.trim(),
    secretStorage: normalizeStorageMode(next.secretStorage),
  };

  const general: StoredGeneral = {
    config: normalized.config,
    xaiBaseUrl: normalized.xaiBaseUrl,
    xaiModel: normalized.xaiModel,
    xaiReasoningEffort: normalized.xaiReasoningEffort,
    tasksUrl: normalized.tasksUrl,
    secretStorage: normalized.secretStorage,
  };
  safeSetItem(local, GENERAL_STORAGE_KEY, JSON.stringify(general));

  const secrets: StoredSecrets = {
    xaiApiKey: normalized.xaiApiKey,
    tasksKey: normalized.tasksKey,
  };
  if (normalized.secretStorage === "session") {
    safeRemoveItem(local, SECRET_STORAGE_KEY);
    if (secrets.xaiApiKey || secrets.tasksKey) {
      safeSetItem(session, SECRET_STORAGE_KEY, JSON.stringify(secrets));
    } else {
      safeRemoveItem(session, SECRET_STORAGE_KEY);
    }
  } else {
    safeRemoveItem(session, SECRET_STORAGE_KEY);
    if (secrets.xaiApiKey || secrets.tasksKey) {
      safeSetItem(local, SECRET_STORAGE_KEY, JSON.stringify(secrets));
    } else {
      safeRemoveItem(local, SECRET_STORAGE_KEY);
    }
  }

  return normalized;
}

export function clearBrowserSecrets(
  local: Storage | undefined = typeof window !== "undefined" ? window.localStorage : undefined,
  session: Storage | undefined = typeof window !== "undefined" ? window.sessionStorage : undefined,
): BrowserSettings {
  safeRemoveItem(local, SECRET_STORAGE_KEY);
  safeRemoveItem(session, SECRET_STORAGE_KEY);
  return loadBrowserSettings(local, session);
}
