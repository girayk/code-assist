import path from "node:path";
import type { MapRecord, MethodRecord } from "../map-store";

export type RawSqlSuggestion = {
  container?: string;
  name: string;
  file: string;
  line: number;
};

function normalizeEntityKey(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function singularKey(key: string): string {
  if (key.endsWith("ies") && key.length > 3) return key.slice(0, -3) + "y";
  if (key.endsWith("s") && !key.endsWith("ss") && key.length > 2)
    return key.slice(0, -1);
  return key;
}

// "UserRepository" names "User", whatever the last word is.
const withoutLastWord = (name: string) =>
  name.replace(/(?<=.)[A-Z][a-z0-9]*$/, "");

function keysMatch(a: string, bKey: string, bSingular: string): boolean {
  if (!a || !bKey) return false;
  return a === bKey || a === bSingular || singularKey(a) === bSingular;
}

function suggestMethods(
  consumer: string,
  file: string,
  mapRecords: readonly MapRecord[] | undefined,
): RawSqlSuggestion[] {
  if (!mapRecords?.length) return [];
  const dir = path.posix.dirname(file);
  const rawBase = path.posix
    .basename(file)
    .replace(/\.[a-z0-9-]+$/i, "")
    .replace(/\.[a-z0-9-]+$/i, "");
  const baseKey = normalizeEntityKey(rawBase);
  const baseSingular = singularKey(baseKey);
  const repositories = mapRecords.filter(
    (r) => r.kind === "repository" && r.consumer === consumer,
  );
  const isRepoFile = repositories.some((r) => r.file === file);
  const isRepository = (m: MethodRecord) =>
    repositories.some(
      (r) =>
        r.kind === "repository" && r.file === m.file && r.name === m.container,
    );
  const candidates = mapRecords.filter(
    (r): r is MethodRecord =>
      r.kind === "method" &&
      r.consumer === consumer &&
      r.file !== file &&
      (!isRepoFile || isRepository(r)),
  );
  const scored = candidates.map((m) => {
    let score = 0;
    const ownerKey = m.owner ? normalizeEntityKey(m.owner) : "";
    const containerKey = m.container
      ? normalizeEntityKey(withoutLastWord(m.container))
      : "";
    if (keysMatch(ownerKey, baseKey, baseSingular)) {
      score += 5;
    }
    if (keysMatch(containerKey, baseKey, baseSingular)) {
      score += 4;
    }
    if (path.posix.dirname(m.file) === dir) score += 2;
    if (isRepository(m)) score += 1;
    return { m, score };
  });
  return scored
    .filter((x) => x.score >= 4)
    .sort(
      (a, b) =>
        b.score - a.score ||
        (a.m.name < b.m.name ? -1 : a.m.name > b.m.name ? 1 : 0),
    )
    .slice(0, 3)
    .map(({ m }) => ({
      ...(m.container ? { container: m.container } : {}),
      name: m.name,
      file: m.file,
      line: m.line,
    }));
}

export { suggestMethods };
