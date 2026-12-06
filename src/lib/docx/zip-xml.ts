import { inflateRawSync } from "node:zlib";
import {
  addStandardWordPackageParts,
  classifyReadError,
  generateCleanDocxBuffer,
  readPackagePartCore,
  readZipEntryCore,
  summarizeFailures,
} from "@/lib/docx/zip-xml-core";
import type { BinaryBytes } from "@/lib/docx/bytes";

export { addStandardWordPackageParts, classifyReadError, generateCleanDocxBuffer, summarizeFailures };

export function readPackagePart(bytes: BinaryBytes, part: string): string | null {
  return readPackagePartCore(bytes, part, (slice) => inflateRawSync(slice));
}

export function readZipEntry(bytes: BinaryBytes, part: string): Buffer | null {
  return readZipEntryCore(bytes, part, (slice) => inflateRawSync(slice));
}
