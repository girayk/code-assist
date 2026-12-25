import { satisfies, valid, validRange } from "semver";
import ts from "typescript";
import { parseAllDocuments } from "yaml";

type Row = Record<string, unknown>;
const row = (value: unknown): Row | undefined =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Row)
    : undefined;

const UNSUPPORTED_PROTOCOL =
  /^(?:npm|workspace|patch|portal|link|file|git|github|http|https|catalog|exec|jsr):/i;

function plainRange(requested: string | undefined) {
  return (
    typeof requested === "string" &&
    requested.length > 0 &&
    !UNSUPPORTED_PROTOCOL.test(requested)
  );
}

// A tag such as "latest" names no range. The lock file alone says which release
// it stands for.
export const accepts = (release: string, requested: string) =>
  satisfies(release, requested) ||
  (/^[a-z][\w.-]*$/i.test(requested) && validRange(requested) === null);

// The range behind `catalog:` or `catalog:<name>`. Without a name it is the
// catalog "default".
export function catalogEntry(
  requested: string,
  one: unknown,
  many: unknown,
  dependency: string,
): unknown {
  const name = requested.slice("catalog:".length).trim() || "default";
  const named = row(many);
  const group = [
    name === "default" ? row(one) : undefined,
    named && Object.hasOwn(named, name) ? row(named[name]) : undefined,
  ].find((g) => g && Object.hasOwn(g, dependency));
  return group?.[dependency];
}

function splitDescriptors(header: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: string | null = null;
  for (let i = 0; i < header.length; i++) {
    const ch = header[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ",") {
      const trimmed = cur.trim();
      if (trimmed) out.push(trimmed);
      cur = "";
    } else {
      cur += ch;
    }
  }
  const trimmed = cur.trim();
  if (trimmed) out.push(trimmed);
  return out;
}

function unquote(value: string): string | undefined {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2)
    return trimmed.slice(1, -1);
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
    return trimmed.slice(1, -1);
  return trimmed || undefined;
}

// The text is no lock file at all, for example because of conflict markers. A
// reader returns undefined for a readable lock file that it does not support.
export class LockError extends Error {}

// Package managers write keys that are longer than the YAML standard allows, and
// they read them again.
export const unreadableYaml = (docs: { errors: { code: string }[] }[]) =>
  docs.some((d) => d.errors.some((e) => e.code !== "KEY_OVER_1024_CHARS"));

export type YarnLock =
  | { kind: "classic"; entries: Map<string, { version: string; resolved?: string }[]> }
  | { kind: "berry"; doc: Row };

export function yarnLock(text: string): YarnLock | undefined {
  if (/^# yarn lockfile v1\b/m.test(text)) {
    const entries = new Map<string, { version: string; resolved?: string }[]>();
    let currentKeys: string[] = [];
    let currentVersion: string | undefined;
    let currentResolved: string | undefined;
    const flush = () => {
      if (currentKeys.length && currentVersion) {
        for (const key of currentKeys) {
          const list = entries.get(key) ?? [];
          list.push({ version: currentVersion, resolved: currentResolved });
          entries.set(key, list);
        }
      }
      currentKeys = [];
      currentVersion = undefined;
      currentResolved = undefined;
    };
    for (const rawLine of text.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      if (!rawLine.startsWith(" ") && !rawLine.startsWith("\t")) {
        flush();
        if (!trimmed.endsWith(":")) throw new LockError(trimmed);
        currentKeys = splitDescriptors(trimmed.slice(0, -1));
        continue;
      }
      if (!currentKeys.length) continue;
      if (trimmed.startsWith("version "))
        currentVersion = unquote(trimmed.slice("version ".length));
      else if (trimmed.startsWith("resolved "))
        currentResolved = unquote(trimmed.slice("resolved ".length));
    }
    flush();
    return { kind: "classic", entries };
  }
  try {
    const docs = parseAllDocuments(text, {
      stringKeys: true,
      prettyErrors: false,
    });
    if (unreadableYaml(docs)) throw new LockError("yarn.lock");
    if (docs.length !== 1 || docs[0].warnings.length) return undefined;
    const doc = row(docs[0].toJS({ maxAliasCount: 0 }));
    if (!doc || !row(doc.__metadata)) return undefined;
    return { kind: "berry", doc };
  } catch (e) {
    if (e instanceof LockError) throw e;
    return undefined;
  }
}

