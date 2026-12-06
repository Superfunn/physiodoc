"use client";

import { useMemo, useState } from "react";
import { Check, FolderOpen, Layers, Plus, RefreshCw, Search } from "lucide-react";
import { ExerciseThumbnail, type ExerciseImageMeta } from "@/components/exercise/exercise-thumbnail";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  classifySitToStandVariant,
  deduplicateExerciseBlocks,
  deduplicateWithinSingleTemplate,
  formatExerciseBlockDisplayTitle,
  isMasterLibraryTemplate,
  isUnigymLibraryTemplate,
} from "@/lib/exercise/dedupe";
import { cn } from "@/lib/utils";

export const BODY_PART_ORDER: readonly string[] = [
  "全部",
  "UNIGYM",
  "頸",
  "肩",
  "肘",
  "手腕/手指",
  "上肢",
  "胸肺",
  "腰背",
  "髖",
  "膝",
  "踝",
  "下肢",
  "轉移",
  "平衡",
  "步行",
  "止痛",
  "其他",
];

export type GalleryCatalogBlock = {
  blockId: string;
  imageKey: string;
  displayName: string;
  extractedText: string;
  sourceTemplate: string;
  templateLabel: string;
  rowIndex: number;
  bodyPart: string;
  lateralitySupport: boolean;
  defaultDose: string;
  images: ExerciseImageMeta[];
};

export type GalleryCategoryCard = {
  block: GalleryCatalogBlock;
  categories: string[];
  memberBlockIds: string[];
  templateLabels: string[];
};

export function buildGalleryCategoryState(blocks: readonly GalleryCatalogBlock[]): {
  cards: GalleryCategoryCard[];
  categoryCounts: Map<string, number>;
  orderedCategories: string[];
} {
  const groups = deduplicateExerciseBlocks(blocks);
  const categoryCounts = new Map<string, number>();

  const cards: GalleryCategoryCard[] = groups.map((group) => {
    const categories = group.categories.length > 0 ? group.categories : [group.canonical.bodyPart || "其他"];
    for (const cat of categories) {
      categoryCounts.set(cat, (categoryCounts.get(cat) ?? 0) + 1);
    }
    const mergedLabel =
      group.templateLabels.length > 1
        ? `${group.templateLabels[0]} 等 ${group.templateLabels.length} 份範本`
        : (group.templateLabels[0] ?? group.canonical.templateLabel);
    return {
      block:
        mergedLabel && mergedLabel !== group.canonical.templateLabel
          ? { ...group.canonical, templateLabel: mergedLabel }
          : group.canonical,
      categories,
      memberBlockIds: group.memberBlockIds,
      templateLabels: group.templateLabels,
    };
  });

  const orderIndex = new Map<string, number>(BODY_PART_ORDER.map((name, idx) => [name, idx]));
  const presentCategories = [...categoryCounts.keys()].sort((a, b) => {
    const rankA = orderIndex.get(a) ?? 999;
    const rankB = orderIndex.get(b) ?? 999;
    if (rankA !== rankB) return rankA - rankB;
    return a.localeCompare(b, "zh-Hant");
  });

  return {
    cards,
    categoryCounts,
    orderedCategories: ["全部", ...presentCategories],
  };
}

