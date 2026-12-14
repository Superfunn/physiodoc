import type { BrowserSettings } from "@/lib/browser/settings";
import type { AiMemoryStore } from "@/lib/workspace/ai-memory";

export const SETTINGS_EXPORT_FORMAT = "physiodoc-settings-v1" as const;

export type ExportableSettingsData = {
  config: BrowserSettings["config"];
  xaiBaseUrl: string;
  xaiModel: string;
  xaiReasoningEffort: BrowserSettings["xaiReasoningEffort"];
  tasksUrl: string;
  secretStorage: BrowserSettings["secretStorage"];
  xaiApiKey?: string;
  tasksKey?: string;
  aiMemory?: AiMemoryStore;
};

export type PlainSettingsEnvelope = {
  format: typeof SETTINGS_EXPORT_FORMAT;
  encrypted: false;
  exportedAt: string;
  includesSecrets: boolean;
  data: ExportableSettingsData;
};

export type EncryptedSettingsEnvelope = {
  format: typeof SETTINGS_EXPORT_FORMAT;
  encrypted: true;
  exportedAt: string;
  includesSecrets: boolean;
  kdf: "PBKDF2-SHA256";
  iterations: number;
  cipher: "AES-256-GCM";
  salt: string;
  iv: string;
  ciphertext: string;
};

export type SettingsEnvelope = PlainSettingsEnvelope | EncryptedSettingsEnvelope;

const PBKDF2_ITERATIONS = 100_000;

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(base64, "base64"));
  }
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("目前瀏覽器環境不支援 Web Crypto 加密功能");
  }
  const encoded = new TextEncoder().encode(passphrase);
  const keyMaterial = await subtle.importKey("raw", encoded, "PBKDF2", false, ["deriveKey"]);
  return subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: toArrayBuffer(salt),
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export function pickExportableSettings(
  settings: BrowserSettings,
  includeSecrets: boolean,
  aiMemory?: AiMemoryStore,
): ExportableSettingsData {
  const base: ExportableSettingsData = {
    config: { ...settings.config },
    xaiBaseUrl: settings.xaiBaseUrl,
    xaiModel: settings.xaiModel,
    xaiReasoningEffort: settings.xaiReasoningEffort,
    tasksUrl: includeSecrets ? settings.tasksUrl : "",
    secretStorage: settings.secretStorage,
  };
  if (includeSecrets) {
    base.xaiApiKey = settings.xaiApiKey;
    base.tasksKey = settings.tasksKey;
  }
  if (aiMemory && (aiMemory.rules.length > 0 || aiMemory.examples.length > 0)) {
    base.aiMemory = aiMemory;
  }
  return base;
}

export async function serializeSettingsExport(params: {
  settings: BrowserSettings;
  includeSecrets: boolean;
  passphrase?: string;
  aiMemory?: AiMemoryStore;
}): Promise<SettingsEnvelope> {
  const data = pickExportableSettings(params.settings, params.includeSecrets, params.aiMemory);
  const exportedAt = new Date().toISOString();
  const passphrase = params.passphrase?.trim() ?? "";

  if (!passphrase) {
    return {
      format: SETTINGS_EXPORT_FORMAT,
      encrypted: false,
      exportedAt,
      includesSecrets: params.includeSecrets,
      data,
    };
  }

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("目前瀏覽器環境不支援 Web Crypto 加密功能");
  }
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS);
  const plaintext = new TextEncoder().encode(JSON.stringify(data));
  const encryptedBuffer = await subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(plaintext),
  );

  return {
    format: SETTINGS_EXPORT_FORMAT,
    encrypted: true,
    exportedAt,
    includesSecrets: params.includeSecrets,
    kdf: "PBKDF2-SHA256",
    iterations: PBKDF2_ITERATIONS,
    cipher: "AES-256-GCM",
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
  };
}

export function inspectSettingsEnvelope(rawJson: string): {
  envelope: SettingsEnvelope;
  encrypted: boolean;
  includesSecrets: boolean;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error("設定檔不是有效的 JSON 格式");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("設定檔格式不正確");
  }
  const obj = parsed as Partial<SettingsEnvelope>;
  if (obj.format !== SETTINGS_EXPORT_FORMAT) {
    throw new Error("不是 PhysioDoc 設定檔（format 不符）");
  }
  if (obj.encrypted === true) {
    const enc = obj as Partial<EncryptedSettingsEnvelope>;
    if (!enc.salt || !enc.iv || !enc.ciphertext) {
      throw new Error("加密設定檔缺少必要欄位");
    }
    return {
      envelope: enc as EncryptedSettingsEnvelope,
      encrypted: true,
      includesSecrets: Boolean(enc.includesSecrets),
    };
  }
  const plain = obj as Partial<PlainSettingsEnvelope>;
  if (!plain.data || typeof plain.data !== "object") {
    throw new Error("設定檔缺少設定內容");
  }
  return {
    envelope: plain as PlainSettingsEnvelope,
    encrypted: false,
    includesSecrets: Boolean(plain.includesSecrets),
  };
}

export async function parseSettingsImport(
  rawJson: string,
  passphrase?: string,
): Promise<{ data: ExportableSettingsData; includesSecrets: boolean }> {
  const inspected = inspectSettingsEnvelope(rawJson);
  if (!inspected.envelope.encrypted) {
    return {
      data: inspected.envelope.data,
      includesSecrets: inspected.includesSecrets,
    };
  }

  const secret = passphrase?.trim() ?? "";
  if (!secret) {
    throw new Error("此設定檔已加密，請輸入解密口令");
  }

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("目前瀏覽器環境不支援 Web Crypto 解密功能");
  }
  const { salt, iv, ciphertext, iterations } = inspected.envelope;
  const key = await deriveAesKey(secret, base64ToBytes(salt), iterations || PBKDF2_ITERATIONS);
  let decryptedBuffer: ArrayBuffer;
  try {
    decryptedBuffer = await subtle.decrypt(
      { name: "AES-GCM", iv: toArrayBuffer(base64ToBytes(iv)) },
      key,
      toArrayBuffer(base64ToBytes(ciphertext)),
    );
  } catch {
    throw new Error("口令不正確或設定檔已損壞");
  }

  const decodedText = new TextDecoder().decode(new Uint8Array(decryptedBuffer));
  const data = JSON.parse(decodedText) as ExportableSettingsData;
  return {
    data,
    includesSecrets: inspected.includesSecrets,
  };
}
