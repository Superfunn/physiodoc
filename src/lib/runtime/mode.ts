export function isStaticMode(): boolean {
  return process.env.NEXT_PUBLIC_STATIC_EXPORT === "1";
}

export function getBasePath(): string {
  const raw = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  if (!raw || raw === "/") return "";
  return raw.startsWith("/") ? raw.replace(/\/+$/, "") : `/${raw.replace(/\/+$/, "")}`;
}

export function withBasePath(relativePath: string): string {
  const normalized = relativePath.startsWith("/") ? relativePath : `/${relativePath}`;
  const base = getBasePath();
  return base ? `${base}${normalized}` : normalized;
}
