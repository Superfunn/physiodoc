import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { readLocalConfig } from "@/lib/config";
import { readOptionalProgressLogo } from "@/lib/docx/progress";
import { assembleExerciseDocx } from "@/lib/exercise/assemble";
import type { EquipmentSelection } from "@/lib/exercise/equipment";
import { isCustomExerciseBlockId, type ExerciseCatalog, type ExercisePrescription } from "@/lib/exercise/types";
import { guardLocal } from "@/lib/http/local-request";
import { exportCaseFiles, type ExportField } from "@/lib/workspace/export-case";
import type { CaseFacts } from "@/lib/workspace/facts";
import { loadConfig, readTemplate, skillState } from "@/lib/workspace/store";

export async function POST(request: Request) {
  const denied = guardLocal(request);
  if (denied) return denied;
  const body = (await request.json()) as {
    facts?: CaseFacts;
    fields?: ExportField[];
    templateFile?: string | null;
    exerciseItems?: Array<{ name: string; dose: string }>;
    exerciseBlocks?: ExercisePrescription[];
    equipment?: EquipmentSelection;
    customRemark?: string;
    phone?: string;
    acknowledgeConflict?: boolean;
    progressOnly?: boolean;
  };
  if (!body.facts || !Array.isArray(body.fields)) return Response.json({ error: "匯出資料不完整" }, { status: 400 });
  const config = readLocalConfig(JSON.stringify(await loadConfig()));
  const skill = await skillState();
  const blockItems = body.progressOnly ? [] : (body.exerciseBlocks ?? []);
  const assembled = blockItems.length > 0 ? await assembleBlocks(blockItems, body.equipment) : null;
  if (blockItems.length > 0 && !assembled) {
    return Response.json({ error: "動作目錄未能組成運動紙。Progress 可以先下載。" }, { status: 422 });
  }
  const template = body.progressOnly || assembled || !body.templateFile ? null : await readTemplate(body.templateFile);
  if (!body.progressOnly && !assembled && body.templateFile && !template) {
    return Response.json({ error: "找不到所選運動母版" }, { status: 404 });
  }
  const result = exportCaseFiles({
    facts: body.facts,
    fields: body.fields,
    config,
    skillMarkdown: skill.markdown,
    logoBytes: readOptionalProgressLogo(),
    template: assembled ?? template?.bytes ?? null,
    exerciseItems: assembled ? undefined : body.exerciseItems,
    equipment: body.equipment,
    customRemark: body.customRemark,
    meta: assembled ? null : (template?.meta ?? null),
    phone: body.phone,
    acknowledgeConflict: body.acknowledgeConflict,
    progressOnly: body.progressOnly,
  });
  if (!result.ok) return Response.json(result, { status: 409 });
  return Response.json({
    ok: true,
    files: result.files.map((file) => ({ filename: file.filename, base64: file.bytes.toString("base64") })),
  });
}

async function assembleBlocks(items: ExercisePrescription[], equipment?: EquipmentSelection): Promise<Buffer | null> {
  if (items.length === 0) return null;
  const catalogItems = items.filter((item) => !isCustomExerciseBlockId(item.blockId));
  if (catalogItems.length === 0) {
    return assembleExerciseDocx({ templates: [], blocks: [], items, equipment });
  }
  let catalog: ExerciseCatalog;
  try {
    catalog = JSON.parse(await readFile(path.join(process.cwd(), "data", "local", "exercise-catalog.json"), "utf8")) as ExerciseCatalog;
  } catch {
    return null;
  }
  const dir = path.join(process.cwd(), "local-data", "templates");
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch {
    return null;
  }
  const needed = new Set(
    catalogItems.flatMap((item) =>
      catalog.blocks.filter((block) => block.blockId === item.blockId).map((block) => block.sourceTemplate),
    ),
  );
  const templates = [];
  for (const name of names) {
    if (!needed.has(name)) continue;
    templates.push({ fileName: name, bytes: await readFile(path.join(dir, name)) });
  }
  if (templates.length === 0) return null;
  return assembleExerciseDocx({ templates, blocks: catalog.blocks, items, equipment });
}