// "packages/*" and "packages/**", as in the field "workspaces". Other pattern
// characters match nothing.
function matchesPattern(pattern: string[], parts: string[]): boolean {
  if (!pattern.length) return !parts.length;
  const [head, ...rest] = pattern;
  if (head === "**")
    return (
      matchesPattern(rest, parts) ||
      (parts.length > 0 && matchesPattern(pattern, parts.slice(1)))
    );
  if (!parts.length || /[?[\]{}()!+@]/.test(head.replace(/^@/, "")))
    return false;
  const [first, ...others] = head.split("*");
  let at = first.length;
  if (!parts[0].startsWith(first)) return false;
  for (const [i, piece] of others.entries()) {
    const found =
      i === others.length - 1
        ? parts[0].length - piece.length
        : parts[0].indexOf(piece, at);
    if (found < at || !parts[0].startsWith(piece, found)) return false;
    at = found + piece.length;
  }
  return at === parts[0].length && matchesPattern(rest, parts.slice(1));
}
function workspaceListed(rootManifest: Row | undefined, workspace: string) {
  if (!rootManifest) return false;
  const ws = rootManifest.workspaces;
  const list = Array.isArray(ws)
    ? ws
    : Array.isArray(row(ws)?.packages)
      ? (row(ws)!.packages as unknown[])
      : [];
  const listed = (negated: boolean) =>
    list.some(
      (item) =>
        typeof item === "string" &&
        item.startsWith("!") === negated &&
        matchesPattern(
          item
            .replace(/^!/, "")
            .replace(/^\.\//, "")
            .replace(/\/+$/, "")
            .split("/"),
          workspace.split("/"),
        ),
    );
  return listed(false) && !listed(true);
}

// A package can name a dependency twice, as a peer and as a dev dependency.
function rangesIn(obj: Row, dependency: string): unknown[] {
  return [
    "dependencies",
    "peerDependencies",
    "devDependencies",
    "optionalDependencies",
  ].flatMap((field) => {
    const section = row(obj[field]);
    return section && Object.hasOwn(section, dependency)
      ? [section[dependency]]
      : [];
  });
}

export function yarnRelease(
  lock: YarnLock | undefined,
  workspace: string,
  dependency: string,
  requested: string | undefined,
  rootManifest?: Row,
): string | undefined {
  if (!lock || !plainRange(requested)) return undefined;
  const range = requested!;
  if (lock.kind === "classic") {
    if (workspace && !workspaceListed(rootManifest, workspace))
      return undefined;
    const matches = lock.entries.get(`${dependency}@${range}`);
    if (!matches?.length) return undefined;
    const versions = new Set<string>();
    for (const item of matches) {
      if (item.resolved && !/^https:\/\//i.test(item.resolved)) return undefined;
      if (valid(item.version) !== item.version) return undefined;
      if (!accepts(item.version, range)) return undefined;
      versions.add(item.version);
    }
    return versions.size === 1 ? [...versions][0] : undefined;
  }

  // Yarn Berry (v2+)
  if (workspace) {
    let foundWorkspace = false;
    for (const [key, value] of Object.entries(lock.doc)) {
      if (key === "__metadata") continue;
      const rec = row(value);
      const resolution = typeof rec?.resolution === "string" ? rec.resolution : "";
      if (resolution.endsWith(`@workspace:${workspace}`)) {
        const ranges = rangesIn(rec!, dependency);
        if (
          ranges.length &&
          !ranges.some((r) => r === range || r === `npm:${range}`)
        )
          return undefined;
        foundWorkspace = true;
        break;
      }
    }
    if (!foundWorkspace) return undefined;
  }

  const targets = new Set([`${dependency}@npm:${range}`, `${dependency}@${range}`]);
  const versions = new Set<string>();
  for (const [key, value] of Object.entries(lock.doc)) {
    if (key === "__metadata") continue;
    const descriptors = splitDescriptors(key);
    if (!descriptors.some((d) => targets.has(d))) continue;
    const rec = row(value);
    const ver = typeof rec?.version === "string" ? rec.version : undefined;
    const res = typeof rec?.resolution === "string" ? rec.resolution : undefined;
    if (!ver || valid(ver) !== ver) return undefined;
    if (res !== `${dependency}@npm:${ver}`) return undefined;
    if (!accepts(ver, range)) return undefined;
    versions.add(ver);
  }
  return versions.size === 1 ? [...versions][0] : undefined;
}

export type BunLock = {
  workspaces: Row;
  packages: Row;
  catalog?: unknown;
  catalogs?: unknown;
};

export function bunLock(text: string): BunLock | undefined {
  const parsed = ts.parseConfigFileTextToJson("bun.lock", text);
  if (parsed.error) throw new LockError("bun.lock");
  const doc = row(parsed.config);
  if (!doc) return undefined;
  // Version 2 checks more when Bun reads it, and version 3 adds overrides for one
  // parent. The workspaces and packages are written the same way.
  if (![0, 1, 2, 3].includes(doc.lockfileVersion as number)) return undefined;
  const workspaces = row(doc.workspaces);
  const packages = row(doc.packages);
  if (!workspaces || !packages) return undefined;
  return { workspaces, packages, catalog: doc.catalog, catalogs: doc.catalogs };
}

export function bunRelease(
  lock: BunLock | undefined,
  workspace: string,
  dependency: string,
  requested: string | undefined,
): string | undefined {
  if (!lock || !requested) return undefined;
  const importer = row(lock.workspaces[workspace]);
  if (!importer || !rangesIn(importer, dependency).includes(requested))
    return undefined;
  const range = requested.startsWith("catalog:")
    ? catalogEntry(requested, lock.catalog, lock.catalogs, dependency)
    : requested;
  if (typeof range !== "string" || !plainRange(range)) return undefined;

  // A release that is not shared is listed below the name of the workspace.
  const own = `${String(importer.name)}/${dependency}`;
  const tuple =
    workspace && Object.hasOwn(lock.packages, own)
      ? lock.packages[own]
      : Object.hasOwn(lock.packages, dependency)
        ? lock.packages[dependency]
        : undefined;
  if (!Array.isArray(tuple) || typeof tuple[0] !== "string") return undefined;
  const spec = tuple[0];
  if (!spec.startsWith(`${dependency}@`)) return undefined;
  const ver = spec.slice(dependency.length + 1);
  if (UNSUPPORTED_PROTOCOL.test(ver)) return undefined;
  if (valid(ver) !== ver) return undefined;
  if (!accepts(ver, range)) return undefined;
  return ver;
}