export function filterGalleryCategoryCards(params: {
  cards: readonly GalleryCategoryCard[];
  activeBodyPart: string;
  search: string;
}): GalleryCatalogBlock[] {
  const q = params.search.trim().toLowerCase();
  return params.cards
    .filter((card) => {
      if (params.activeBodyPart !== "全部" && !card.categories.includes(params.activeBodyPart)) {
        return false;
      }
      if (q) {
        const hay = `${card.block.displayName} ${card.block.extractedText} ${card.categories.join(" ")} ${card.templateLabels.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .map((card) =>
      params.activeBodyPart === "UNIGYM" && card.block.bodyPart !== "UNIGYM"
        ? { ...card.block, bodyPart: "UNIGYM" }
        : card.block,
    );
}

export function TemplateExerciseGallery({
  blocks,
  selectedBlockIds,
  replaceIndex,
  replaceTargetName,
  onCancelReplace,
  onToggleBlock,
  onReplaceBlock,
  onApplyWholeTemplate,
}: {
  blocks: GalleryCatalogBlock[];
  selectedBlockIds: Set<string>;
  replaceIndex: number | null;
  replaceTargetName?: string;
  onCancelReplace: () => void;
  onToggleBlock: (block: GalleryCatalogBlock) => void;
  onReplaceBlock: (index: number, block: GalleryCatalogBlock) => void;
  onApplyWholeTemplate: (templateName: string, mode: "replace" | "append") => void;
}) {
  const [mode, setMode] = useState<"template" | "category">("template");
  const [activeTemplate, setActiveTemplate] = useState<string>("");
  const [activeBodyPart, setActiveBodyPart] = useState<string>("全部");
  const [search, setSearch] = useState("");

  const templateGroups = useMemo(() => {
    const templatePriority = (tpl: string) => {
      if (isMasterLibraryTemplate(tpl)) return 2;
      if (isUnigymLibraryTemplate(tpl)) return 1;
      return 0;
    };
    const map = new Map<string, { sourceTemplate: string; templateLabel: string; blocks: GalleryCatalogBlock[] }>();
    for (const block of blocks) {
      const existing = map.get(block.sourceTemplate);
      if (!existing) {
        map.set(block.sourceTemplate, {
          sourceTemplate: block.sourceTemplate,
          templateLabel: block.templateLabel,
          blocks: [block],
        });
      } else {
        existing.blocks.push(block);
      }
    }
    const splitSitStandCards = buildGalleryCategoryState(blocks).cards.filter((card) => {
      const v = classifySitToStandVariant(card.block);
      return v === "unaided" || v === "frame";
    });
    const hasSplitSitStand =
      splitSitStandCards.some((c) => classifySitToStandVariant(c.block) === "unaided") &&
      splitSitStandCards.some((c) => classifySitToStandVariant(c.block) === "frame");

    return [...map.values()]
      .map((group) => {
        const cleaned = deduplicateWithinSingleTemplate(group.blocks).map((b) => {
          const title = formatExerciseBlockDisplayTitle(b);
          return title && title !== b.displayName ? { ...b, displayName: title } : b;
        });
        const expanded = hasSplitSitStand
          ? cleaned.flatMap((b) =>
              classifySitToStandVariant(b) === "combined" ? splitSitStandCards.map((c) => c.block) : [b],
            )
          : cleaned;
        return {
          ...group,
          blocks: expanded,
        };
      })
      .sort(
        (a, b) =>
          templatePriority(b.sourceTemplate) - templatePriority(a.sourceTemplate) ||
          a.templateLabel.localeCompare(b.templateLabel, "zh-Hant"),
      );
  }, [blocks]);

  const effectiveTemplate = useMemo(() => {
    if (activeTemplate && templateGroups.some((g) => g.sourceTemplate === activeTemplate)) {
      return activeTemplate;
    }
    return templateGroups[0]?.sourceTemplate ?? "";
  }, [activeTemplate, templateGroups]);

  const categoryState = useMemo(() => buildGalleryCategoryState(blocks), [blocks]);

  const categoryMemberLookup = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const card of categoryState.cards) {
      map.set(card.block.blockId, card.memberBlockIds);
    }
    return map;
  }, [categoryState.cards]);

  const effectiveSelectedBlockIds = useMemo(() => {
    if (mode !== "category" || selectedBlockIds.size === 0) return selectedBlockIds;
    const expanded = new Set<string>(selectedBlockIds);
    for (const [canonicalId, members] of categoryMemberLookup) {
      if (members.some((m) => selectedBlockIds.has(m))) {
        expanded.add(canonicalId);
      }
    }
    return expanded;
  }, [mode, selectedBlockIds, categoryMemberLookup]);

  function handleToggleCategoryOrTemplateBlock(block: GalleryCatalogBlock) {
    if (mode === "category" && !selectedBlockIds.has(block.blockId)) {
      const members = categoryMemberLookup.get(block.blockId) ?? [];
      const selectedMemberId = members.find((m) => selectedBlockIds.has(m));
      if (selectedMemberId) {
        const memberBlock = blocks.find((b) => b.blockId === selectedMemberId);
        if (memberBlock) {
          onToggleBlock(memberBlock);
          return;
        }
      }
    }
    onToggleBlock(block);
  }

  const filteredTemplateGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return templateGroups;
    return templateGroups.filter((group) => {
      if (group.templateLabel.toLowerCase().includes(q)) return true;
      return group.blocks.some(
        (b) =>
          b.displayName.toLowerCase().includes(q) ||
          b.extractedText.toLowerCase().includes(q) ||
          b.bodyPart.toLowerCase().includes(q),
      );
    });
  }, [templateGroups, search]);

  const activeGroup = useMemo(
    () =>
      filteredTemplateGroups.find((g) => g.sourceTemplate === effectiveTemplate) ??
      filteredTemplateGroups[0] ??
      null,
    [filteredTemplateGroups, effectiveTemplate],
  );

  const visibleBlocks = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (mode === "template") {
      const list = activeGroup?.blocks ?? [];
      if (!q) return list;
      const matchesInGroup = list.filter(
        (b) =>
          b.displayName.toLowerCase().includes(q) ||
          b.extractedText.toLowerCase().includes(q) ||
          b.bodyPart.toLowerCase().includes(q),
      );
      return matchesInGroup.length > 0 ? matchesInGroup : list;
    }

    return filterGalleryCategoryCards({
      cards: categoryState.cards,
      activeBodyPart,
      search,
    });
  }, [mode, activeGroup, categoryState.cards, activeBodyPart, search]);

  if (blocks.length === 0) {
    return (
      <div className="mt-2 rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground">
        尚未讀取到範本運動圖庫。請確認已執行 <code>npm.cmd run build:exercise-catalog</code>。
      </div>
    );
  }

  return (
    <div className="mt-2 rounded-md border border-border bg-muted/20 p-2">
      {replaceIndex !== null ? (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded border border-amber-500 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-950">
          <span>
            正在替換第 <strong>{replaceIndex + 1}</strong> 項動作
            {replaceTargetName ? `（「${replaceTargetName}」)` : ""} — 點選下方任何運動圖即可直接換入
          </span>
          <Button size="sm" variant="outline" onClick={onCancelReplace}>
            取消替換
          </Button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-border bg-card p-0.5 text-xs">
          <button
            type="button"
            className={cn(
              "inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium transition-colors",
              mode === "template" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => setMode("template")}
          >
            <FolderOpen className="h-3.5 w-3.5" />
            按範本文件 ({templateGroups.length})
          </button>
          <button
            type="button"
            className={cn(
              "inline-flex items-center gap-1 rounded px-2.5 py-1 font-medium transition-colors",
              mode === "category" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => setMode("category")}
          >
            <Layers className="h-3.5 w-3.5" />
            按部位／全部圖庫 ({categoryState.cards.length})
          </button>
        </div>

        <div className="relative ml-auto min-w-44 flex-1 sm:max-w-64">
          <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            className="h-7 pl-7 text-xs"
            placeholder="搜尋運動名稱、口訣、部位或範本…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
      </div>

      {mode === "template" ? (
        <div className="mt-2 grid gap-2 md:grid-cols-[13.5rem_minmax(0,1fr)]">
          <div className="max-h-96 space-y-1 overflow-auto rounded border border-border bg-card p-1.5">
            {filteredTemplateGroups.length === 0 ? (
              <p className="p-2 text-xs text-muted-foreground">找不到符合的範本</p>
            ) : (
              filteredTemplateGroups.map((group) => {
                const selectedInGroup = group.blocks.filter((b) => selectedBlockIds.has(b.blockId)).length;
                const isActive = activeGroup?.sourceTemplate === group.sourceTemplate;
                return (
                  <button
                    key={group.sourceTemplate}
                    type="button"
                    onClick={() => setActiveTemplate(group.sourceTemplate)}
                    className={cn(
                      "flex w-full items-center justify-between gap-1 rounded px-2 py-1.5 text-left text-xs transition-colors",
                      isActive
                        ? "bg-primary text-primary-foreground font-medium"
                        : "hover:bg-muted text-foreground",
                    )}
                  >
                    <span className="truncate">{group.templateLabel}</span>
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-1.5 py-0.5 text-[10px]",
                        isActive ? "bg-white/20 text-white" : "bg-muted text-muted-foreground",
                      )}
                    >
                      {selectedInGroup > 0 ? `${selectedInGroup}/` : ""}
                      {group.blocks.length}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <div className="min-w-0">
            {activeGroup ? (
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-card px-2.5 py-1.5">
                <div className="text-xs">
                  <strong className="text-sm">{activeGroup.templateLabel}</strong>
                  <span className="ml-2 text-muted-foreground">共 {activeGroup.blocks.length} 個動作</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="sm"
                    onClick={() => onApplyWholeTemplate(activeGroup.sourceTemplate, "replace")}
                  >
                    套用成個範本（覆蓋目前）
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onApplyWholeTemplate(activeGroup.sourceTemplate, "append")}
                  >
                    全部加入目前運動紙
                  </Button>
                </div>
              </div>
            ) : null}

            <ExerciseCardGrid
              blocks={visibleBlocks}
              selectedBlockIds={selectedBlockIds}
              replaceIndex={replaceIndex}
              showTemplateBadge={false}
              onToggleBlock={onToggleBlock}
              onReplaceBlock={onReplaceBlock}
            />
          </div>
        </div>
      ) : (
        <div className="mt-2 space-y-2">
          <div className="flex flex-wrap gap-1">
            {categoryState.orderedCategories.map((part) => {
              const count =
                part === "全部" ? categoryState.cards.length : (categoryState.categoryCounts.get(part) ?? 0);
              return (
                <button
                  key={part}
                  type="button"
                  onClick={() => setActiveBodyPart(part)}
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-xs transition-colors",
                    activeBodyPart === part
                      ? "border-primary bg-primary text-primary-foreground font-medium"
                      : "border-border bg-card text-foreground hover:bg-muted",
                  )}
                >
                  {part} ({count})
                </button>
              );
            })}
          </div>

          <ExerciseCardGrid
            blocks={visibleBlocks}
            selectedBlockIds={effectiveSelectedBlockIds}
            replaceIndex={replaceIndex}
            showTemplateBadge
            onToggleBlock={handleToggleCategoryOrTemplateBlock}
            onReplaceBlock={onReplaceBlock}
          />
        </div>
      )}
    </div>
  );
}

function stripLeadingTitleFromCues(extractedText: string, title: string): string {
  if (!extractedText) return "";
  const trimmed = extractedText.trim();
  if (!title || trimmed === title) return "";
  if (trimmed.startsWith(title)) {
    return trimmed.slice(title.length).trim() || trimmed;
  }
  const escapedFlexible = title
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\s*<>\s*/g, "\\s*<\\s*>\\s*")
    .replace(/\\\(/g, "[\\(（]\\s*")
    .replace(/\\\)/g, "\\s*[\\)）]")
    .replace(/\s+/g, "\\s*");
  const stripped = trimmed.replace(new RegExp(`^${escapedFlexible}\\s*`, "i"), "").trim();
  if (stripped && stripped !== trimmed) return stripped;

  const baseTitle = title.replace(/\s*\([^)]*\)\s*$/, "").trim();
  if (baseTitle && baseTitle !== title) {
    const baseFlexible = baseTitle
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\s*<>\s*/g, "\\s*<\\s*>\\s*")
      .replace(/\s+/g, "\\s*");
    const strippedBase = trimmed.replace(new RegExp(`^${baseFlexible}\\s*`, "i"), "").trim();
    if (strippedBase) return strippedBase;
  }
  return stripped || trimmed;
}

function ExerciseCardGrid({
  blocks,
  selectedBlockIds,
  replaceIndex,
  showTemplateBadge,
  onToggleBlock,
  onReplaceBlock,
}: {
  blocks: GalleryCatalogBlock[];
  selectedBlockIds: Set<string>;
  replaceIndex: number | null;
  showTemplateBadge: boolean;
  onToggleBlock: (block: GalleryCatalogBlock) => void;
  onReplaceBlock: (index: number, block: GalleryCatalogBlock) => void;
}) {
  if (blocks.length === 0) {
    return <p className="p-3 text-xs text-muted-foreground">沒有符合條件的運動圖。</p>;
  }

  return (
    <div className="grid max-h-96 grid-cols-1 gap-2 overflow-auto pr-0.5 sm:grid-cols-2 xl:grid-cols-3">
      {blocks.map((block) => {
        const isSelected = selectedBlockIds.has(block.blockId);
        const title = block.displayName || block.extractedText || "未命名運動";
        const cues = stripLeadingTitleFromCues(block.extractedText, title);
        return (
          <div
            key={block.blockId}
            className={cn(
              "flex flex-col justify-between rounded-md border bg-card p-2 text-xs transition-shadow hover:shadow-sm",
              isSelected ? "border-emerald-600 ring-1 ring-emerald-500/40 bg-emerald-50/30" : "border-border",
            )}
          >
            <div>
              <ExerciseThumbnail
                blockId={block.blockId}
                images={block.images}
                title={title}
                cues={block.extractedText}
                defaultDose={block.defaultDose}
                size="lg"
              />
              <div className="mt-1.5 flex items-start justify-between gap-1">
                <strong className="line-clamp-1 text-xs font-semibold text-foreground" title={title}>
                  {title}
                </strong>
                {block.bodyPart ? (
                  <Badge className="shrink-0 px-1.5 py-0 text-[10px]">{block.bodyPart}</Badge>
                ) : null}
              </div>
              {cues ? (
                <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground" title={cues}>
                  {cues}
                </p>
              ) : null}
              {block.defaultDose ? (
                <p className="mt-0.5 text-[11px] font-medium text-slate-700">
                  預設：{block.defaultDose}
                </p>
              ) : null}
              {showTemplateBadge ? (
                <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
                  範本：{block.templateLabel}
                </p>
              ) : null}
            </div>

            <div className="mt-2 flex gap-1">
              {replaceIndex !== null ? (
                <Button
                  size="sm"
                  className="w-full text-xs"
                  onClick={() => onReplaceBlock(replaceIndex, block)}
                >
                  <RefreshCw className="h-3 w-3" />
                  換入第 {replaceIndex + 1} 項
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant={isSelected ? "secondary" : "default"}
                  className={cn(
                    "w-full text-xs",
                    isSelected && "border border-emerald-600 bg-emerald-100 text-emerald-900 hover:bg-emerald-200",
                  )}
                  onClick={() => onToggleBlock(block)}
                >
                  {isSelected ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      已選（點擊移除）
                    </>
                  ) : (
                    <>
                      <Plus className="h-3.5 w-3.5" />
                      加入運動紙
                    </>
                  )}
                </Button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
