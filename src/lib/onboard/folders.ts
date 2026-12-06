import { mkdir } from "node:fs/promises";
import path from "node:path";

export const DROP_FOLDERS = ["raw-corpus/progress", "raw-corpus/exercsie", "raw-templates", "local-data/templates"] as const;

export async function ensureDropFolders(root = process.cwd()): Promise<void> {
  for (const folder of DROP_FOLDERS) {
    await mkdir(path.join(root, folder), { recursive: true });
  }
}
