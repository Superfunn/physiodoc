export const MMT_GRADES = [
  "5",
  "4+",
  "4",
  "4-",
  "3+",
  "3",
  "3-",
  "2+",
  "2",
  "2-",
  "1+",
  "1",
  "0",
] as const;

export type StrokePowerTriplet = [string, string, string];

export type StrokePowerGrid = {
  rUl: StrokePowerTriplet;
  lUl: StrokePowerTriplet;
  rLl: StrokePowerTriplet;
  lLl: StrokePowerTriplet;
};

export function emptyStrokePowerGrid(): StrokePowerGrid {
  return {
    rUl: ["", "", ""],
    lUl: ["", "", ""],
    rLl: ["", "", ""],
    lLl: ["", "", ""],
  };
}

function formatTriplet(triplet: StrokePowerTriplet): string {
  return triplet.map((g) => g.trim() || "-").join("/");
}

function padColumn(left: string, width = 14): string {
  const gap = Math.max(4, width - left.length);
  return `${left}${" ".repeat(gap)}`;
}

export function isStrokePowerGridEmpty(grid: StrokePowerGrid): boolean {
  return [...grid.rUl, ...grid.lUl, ...grid.rLl, ...grid.lLl].every((v) => !v.trim());
}

/**
 * Formats a bilateral 6-joint stroke MMT grid into the standard HK PT 3-line layout:
 *   R             L
 *   4/3/3         4/3/3
 *   3/3/3+        3/3+/3
 */
export function formatStrokePowerText(grid: StrokePowerGrid): string {
  if (isStrokePowerGridEmpty(grid)) return "";
  const header = `${padColumn("R")}L`;
  const ulLine = `${padColumn(formatTriplet(grid.rUl))}${formatTriplet(grid.lUl)}`;
  const llLine = `${padColumn(formatTriplet(grid.rLl))}${formatTriplet(grid.lLl)}`;
  return `${header}\n${ulLine}\n${llLine}`;
}

function parseTriplet(token: string): StrokePowerTriplet | null {
  const parts = token
    .trim()
    .split("/")
    .map((p) => p.trim());
  if (parts.length !== 3) return null;
  const normalized = parts.map((p) => (p === "-" ? "" : p));
  const valid = normalized.every((p) => p === "" || /^[0-5][+-]?$/.test(p));
  if (!valid) return null;
  return [normalized[0], normalized[1], normalized[2]];
}

export function parseStrokePowerText(raw: string): StrokePowerGrid | null {
  const lines = raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 3) return null;

  // Allow optional leading "Power:" line
  const startIdx = /^power\s*[:：]?$/i.test(lines[0]) ? 1 : 0;
  if (lines.length - startIdx < 3) return null;

  const headerParts = lines[startIdx].split(/\s+/);
  if (
    headerParts.length !== 2 ||
    !/^r(?:t)?$/i.test(headerParts[0]) ||
    !/^l(?:t)?$/i.test(headerParts[1])
  ) {
    return null;
  }

  const ulParts = lines[startIdx + 1].split(/\s+/);
  const llParts = lines[startIdx + 2].split(/\s+/);
  if (ulParts.length !== 2 || llParts.length !== 2) return null;

  const rUl = parseTriplet(ulParts[0]);
  const lUl = parseTriplet(ulParts[1]);
  const rLl = parseTriplet(llParts[0]);
  const lLl = parseTriplet(llParts[1]);
  if (!rUl || !lUl || !rLl || !lLl) return null;

  return { rUl, lUl, rLl, lLl };
}

export function isStrokePowerFormat(raw: string): boolean {
  return parseStrokePowerText(raw) !== null;
}
