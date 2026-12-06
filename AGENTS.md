<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## physiodoc Project Guide

`physiodoc` is a dual-mode Hong Kong community physiotherapy (HBT) documentation workbench (Next.js 16.4.6, React 19, TypeScript 5, Tailwind CSS v4, Vitest, `pizzip`, `docxtemplater`, `@xmldom/xmldom`).

- **Public Repo & Live Site**: `https://github.com/Superfunn/physiodoc` (`main` branch) → auto-deployed to `https://superfunn.github.io/physiodoc/` via `.github/workflows/deploy-pages.yml`.
- **Dual-Mode Architecture**:
  - **Local Server Mode**: Next.js API routes under `src/app/api/*` (every route enforces `guardLocal(request)`).
  - **GitHub Pages Static Mode** (`NEXT_PUBLIC_STATIC_EXPORT=1`, `isStaticMode()`): 100% browser-local execution using IndexedDB (`physiodoc-assets.zip` templates/catalog/logo), `sessionStorage`/`localStorage` settings, and pure `Uint8Array` DOCX/ZIP generation (`src/lib/docx/progress-core.ts`, `src/lib/exercise/assemble.ts`, `src/lib/client/service.ts`).
- **Communication Preference**: Reply concisely in Cantonese / Traditional Chinese matching the clinician's style.

## Required Verification Before Pushing

Run all four checks before committing/pushing:
1. `npx tsc --noEmit`
2. `npm run lint`
3. `npm test` (Vitest)
4. `NEXT_PUBLIC_BASE_PATH="/physiodoc" npm run build:pages` (in Windows PowerShell: `$env:NEXT_PUBLIC_BASE_PATH="/physiodoc"; npm.cmd run build:pages`)

> Note for Windows PowerShell 5.1: use `npm.cmd` / `npx.cmd` and `;` instead of `&&`.

## Strict Privacy & Security Rules

- **NEVER commit patient data or secrets**: `local-data/`, `data/local/`, `raw-corpus/`, `raw-templates/`, `.env*`, `physiodoc-assets.zip`, and `paired-cases.json` must stay gitignored. All tests must use strictly fictional data.
- **PII Masking**: All text sent to external AI APIs (`draftProgress`, `planExerciseSheet`) and offline clipboard prompts (`buildClipboardPromptForCases`) must pass through `summariseMask` to mask patient names, HKIDs, phones, case numbers, and addresses.
- **Outbound HTTPS Only**: Remote `xaiBaseUrl` and Google Calendar/Tasks bridge URLs must enforce `https://` (only `localhost` / `127.0.0.1` allowed over `http://`).
- **Shared-PC Privacy**: Multi-case workspace drafts persist in `sessionStorage` (clears on browser close, survives F5 refresh). Both `重置目前表單` and `清空清單` must purge cleared cases from `sessionsById`, `sessionsByIdRef`, and storage.
- **DOCX Safety**: Exported filenames pass through `sanitizeDocxFilenameSegment`, template values neutralize `{{` / `}}`, and asset ZIP imports enforce entry-count (500) and uncompressed-size (250 MB) limits.

## Non-Negotiable Product & Clinical Rules

1. **NEVER re-add Discharge document upload, PDF parsing, or OCR** unless the user explicitly asks.
2. **Intentional Filename Spelling**: Keep `Exercsie` in exercise sheet filenames (`[編號] [姓名] Exercsie [DD.MM.YYYY].docx`).
3. **`C/O` (Chief Complaint)**: ~90% of HBT cases use `LL weakness` only. Whenever lower limb weakness / deconditioning applies, output ONLY `LL weakness` with no extra qualifiers, clauses, pain scores (VAS/NPRS belong in `Pain`), or psychosocial concerns.
4. **`ROM` / `AROM` / `PROM`**: The ROM card supports a 3-way `ROM | AROM | PROM` heading toggle; single-case AI, batch AI, Word `.docx` export, and plain-text copy must all preserve the chosen heading without duplicating prefixes.
5. **`Power`**: MMT grades only. Preserve the bilateral 6-joint **Stroke Power Picker** (`src/components/workspace/stroke-power-picker.tsx`, `src/lib/workspace/stroke-power.ts`) and Word `<w:tab/>` column-aligned multi-line export.
6. **`Bed mobility` & `Transfer`**:
   - Forbid vague adjectives (`difficult`, `poor`, `hard`, `weak`, `slow`, `need help`); require `independent` or explicit assist grade (`SBA`, `CGA`, `1 mild A`, `1 mod A`, etc.) or `[待確認: ...]`.
   - Default (~90%): unpack shorthand (`Bed mobility independent`, `Transfer independent`, etc.) into child sub-items (`Turning`, `Bridging`; `Lying<> Sitting`, `Bed<> Chair`, `Sitting<>Standing`) and leave parent headers blank; preserve manual parent override (~10%) on blur.
7. **`Walking`**: Pure topic header above `Indoor` and `Outdoor` (no MC options, no input box, never counted as pending). Any direct `Walking` text unpacks into `Indoor`.
8. **`Standing balance` (Frame / Rollator Rule)**: Whenever `Walking` / `Indoor` / `Outdoor` uses a `frame`, `walking frame`, or `rollator` (`助行架`), `Standing balance (Static)` and `Standing balance (Dynamic)` must be `poor`.
9. **`EMS` Warning**: Keep non-blocking warnings when `EMS` is blank (scorer highlight, footer notice, export confirm dialog, batch validation).
10. **`HBT refused`**: Skip exercise sheet generation/loading when HBT is refused.
11. **Exercise Sheet Features**:
    - `坐 <> 站` must stay split into two single-image options: `坐 <> 站` (unaided cartoon) and `坐 <> 站 (助行架借力)` (high-res walking-frame photo for weaker patients, `src/lib/exercise/dedupe.ts`).
    - Keep blank/custom free-text exercise rows (`custom:` prefix), per-card inline description editing (`改說明`), equipment selector (band color / sandbag weight), and the `注意事項` custom remark input (flows into Word `備註：`).
    - Remarks never show `患側未指定` and only include affected side for unilateral conditions (stroke, fracture, post-op, etc.).

