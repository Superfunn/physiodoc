"use client";

import { useRef, useState } from "react";
import { Download, Eye, EyeOff, KeyRound, Package, ShieldCheck, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AssetsPackInfo } from "@/lib/browser/assets-db";
import { inspectSettingsEnvelope, parseSettingsImport, serializeSettingsExport } from "@/lib/browser/crypto";
import type { BrowserSettings } from "@/lib/browser/settings";
import {
  clearClientAssetsPack,
  clearClientBrowserSecrets,
  importClientAssetsPack,
  saveClientAiMemory,
  saveClientBrowserSettings,
} from "@/lib/client/service";
import { loadAiMemory, mergeAiMemoryStores, normalizeAiMemoryStore } from "@/lib/workspace/ai-memory";

export function StaticSettingsPanel({
  settings,
  onSettingsChange,
  assetsInfo,
  onAssetsUpdated,
  onSettingsSaved,
}: {
  settings: BrowserSettings;
  onSettingsChange: (next: BrowserSettings) => void;
  assetsInfo: AssetsPackInfo | null;
  onAssetsUpdated: () => Promise<void>;
  onSettingsSaved: () => Promise<void>;
}) {
  const [showXaiKey, setShowXaiKey] = useState(false);
  const [showTasksKey, setShowTasksKey] = useState(false);
  const [assetBusy, setAssetBusy] = useState(false);
  const [assetMsg, setAssetMsg] = useState("");
  const [assetError, setAssetError] = useState("");

  const [exportIncludeSecrets, setExportIncludeSecrets] = useState(true);
  const [exportPassphrase, setExportPassphrase] = useState("");
  const [importPassphrase, setImportPassphrase] = useState("");
  const [pendingEncryptedImport, setPendingEncryptedImport] = useState<string | null>(null);
  const [transferMsg, setTransferMsg] = useState("");
  const [transferError, setTransferError] = useState("");

  const assetInputRef = useRef<HTMLInputElement | null>(null);
  const settingsImportRef = useRef<HTMLInputElement | null>(null);

  async function handleAssetFile(file: File | undefined) {
    if (!file) return;
    setAssetBusy(true);
    setAssetError("");
    setAssetMsg("");
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const result = await importClientAssetsPack(buf);
      if (result.config) {
        onSettingsChange({ ...settings, config: result.config });
      }
      setAssetMsg(
        `已匯入資產包：${result.info.templateCount} 份範本、${result.info.blockCount} 個動作${result.info.hasLogo ? "、含機構 Logo" : ""}（已永久快取於本機瀏覽器 IndexedDB）`,
      );
      await onAssetsUpdated();
    } catch (error) {
      setAssetError(error instanceof Error ? error.message : "匯入資產包失敗");
    } finally {
      setAssetBusy(false);
      if (assetInputRef.current) assetInputRef.current.value = "";
    }
  }

  async function handleClearAssets() {
    setAssetBusy(true);
    setAssetError("");
    setAssetMsg("");
    try {
      await clearClientAssetsPack();
      setAssetMsg("已清空本機瀏覽器資產包快取");
      await onAssetsUpdated();
    } catch (error) {
      setAssetError(error instanceof Error ? error.message : "清空失敗");
    } finally {
      setAssetBusy(false);
    }
  }

  async function handleClearSecrets() {
    const cleared = clearClientBrowserSecrets();
    onSettingsChange(cleared);
    setTransferMsg("已立即清除本機及分頁內所有 API Key 與日曆金鑰");
    await onSettingsSaved();
  }

  async function handleExportSettingsFile() {
    setTransferError("");
    setTransferMsg("");
    try {
      const saved = saveClientBrowserSettings(settings);
      onSettingsChange(saved);
      const currentMemory = loadAiMemory();
      const envelope = await serializeSettingsExport({
        settings: saved,
        includeSecrets: exportIncludeSecrets,
        passphrase: exportPassphrase,
        aiMemory: currentMemory,
      });
      const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = envelope.encrypted ? "physiodoc-settings.encrypted.json" : "physiodoc-settings.json";
      link.click();
      URL.revokeObjectURL(url);
      setTransferMsg(
        envelope.encrypted
          ? "已匯出 AES-256-GCM 加密設定檔（帶去公司機輸入相同口令即可一鍵還原）"
          : "已匯出設定檔 JSON",
      );
    } catch (error) {
      setTransferError(error instanceof Error ? error.message : "匯出設定檔失敗");
    }
  }

  async function applyImportedSettingsJson(rawJson: string, passphrase: string) {
    const { data } = await parseSettingsImport(rawJson, passphrase);
    const merged: BrowserSettings = {
      config: data.config ?? settings.config,
      xaiBaseUrl: data.xaiBaseUrl || settings.xaiBaseUrl,
      xaiModel: data.xaiModel || settings.xaiModel,
      xaiReasoningEffort: data.xaiReasoningEffort ?? settings.xaiReasoningEffort,
      tasksUrl: data.tasksUrl !== undefined ? data.tasksUrl : settings.tasksUrl,
      secretStorage: data.secretStorage ?? settings.secretStorage,
      xaiApiKey: data.xaiApiKey !== undefined ? data.xaiApiKey : settings.xaiApiKey,
      tasksKey: data.tasksKey !== undefined ? data.tasksKey : settings.tasksKey,
    };
    const saved = saveClientBrowserSettings(merged);
    onSettingsChange(saved);
    let memoryNote = "";
    if (data.aiMemory) {
      const mergedMemory = mergeAiMemoryStores(loadAiMemory(), normalizeAiMemoryStore(data.aiMemory));
      await saveClientAiMemory(mergedMemory);
      memoryNote = `（同時已合併同步 ${mergedMemory.rules.length} 條 AI 記憶規則與 ${mergedMemory.examples.length} 份範例）`;
    }
    setPendingEncryptedImport(null);
    setImportPassphrase("");
    setTransferError("");
    setTransferMsg(`已成功還原設定檔並套用！${memoryNote}`);
    await onSettingsSaved();
  }

  async function handleImportSettingsFile(file: File | undefined) {
    if (!file) return;
    setTransferError("");
    setTransferMsg("");
    try {
      const rawJson = await file.text();
      const inspected = inspectSettingsEnvelope(rawJson);
      if (inspected.encrypted) {
        if (importPassphrase.trim()) {
          await applyImportedSettingsJson(rawJson, importPassphrase);
        } else {
          setPendingEncryptedImport(rawJson);
          setTransferMsg("偵測到加密設定檔，請輸入解密口令再按「解密並還原」。");
        }
      } else {
        await applyImportedSettingsJson(rawJson, "");
      }
    } catch (error) {
      setTransferError(error instanceof Error ? error.message : "匯入設定檔失敗");
    } finally {
      if (settingsImportRef.current) settingsImportRef.current.value = "";
    }
  }

  return (
    <div className="space-y-4 border-t border-border pt-3 text-sm">
      <section className="space-y-2 rounded-md border border-border bg-muted/30 p-2.5">
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          <Package className="h-4 w-4 text-primary" />
          <span>運動範本資產包（本機瀏覽器 IndexedDB）</span>
        </div>
        <p className="text-xs text-muted-foreground">
          範本與 Logo 永遠只儲存在這部電腦的瀏覽器內，不會上傳至 GitHub 或任何伺服器。平日程式升級無需重新匯入。
        </p>
        {assetsInfo ? (
          <div className="rounded border border-emerald-200 bg-emerald-50/70 px-2 py-1.5 text-xs text-emerald-950">
            已就緒：<strong>{assetsInfo.templateCount}</strong> 份範本 ·{" "}
            <strong>{assetsInfo.blockCount}</strong> 個動作 ·{" "}
            {assetsInfo.hasLogo ? "含機構 Logo" : "無 Logo"}（{(assetsInfo.totalBytes / (1024 * 1024)).toFixed(1)} MB）
          </div>
        ) : (
          <div className="rounded border border-amber-200 bg-amber-50/70 px-2 py-1.5 text-xs text-amber-950">
            尚未匯入資產包：目前仍可撰寫及匯出 Progress Note；匯入 <code>physiodoc-assets.zip</code> 後即可使用全部運動圖庫與 Exercsie 匯出。
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={assetInputRef}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            onChange={(event) => void handleAssetFile(event.target.files?.[0])}
          />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={assetBusy}
            onClick={() => assetInputRef.current?.click()}
          >
            <Upload className="h-3.5 w-3.5" />
            {assetBusy ? "匯入中…" : assetsInfo ? "重新匯入 physiodoc-assets.zip" : "匯入 physiodoc-assets.zip"}
          </Button>
          {assetsInfo ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={assetBusy}
              onClick={() => void handleClearAssets()}
            >
              <Trash2 className="h-3.5 w-3.5" />
              清空快取
            </Button>
          ) : null}
        </div>
        {assetMsg ? <p className="text-xs text-emerald-800">{assetMsg}</p> : null}
        {assetError ? <p className="text-xs text-destructive">{assetError}</p> : null}
      </section>

      <section className="space-y-2 rounded-md border border-border bg-muted/30 p-2.5">
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          <KeyRound className="h-4 w-4 text-primary" />
          <span>xAI API 與金鑰儲存方式（可選）</span>
        </div>
        <div className="flex flex-wrap gap-3 text-xs">
          <label className="flex cursor-pointer items-center gap-1.5">
            <input
              type="radio"
              name="secretStorage"
              checked={settings.secretStorage === "local"}
              onChange={() => onSettingsChange({ ...settings, secretStorage: "local" })}
            />
            記住於此電腦（localStorage）
          </label>
          <label className="flex cursor-pointer items-center gap-1.5">
            <input
              type="radio"
              name="secretStorage"
              checked={settings.secretStorage === "session"}
              onChange={() => onSettingsChange({ ...settings, secretStorage: "session" })}
            />
            關閉分頁自動清除（sessionStorage，公用電腦推薦）
          </label>
        </div>
        <label className="block text-xs">
          xAI API Key（留空即以離線手動模式運作）
          <div className="mt-1 flex gap-1.5">
            <Input
              type={showXaiKey ? "text" : "password"}
              placeholder="xai-..."
              value={settings.xaiApiKey}
              onChange={(event) => onSettingsChange({ ...settings, xaiApiKey: event.target.value })}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setShowXaiKey((v) => !v)}
              aria-label={showXaiKey ? "隱藏 API Key" : "顯示 API Key"}
            >
              {showXaiKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </Button>
          </div>
        </label>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="text-xs">
            模型名稱
            <Input
              value={settings.xaiModel}
              onChange={(event) => onSettingsChange({ ...settings, xaiModel: event.target.value })}
            />
          </label>
          <label className="text-xs">
            推理強度（Reasoning Effort）
            <select
              className="mt-1 h-8 w-full rounded-md border border-border bg-card px-2 text-xs"
              value={settings.xaiReasoningEffort}
              onChange={(event) =>
                onSettingsChange({
                  ...settings,
                  xaiReasoningEffort:
                    event.target.value === "medium"
                      ? "medium"
                      : event.target.value === "low"
                        ? "low"
                        : "",
                })
              }
            >
              <option value="low">low（建議，速度快）</option>
              <option value="medium">medium</option>
              <option value="">不指定</option>
            </select>
          </label>
        </div>
        <label className="block text-xs">
          API Base URL（預設直連 xAI 官方）
          <Input
            value={settings.xaiBaseUrl}
            onChange={(event) => onSettingsChange({ ...settings, xaiBaseUrl: event.target.value })}
          />
        </label>
      </section>

      <section className="space-y-2 rounded-md border border-border bg-muted/30 p-2.5">
        <div className="font-semibold text-foreground">Google 日曆／Tasks 橋接（可選）</div>
        <p className="text-xs text-muted-foreground">
          填入你的 Google Apps Script Web App 網址（<code>https://script.google.com/macros/s/.../exec</code>）。亦可直接於主畫面匯入本地 <code>.ics</code> 檔或手動貼上。
        </p>
        <label className="block text-xs">
          Apps Script 橋接網址
          <Input
            placeholder="https://script.google.com/macros/s/.../exec"
            value={settings.tasksUrl}
            onChange={(event) => onSettingsChange({ ...settings, tasksUrl: event.target.value })}
          />
        </label>
        <label className="block text-xs">
          橋接密鑰（選填）
          <div className="mt-1 flex gap-1.5">
            <Input
              type={showTasksKey ? "text" : "password"}
              value={settings.tasksKey}
              onChange={(event) => onSettingsChange({ ...settings, tasksKey: event.target.value })}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setShowTasksKey((v) => !v)}
              aria-label={showTasksKey ? "隱藏密鑰" : "顯示密鑰"}
            >
              {showTasksKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </Button>
          </div>
        </label>
        <div className="pt-1">
          <Button type="button" size="sm" variant="outline" onClick={() => void handleClearSecrets()}>
            <Trash2 className="h-3.5 w-3.5" />
            一鍵清除所有金鑰
          </Button>
        </div>
      </section>

      <section className="space-y-2 rounded-md border border-border bg-muted/30 p-2.5">
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          <ShieldCheck className="h-4 w-4 text-primary" />
          <span>跨電腦設定檔遷移（AES-256-GCM 本地加密）</span>
        </div>
        <p className="text-xs text-muted-foreground">
          喺屋企機匯出設定檔帶返公司機匯入即可一鍵還原。如包含 API Key，建議輸入一組口令進行本地加密。
        </p>
        <label className="flex cursor-pointer items-center gap-1.5 text-xs">
          <input
            type="checkbox"
            checked={exportIncludeSecrets}
            onChange={(event) => setExportIncludeSecrets(event.target.checked)}
          />
          匯出時包含 xAI API Key 與日曆橋接網址／密鑰
        </label>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="text-xs">
            匯出加密口令（留空則匯出明文 JSON）
            <Input
              type="password"
              placeholder="輸入自訂口令（建議）"
              value={exportPassphrase}
              onChange={(event) => setExportPassphrase(event.target.value)}
            />
          </label>
          <div className="flex items-end">
            <Button type="button" size="sm" variant="outline" onClick={() => void handleExportSettingsFile()}>
              <Download className="h-3.5 w-3.5" />
              匯出設定檔
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-2 border-t border-border/60 pt-2">
          <input
            ref={settingsImportRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(event) => void handleImportSettingsFile(event.target.files?.[0])}
          />
          <label className="min-w-[12rem] flex-1 text-xs">
            匯入解密口令（加密檔適用）
            <Input
              type="password"
              placeholder="若為加密設定檔請輸入口令"
              value={importPassphrase}
              onChange={(event) => setImportPassphrase(event.target.value)}
            />
          </label>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => settingsImportRef.current?.click()}
          >
            <Upload className="h-3.5 w-3.5" />
            選擇設定檔匯入
          </Button>
          {pendingEncryptedImport ? (
            <Button
              type="button"
              size="sm"
              onClick={() => void applyImportedSettingsJson(pendingEncryptedImport, importPassphrase)}
            >
              解密並還原
            </Button>
          ) : null}
        </div>
        {transferMsg ? <p className="text-xs text-emerald-800">{transferMsg}</p> : null}
        {transferError ? <p className="text-xs text-destructive">{transferError}</p> : null}
      </section>
    </div>
  );
}
