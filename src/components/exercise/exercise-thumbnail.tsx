"use client";

import { useEffect, useState } from "react";
import { Maximize2 } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { resolveClientExerciseImageUrl } from "@/lib/client/service";
import type { ExerciseImageMeta } from "@/lib/exercise/media-core";
import { isStaticMode } from "@/lib/runtime/mode";
import { cn } from "@/lib/utils";

export type { ExerciseImageMeta };

export function ExerciseThumbnail({
  blockId,
  images,
  title,
  cues,
  defaultDose,
  size = "md",
  className,
  enableLightbox = true,
}: {
  blockId?: string;
  images?: ExerciseImageMeta[];
  title?: string;
  cues?: string;
  defaultDose?: string;
  size?: "sm" | "md" | "lg";
  className?: string;
  enableLightbox?: boolean;
}) {
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const sizeClass =
    size === "sm"
      ? "h-14 w-16 shrink-0"
      : size === "lg"
        ? "h-44 w-full"
        : "h-24 w-28 shrink-0";

  if (!blockId || (images !== undefined && images.length === 0)) {
    return (
      <div
        className={cn(
          "flex flex-col items-center justify-center gap-1 rounded border border-dashed border-border bg-slate-50/80 p-2 text-center text-[11px] text-muted-foreground",
          sizeClass,
          className,
        )}
      >
        <span className="font-medium text-slate-700">{title || "文字運動項目"}</span>
        <span className="line-clamp-2 text-[10px] text-slate-500">
          {cues && cues !== title ? cues.replace(title ?? "", "").trim() : "純文字動作說明（無配圖）"}
        </span>
      </div>
    );
  }

  const resolvedImages: ExerciseImageMeta[] =
    images && images.length > 0
      ? images
      : [
          {
            index: 0,
            extension: "png",
            contentType: "image/png",
            webSupported: true,
            pixelWidth: 400,
            pixelHeight: 300,
            cx: 2324100,
            cy: 1733550,
            srcRect: { l: 0, t: 0, r: 0, b: 0 },
            hasCrop: false,
          },
        ];

  const visibleSlice = resolvedImages.slice(0, 4);
  const multi = visibleSlice.length > 1;
  const twoRows = visibleSlice.length > 2;

  const content = (
    <div
      className={cn(
        "group relative overflow-hidden rounded border border-border bg-white",
        sizeClass,
        enableLightbox && "cursor-zoom-in hover:border-primary/60",
        className,
      )}
      onClick={
        enableLightbox
          ? (event) => {
              event.stopPropagation();
              setLightboxOpen(true);
            }
          : undefined
      }
      title={enableLightbox ? "點擊放大檢視完整運動圖" : title}
    >
      {multi ? (
        <div
          className={cn(
            "grid h-full w-full gap-1 p-1",
            twoRows ? "grid-cols-2 grid-rows-2" : "grid-cols-2 grid-rows-1",
          )}
        >
          {visibleSlice.map((img) => (
            <div key={img.index} className="flex h-full w-full min-h-0 min-w-0 items-center justify-center overflow-hidden">
              <CroppedSingleImage blockId={blockId} img={img} alt={title ?? ""} />
            </div>
          ))}
        </div>
      ) : (
        <div className="flex h-full w-full min-h-0 min-w-0 items-center justify-center overflow-hidden p-1">
          <CroppedSingleImage blockId={blockId} img={visibleSlice[0]} alt={title ?? ""} />
        </div>
      )}

      {enableLightbox ? (
        <span className="pointer-events-none absolute bottom-1 right-1 rounded bg-black/55 p-0.5 text-white opacity-0 transition-opacity group-hover:opacity-100">
          <Maximize2 className="h-3 w-3" />
        </span>
      ) : null}
      {resolvedImages.length > 1 ? (
        <span className="pointer-events-none absolute left-1 top-1 rounded bg-black/60 px-1 text-[9px] text-white">
          {resolvedImages.length}圖
        </span>
      ) : null}
    </div>
  );

  if (!enableLightbox) return content;

  return (
    <>
      {content}
      <Dialog open={lightboxOpen} onOpenChange={setLightboxOpen}>
        <DialogContent
          title={title || "運動圖預覽"}
          className="w-[min(48rem,calc(100vw-2rem))] max-h-[90vh] overflow-auto"
        >
          <div className="space-y-3">
            <div
              className={cn(
                "grid gap-3 rounded-md border border-border bg-white p-3",
                resolvedImages.length > 1 ? "sm:grid-cols-2" : "grid-cols-1",
              )}
            >
              {resolvedImages.map((img) => (
                <div key={img.index} className="flex h-80 w-full min-h-0 min-w-0 items-center justify-center overflow-hidden">
                  <CroppedSingleImage blockId={blockId} img={img} alt={title ?? ""} />
                </div>
              ))}
            </div>
            {cues && cues !== title ? (
              <div className="rounded bg-muted/50 p-2 text-xs leading-relaxed text-foreground">
                <strong className="mr-1">動作說明：</strong>
                {cues}
              </div>
            ) : null}
            {defaultDose ? (
              <p className="text-xs text-muted-foreground">
                常用次數／時間：{defaultDose}
              </p>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function CroppedSingleImage({
  blockId,
  img,
  alt,
}: {
  blockId: string;
  img: ExerciseImageMeta;
  alt: string;
}) {
  const staticMode = isStaticMode();
  const imageKey = `${blockId}:${img.index}`;
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [staticLoaded, setStaticLoaded] = useState<{ key: string; url: string | null } | null>(null);

  useEffect(() => {
    if (!staticMode) return;
    let cancelled = false;
    void resolveClientExerciseImageUrl(blockId, img.index).then((url) => {
      if (cancelled) return;
      setStaticLoaded({ key: imageKey, url });
    });
    return () => {
      cancelled = true;
    };
  }, [staticMode, blockId, img.index, imageKey]);

  if (!img.webSupported) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-muted/30 p-1 text-center text-[10px] text-muted-foreground">
        向量圖 ({img.extension.toUpperCase()})
      </div>
    );
  }

  const staticFailed = staticMode && staticLoaded?.key === imageKey && staticLoaded.url === null;
  if (failedKey === imageKey || staticFailed) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-muted/20 p-1 text-center text-[10px] text-muted-foreground">
        無預覽
      </div>
    );
  }

  const src = staticMode
    ? staticLoaded?.key === imageKey
      ? staticLoaded.url
      : null
    : `/api/exercise-image?blockId=${encodeURIComponent(blockId)}&img=${img.index}`;

  if (!src) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-muted/10 p-1 text-center text-[10px] text-muted-foreground">
        載入中…
      </div>
    );
  }

  if (img.hasCrop && img.pixelWidth > 0 && img.pixelHeight > 0) {
    const lFrac = img.srcRect.l / 100000;
    const tFrac = img.srcRect.t / 100000;
    const rFrac = img.srcRect.r / 100000;
    const bFrac = img.srcRect.b / 100000;
    const cropWFrac = Math.max(0.02, 1 - lFrac - rFrac);
    const cropHFrac = Math.max(0.02, 1 - tFrac - bFrac);

    const vbX = img.pixelWidth * lFrac;
    const vbY = img.pixelHeight * tFrac;
    const vbW = img.pixelWidth * cropWFrac;
    const vbH = img.pixelHeight * cropHFrac;

    const aspectW = img.cx > 0 ? img.cx : vbW;
    const aspectH = img.cy > 0 ? img.cy : vbH;
    const normW = 1000;
    const normH = Math.max(100, Math.round((normW * aspectH) / Math.max(1, aspectW)));

    return (
      <svg
        viewBox={`0 0 ${normW} ${normH}`}
        preserveAspectRatio="xMidYMid meet"
        className="block h-full w-full max-h-full max-w-full"
        role="img"
        aria-label={alt}
      >
        <svg
          x={0}
          y={0}
          width={normW}
          height={normH}
          viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
          preserveAspectRatio="none"
        >
          <image
            href={src}
            x={0}
            y={0}
            width={img.pixelWidth}
            height={img.pixelHeight}
            preserveAspectRatio="none"
            onError={() => setFailedKey(imageKey)}
          />
        </svg>
      </svg>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      alt={alt}
      src={src}
      loading="lazy"
      className="block h-full w-full max-h-full max-w-full object-contain"
      onError={() => setFailedKey(imageKey)}
    />
  );
}
