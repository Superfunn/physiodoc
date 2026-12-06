"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ExerciseThumbnail, type ExerciseImageMeta } from "@/components/exercise/exercise-thumbnail";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchClientCatalog, saveClientCatalogNames } from "@/lib/client/service";
import { isStaticMode } from "@/lib/runtime/mode";

type CatalogBlock = {
  blockId: string;
  imageKey: string;
  displayName: string;
  extractedText: string;
  sourceTemplate: string;
  templateLabel?: string;
  rowIndex: number;
  defaultDose?: string;
  images?: ExerciseImageMeta[];
};

type UniqueItem = {
  imageKey: string;
  representative: CatalogBlock;
  blockIds: string[];
  templates: string[];
};

export function CatalogPage() {
  const [blocks, setBlocks] = useState<CatalogBlock[]>([]);
  const [ready, setReady] = useState<boolean | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [onlyBlank, setOnlyBlank] = useState(false);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void fetchClientCatalog()
      .then((payload) => {
        if (!payload) {
          setReady(false);
          return;
        }
        const next = payload.blocks ?? [];
        setReady(Boolean(payload.ready));
        setBlocks(next);
        setNames(Object.fromEntries(next.map((block) => [block.blockId, block.displayName])));
      })
      .catch(() => setReady(false));
  }, []);

  const uniqueItems = useMemo(() => {
    const map = new Map<string, UniqueItem>();
    for (const block of blocks) {
      const key = block.imageKey || block.blockId;
      const tplLabel = block.templateLabel || block.sourceTemplate;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, {
          imageKey: key,
          representative: block,
          blockIds: [block.blockId],
          templates: [tplLabel],
        });
      } else {
        existing.blockIds.push(block.blockId);
        if (!existing.templates.includes(tplLabel)) {
          existing.templates.push(tplLabel);
        }
      }
    }
    return [...map.values()];
  }, [blocks]);

  const unnamedCount = useMemo(
    () => uniqueItems.filter((item) => !(names[item.representative.blockId] ?? "").trim()).length,
    [uniqueItems, names],
  );

  const visible = useMemo(
    () => uniqueItems.filter((item) => !onlyBlank || !(names[item.representative.blockId] ?? "").trim()),
    [uniqueItems, names, onlyBlank],
  );

  function setSharedName(item: UniqueItem, value: string) {
    setNames((current) => {
      const next = { ...current };
      for (const id of item.blockIds) next[id] = value;
      return next;
    });
  }

  async function save() {
    setSaving(true);
    setMessage("");
    const result = await saveClientCatalogNames(names);
    setSaving(false);
    setMessage(
      result.ok
        ? isStaticMode()
          ? "已儲存到本機瀏覽器動作目錄（相同圖片已自動同步名稱）"
          : "已儲存到本機動作目錄（相同圖片已自動同步名稱）"
        : (result.error ?? "未能儲存"),
    );
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-5xl flex-col gap-3 bg-background p-3 text-foreground">
      <header className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-border bg-background py-2">
        <Link className="text-sm underline" href="/">返回工作台</Link>
        <h1 className="text-lg font-semibold">補齊動作名稱（共 {uniqueItems.length} 張不重複圖片，尚欠 {unnamedCount} 張）</h1>
        <label className="ml-auto flex items-center gap-1 text-sm">
          <input type="checkbox" checked={onlyBlank} onChange={(event) => setOnlyBlank(event.target.checked)} />
          只顯示未填
        </label>
        <Button onClick={() => void save()} disabled={saving || !ready}>{saving ? "儲存中…" : "儲存名稱"}</Button>
      </header>
      {message ? <p className="rounded bg-emerald-50 px-2 py-1 text-sm text-emerald-900">{message}</p> : null}
      {ready === null ? <p className="text-sm">正在讀取本機目錄…</p> : null}
      {ready === false ? (
        isStaticMode() ? (
          <p className="text-sm">
            尚未匯入動作目錄資產包。請先<Link className="underline" href="/">返回工作台</Link> → 點右上角「設定」→ 匯入 <code>physiodoc-assets.zip</code>。
          </p>
        ) : (
          <p className="text-sm">尚未有動作目錄。請先在專案目錄執行 <code>npm.cmd run build:exercise-catalog</code>，完成後重新整理這一頁。</p>
        )
      ) : null}
      {ready && visible.length === 0 ? <p className="text-sm">全部圖片名稱已經填妥！可以返回工作台使用。</p> : null}
      <div className="grid gap-2">
        {visible.map((item, idx) => (
          <div key={item.imageKey} className="grid grid-cols-[9rem_minmax(0,1fr)] items-center gap-3 rounded-md border border-border bg-card p-2 sm:grid-cols-[9rem_minmax(0,15rem)_minmax(0,1fr)]">
            <ExerciseThumbnail
              blockId={item.representative.blockId}
              images={item.representative.images}
              title={names[item.representative.blockId] || item.representative.extractedText}
              cues={item.representative.extractedText}
              defaultDose={item.representative.defaultDose}
              className="h-32 w-32"
            />
            <div className="text-xs text-muted-foreground">
              <p className="font-medium text-foreground">#{idx + 1} {item.representative.extractedText || "（文字在圖內）"}</p>
              <p className="mt-1">出現於 {item.templates.length} 份母版：{item.templates.join("、")}</p>
            </div>
            <Input
              value={names[item.representative.blockId] ?? ""}
              placeholder="輸入圖內的運動名稱（例如：坐姿踢腿）"
              onChange={(event) => setSharedName(item, event.target.value)}
            />
          </div>
        ))}
      </div>
    </main>
  );
}
