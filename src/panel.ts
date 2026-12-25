import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_CANONICAL_VERBS,
  DEFAULT_FORBIDDEN_VERBS,
  DEFAULT_PREPOSITIONS,
  parsePolicy,
  Policy,
  readPolicy,
  writePolicy,
} from "./policy";
import { draftPolicy } from "./standards";
import { readProjectMap, summarizeMapRecords } from "./map-store";
import {
  cacheRoot,
  DEFAULT_REGISTRY,
  isNewerRelease,
  isPackUpdateDue,
  readPacksLock,
  readPackUpdateStatus,
} from "./registry";
import { config } from "./workspace";

export type PanelFindingItem = {
  rule: string;
  file: string;
  line: number;
  message: string;
  enforce?: "ask" | "deny";
  advisory?: boolean;
};

export type PanelUnknownItem = {
  rule?: string;
  file?: string;
  line?: number;
  reason: string;
};

export type AnalyzeSnapshot = {
  at: string;
  blocking: PanelFindingItem[];
  advisory: PanelFindingItem[];
  policy: PanelFindingItem[];
  unknown: PanelUnknownItem[];
  totals: {
    blocking: number;
    advisory: number;
    policy: number;
    unknown: number;
  };
  map: {
    mode: "single" | "sharded";
    files: number;
    records: number;
  };
};

export type PanelEnforce = "off" | "ask" | "deny";

export type PanelPackItem = {
  name: string;
  dependency: string;
  version: string;
  active: boolean;
  rules: number;
  blocking: number;
  advisory: number;
  hasUpdate: boolean;
  packUrl: string;
  docsUrl: string;
  upstreamUrl?: string;
};

export type PanelDepItem = {
  name: string;
  version: string;
  pack?: string;
  active: boolean;
};

export type PanelState = {
  project: string;
  projectName: string;
  initialized: boolean;
  hasConfig: boolean;
  hasLock: boolean;
  hasPolicy: boolean;
  hasComposition: boolean;
  stack: string[];
  packsCount: number;
  packRelease?: string;
  signed: boolean;
  config: {
    enabled: boolean;
    documentation: boolean;
    autoSync: boolean;
    autoUpdateMap: boolean;
    autoUpdateHours: number;
    confirmShell: boolean;
    showUnknown: boolean;
  };
  packUpdate: {
    hasUpdate: boolean;
    lockedRelease?: string;
    latestRelease?: string;
    updatedPacks: string[];
    newPacks: string[];
    checkedAt?: string;
    due: boolean;
  };
  shardMode: "auto" | "sharded" | "single";
  standards: {
    naming: PanelEnforce;
    vocabulary: PanelEnforce;
    ownerReturn: PanelEnforce;
    rawSql: PanelEnforce;
    reuseHint: "off" | "ask";
    dtsContracts: PanelEnforce;
    composition: PanelEnforce;
  };
  ruleLists: {
    prepositions: string[];
    customVerbs: string[];
    nouns: string[];
    forbiddenVerbs: string[];
  };
  exemptions: {
    aliases: string[];
    rawSqlAllowIn: string[];
    repositories: string[];
    methods: string[];
  };
  map: {
    exists: boolean;
    mode: "single" | "sharded";
    files: number;
    records: number;
  };
  today: {
    guidesRead: number;
    blocks: number;
    lastBlockRule: string;
  };
  packs: PanelPackItem[];
  projectDeps: PanelDepItem[];
  lastAnalyze: AnalyzeSnapshot | null;
};

const GRANT_TTL_MS = 120_000;
const MAX_SNAPSHOT_ITEMS = 50;

function writeAtomicJson(filePath: string, data: unknown, mode = 0o644): void {
  const dir = path.dirname(filePath);
  const dirStat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!dirStat) fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
  else if (!dirStat.isDirectory()) throw Error("Invalid directory path: " + dir);
  const existing = fs.lstatSync(filePath, { throwIfNoEntry: false });
  if (existing && !existing.isFile())
    throw Error("Refusing to overwrite non-file path: " + filePath);
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const fd = fs.openSync(tmp, "wx", mode);
  let published = false;
  try {
    try {
      fs.writeFileSync(fd, JSON.stringify(data, null, 2) + "\n", "utf8");
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, filePath);
    published = true;
  } finally {
    if (!published) {
      try {
        fs.unlinkSync(tmp);
      } catch {}
    }
  }
}

function readRegularJson(filePath: string, maxBytes = 2 * 1024 * 1024): unknown {
  const st = fs.lstatSync(filePath, { throwIfNoEntry: false });
  if (!st || !st.isFile()) return undefined;
  const fd = fs.openSync(filePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.size > maxBytes) return undefined;
    return JSON.parse(fs.readFileSync(fd, "utf8"));
  } finally {
    fs.closeSync(fd);
  }
}

export function grantFilePath(dataDir: string): string {
  return path.join(dataDir, "grant.json");
}

export function writePanelGrant(dataDir: string, action: string): void {
  if (!dataDir) throw Error("Missing plugin data directory for grant");
  writeAtomicJson(grantFilePath(dataDir), { action, at: Date.now() }, 0o600);
}

export function consumePanelGrant(
  dataDir: string,
  expectedAction: string,
): boolean {
  if (!dataDir) return false;
  const file = grantFilePath(dataDir);
  let raw: unknown;
  try {
    raw = readRegularJson(file, 4096);
  } catch {
    return false;
  } finally {
    try {
      const st = fs.lstatSync(file, { throwIfNoEntry: false });
      if (st?.isFile()) fs.unlinkSync(file);
    } catch {}
  }
  if (!raw || typeof raw !== "object") return false;
  const obj = raw as { action?: unknown; command?: unknown; at?: unknown };
  const granted =
    typeof obj.action === "string"
      ? obj.action
      : typeof obj.command === "string"
        ? obj.command
        : undefined;
  if (granted !== expectedAction) return false;
  if (typeof obj.at !== "number" || !Number.isFinite(obj.at)) return false;
  const age = Date.now() - obj.at;
  return age >= -5_000 && age <= GRANT_TTL_MS;
}

function eventLogPath(dataDir: string | undefined, root: string): string {
  return dataDir
    ? path.join(dataDir, "events.jsonl")
    : path.join(root, ".code-assist", "state", "events.jsonl");
}

export function appendPanelEvent(
  dataDir: string | undefined,
  root: string,
  event: { type: "guide-read" | "block"; rule?: string; pack?: string },
): void {
  try {
    const file = eventLogPath(dataDir, root);
    const dir = path.dirname(file);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const st = fs.lstatSync(file, { throwIfNoEntry: false });
    if (st && !st.isFile()) return;
    const line =
      JSON.stringify({
        at: new Date().toISOString(),
        project: path.resolve(root),
        ...event,
      }) + "\n";
    fs.appendFileSync(file, line, { encoding: "utf8", mode: 0o600 });
  } catch {
    // Telemetry is strictly best-effort and must never fail hooks.
  }
}

export function readTodayStats(
  dataDir: string | undefined,
  root: string,
): { guidesRead: number; blocks: number; lastBlockRule: string } {
  const file = eventLogPath(dataDir, root);
  const project = path.resolve(root);
  const day = new Date().toISOString().slice(0, 10);
  let guidesRead = 0;
  let blocks = 0;
  let lastBlockRule = "";
  try {
    const st = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!st || !st.isFile() || st.size > 8 * 1024 * 1024) {
      return { guidesRead, blocks, lastBlockRule };
    }
    const text = fs.readFileSync(file, "utf8");
    for (const line of text.split("\n")) {
      if (!line || !line.includes(`"at":"${day}`)) continue;
      let parsed: {
        at?: string;
        project?: string;
        type?: string;
        rule?: string;
      };
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      if (!parsed.at?.startsWith(day) || parsed.project !== project) continue;
      if (parsed.type === "guide-read") guidesRead++;
      else if (parsed.type === "block") {
        blocks++;
        if (parsed.rule) lastBlockRule = parsed.rule;
      }
    }
  } catch {}
  return { guidesRead, blocks, lastBlockRule };
}

export function lastAnalyzePath(root: string): string {
  return path.join(root, ".code-assist", "state", "last-analyze.json");
}

const MAX_SNAPSHOT_MESSAGE_CHARS = 2000;

function clipSnapshotText(text: string, max = MAX_SNAPSHOT_MESSAGE_CHARS): string {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const ws = cut.lastIndexOf(" ");
  return (ws > max * 0.6 ? cut.slice(0, ws) : cut) + "…";
}

export function buildAnalyzeSnapshot(input: {
  findings: readonly {
    rule: string;
    file: string;
    line: number;
    message: string;
    advisory?: boolean;
  }[];
  policyFindings: readonly {
    rule: string;
    file: string;
    line: number;
    message: string;
    enforce: "ask" | "deny";
  }[];
  unknown: readonly {
    rules?: string[];
    file?: string;
    line?: number;
    reason: string;
  }[];
  map: {
    mode: "single" | "sharded";
    files: number;
    records: number;
  };
}): AnalyzeSnapshot {
  const blockingAll = input.findings
    .filter((f) => !f.advisory)
    .map((f) => ({
      rule: f.rule,
      file: f.file,
      line: f.line,
      message: clipSnapshotText(f.message),
    }));
  const advisoryAll = input.findings
    .filter((f) => Boolean(f.advisory))
    .map((f) => ({
      rule: f.rule,
      file: f.file,
      line: f.line,
      message: clipSnapshotText(f.message),
      advisory: true as const,
    }));
  const policyAll = input.policyFindings.map((f) => ({
    rule: f.rule,
    file: f.file,
    line: f.line,
    message: clipSnapshotText(f.message),
    enforce: f.enforce,
  }));
  const unknownAll = input.unknown.map((u) => ({
    ...(u.rules?.[0] ? { rule: u.rules[0] } : {}),
    ...(u.file ? { file: u.file } : {}),
    ...(u.line !== undefined ? { line: u.line } : {}),
    reason: clipSnapshotText(u.reason),
  }));
  return {
    at: new Date().toISOString(),
    blocking: blockingAll.slice(0, MAX_SNAPSHOT_ITEMS),
    advisory: advisoryAll.slice(0, MAX_SNAPSHOT_ITEMS),
    policy: policyAll.slice(0, MAX_SNAPSHOT_ITEMS),
    unknown: unknownAll.slice(0, MAX_SNAPSHOT_ITEMS),
    totals: {
      blocking: blockingAll.length,
      advisory: advisoryAll.length,
      policy: policyAll.length,
      unknown: unknownAll.length,
    },
    map: input.map,
  };
}

export function writeLastAnalyze(root: string, snap: AnalyzeSnapshot): void {
  try {
    writeAtomicJson(lastAnalyzePath(root), snap, 0o600);
  } catch {
    // Non-fatal cache write
  }
}

export function readLastAnalyze(root: string): AnalyzeSnapshot | null {
  try {
    const raw = readRegularJson(lastAnalyzePath(root));
    if (!raw || typeof raw !== "object") return null;
    const obj = raw as Partial<AnalyzeSnapshot>;
    if (typeof obj.at !== "string" || !obj.totals || !Array.isArray(obj.blocking))
      return null;
    return obj as AnalyzeSnapshot;
  } catch {
    return null;
  }
}

function deriveStackLabels(
  lockedPackDeps: readonly string[],
): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  const scopeCounts = new Map<string, number>();
  for (const dep of lockedPackDeps) {
    if (dep.startsWith("@") && dep.includes("/")) {
      const scope = dep.slice(0, dep.indexOf("/"));
      scopeCounts.set(scope, (scopeCounts.get(scope) ?? 0) + 1);
    }
  }
  for (const dep of [...lockedPackDeps].sort()) {
    let label = dep;
    if (dep.startsWith("@") && dep.includes("/")) {
      const scope = dep.slice(0, dep.indexOf("/"));
      if ((scopeCounts.get(scope) ?? 0) > 1) label = scope;
    }
    if (!seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  }
  return labels;
}

function recordPairsToStrings(rec: Record<string, string>): string[] {
  return Object.keys(rec)
    .sort()
    .map((k) => `${k}=${rec[k]}`);
}

function deriveUpstreamRepoUrl(rawPack: unknown): string | undefined {
  if (!rawPack || typeof rawPack !== "object") return undefined;
  const ev = (rawPack as { evidence?: unknown }).evidence;
  if (!Array.isArray(ev)) return undefined;
  for (const item of ev) {
    if (typeof item !== "string") continue;
    const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)(?:\/|$)/.exec(item);
    if (m) return `https://github.com/${m[1]}`;
  }
  return undefined;
}

function countRawPackRules(rawPack: unknown): {
  rules: number;
  blocking: number;
  advisory: number;
} {
  const seen = new Map<string, boolean>();
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const el of node) walk(el);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (
      typeof obj.id === "string" &&
      /^[A-Z][A-Z0-9-]*-\d+$/.test(obj.id) &&
      typeof obj.requirement === "string" &&
      typeof obj.source === "string"
    ) {
      if (!seen.has(obj.id)) seen.set(obj.id, Boolean(obj.advisory));
      return;
    }
    for (const v of Object.values(obj)) walk(v);
  };
  walk(rawPack);
  let blocking = 0;
  let advisory = 0;
  for (const isAdv of seen.values()) {
    if (isAdv) advisory++;
    else blocking++;
  }
  return { rules: seen.size, blocking, advisory };
}

function githubRepoFromRawUrl(rawUrl: string): string {
  const m =
    /^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\//.exec(rawUrl);
  return m
    ? `https://github.com/${m[1]}`
    : "https://github.com/girayk/code-assist-packs";
}

function collectPackCatalog(
  resolvedRoot: string,
  lock: ReturnType<typeof readPacksLock>,
  updatedSet: Set<string>,
  newSet: Set<string>,
): { packs: PanelPackItem[]; projectDeps: PanelDepItem[] } {
  const release = lock?.release ?? DEFAULT_REGISTRY.release;
  const repoUrl = githubRepoFromRawUrl(lock?.url ?? DEFAULT_REGISTRY.url);
  const releaseDir = path.join(cacheRoot(), release);
  const packsDir = path.join(releaseDir, "packs");
  const byName = new Map<string, PanelPackItem>();

  const loadMeta = (relPath: string) => {
    try {
      const raw = readRegularJson(path.join(packsDir, relPath, "pack.json"));
      if (!raw)
        return { rules: 0, blocking: 0, advisory: 0, upstreamUrl: undefined };
      const counts = countRawPackRules(raw);
      return { ...counts, upstreamUrl: deriveUpstreamRepoUrl(raw) };
    } catch {
      return { rules: 0, blocking: 0, advisory: 0, upstreamUrl: undefined };
    }
  };

  if (lock) {
    for (const [name, entry] of Object.entries(lock.packs)) {
      const meta = loadMeta(entry.path);
      byName.set(name, {
        name,
        dependency: entry.dependency,
        version: entry.version,
        active: true,
        rules: meta.rules,
        blocking: meta.blocking,
        advisory: meta.advisory,
        hasUpdate: updatedSet.has(name),
        packUrl: `${repoUrl}/tree/${release}/${entry.path}`,
        docsUrl: `${repoUrl}/blob/${release}/${entry.path}/docs/README.md`,
        ...(meta.upstreamUrl ? { upstreamUrl: meta.upstreamUrl } : {}),
      });
    }
  }

  try {
    const idxRaw = readRegularJson(path.join(releaseDir, "index.json"));
    const idxPacks = (idxRaw as { packs?: unknown } | undefined)?.packs;
    if (Array.isArray(idxPacks)) {
      for (const row of idxPacks) {
        if (!row || typeof row !== "object") continue;
        const e = row as {
          name?: unknown;
          dependency?: unknown;
          version?: unknown;
          path?: unknown;
        };
        if (
          typeof e.name !== "string" ||
          typeof e.dependency !== "string" ||
          typeof e.version !== "string" ||
          typeof e.path !== "string"
        )
          continue;
        if (byName.has(e.name)) continue;
        byName.set(e.name, {
          name: e.name,
          dependency: e.dependency,
          version: e.version,
          active: false,
          rules: 0,
          blocking: 0,
          advisory: 0,
          hasUpdate: newSet.has(e.name),
          packUrl: `${repoUrl}/tree/${release}/${e.path}`,
          docsUrl: `${repoUrl}/blob/${release}/${e.path}/docs/README.md`,
        });
      }
    }
  } catch {}

  const depToPack = new Map<string, string>();
  for (const p of byName.values()) {
    if (p.active) depToPack.set(p.dependency, p.name);
  }
  const depsMap = new Map<string, PanelDepItem>();
  const addPkgJson = (pkgPath: string) => {
    try {
      const raw = readRegularJson(pkgPath, 512 * 1024);
      if (!raw || typeof raw !== "object") return;
      const obj = raw as {
        dependencies?: Record<string, unknown>;
        devDependencies?: Record<string, unknown>;
      };
      for (const group of [obj.dependencies, obj.devDependencies]) {
        if (!group || typeof group !== "object") continue;
        for (const [dep, ver] of Object.entries(group)) {
          if (typeof ver !== "string") continue;
          const pack = depToPack.get(dep);
          const existing = depsMap.get(dep);
          if (!existing || (pack && !existing.active)) {
            depsMap.set(dep, {
              name: dep,
              version: ver.replace(/^[^0-9]*/, "") || ver,
              ...(pack ? { pack } : {}),
              active: Boolean(pack),
            });
          }
        }
      }
    } catch {}
  };
  addPkgJson(path.join(resolvedRoot, "package.json"));
  if (lock) {
    for (const consumer of Object.keys(lock.consumers)) {
      if (!consumer) continue;
      addPkgJson(path.join(resolvedRoot, consumer, "package.json"));
    }
  }

  const packs = [...byName.values()].sort(
    (a, b) =>
      Number(b.active) - Number(a.active) ||
      Number(b.hasUpdate) - Number(a.hasUpdate) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  const projectDeps = [...depsMap.values()].sort(
    (a, b) =>
      Number(b.active) - Number(a.active) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );
  return { packs, projectDeps };
}

export function readPanelState(
  root: string,
  dataDir?: string,
): PanelState {
  const resolved = path.resolve(root);
  const cfgPath = path.join(resolved, ".code-assist", "config.json");
  const hasConfig = Boolean(
    fs.lstatSync(cfgPath, { throwIfNoEntry: false })?.isFile(),
  );
  let parsedCfg: ReturnType<typeof config>;
  try {
    parsedCfg = config(resolved);
  } catch {
    parsedCfg = undefined;
  }
  const lock = (() => {
    try {
      return readPacksLock(resolved);
    } catch {
      return undefined;
    }
  })();
  const hasLock = Boolean(lock);
  const policy = (() => {
    try {
      return readPolicy(resolved);
    } catch {
      return undefined;
    }
  })();
  const hasPolicy = Boolean(policy);
  const hasComposition = Boolean(policy?.composition);

  const lockedDeps = lock
    ? Object.values(lock.packs)
        .map((p) => p.dependency)
        .filter((d): d is string => Boolean(d))
    : [];
  const stack = deriveStackLabels(lockedDeps);

  const loadedMap = (() => {
    try {
      return readProjectMap(resolved);
    } catch {
      return undefined;
    }
  })();
  const mapSummary = loadedMap
    ? {
        exists: true,
        mode: loadedMap.mode,
        files: Object.keys(loadedMap.files).length,
        records: summarizeMapRecords(loadedMap.map.records).total,
      }
    : { exists: false, mode: "single" as const, files: 0, records: 0 };

  const shardMode: "auto" | "sharded" | "single" =
    policy?.map?.sharded === true
      ? "sharded"
      : policy?.map?.sharded === false
        ? "single"
        : "auto";

  const autoUpdateHours = parsedCfg?.registry?.autoUpdateHours ?? 0;
  const recorded = readPackUpdateStatus(resolved);
  // Earlier versions could record an older release as an update.
  const storedUpdate =
    recorded && lock && isNewerRelease(lock.release, recorded.latestRelease)
      ? null
      : recorded;
  const isDefaultRepo = Boolean(
    lock?.url.startsWith(
      "https://raw.githubusercontent.com/girayk/code-assist-packs/",
    ),
  );
  let packUpdate: PanelState["packUpdate"];
  if (!lock) {
    packUpdate = {
      hasUpdate: false,
      updatedPacks: [],
      newPacks: [],
      due: false,
    };
  } else if (storedUpdate && storedUpdate.lockedRelease === lock.release) {
    const newerBundled =
      isDefaultRepo &&
      isNewerRelease(DEFAULT_REGISTRY.release, lock.release) &&
      isNewerRelease(DEFAULT_REGISTRY.release, storedUpdate.latestRelease);
    packUpdate = {
      hasUpdate: storedUpdate.hasUpdate || newerBundled,
      lockedRelease: lock.release,
      latestRelease: newerBundled
        ? DEFAULT_REGISTRY.release
        : storedUpdate.latestRelease,
      updatedPacks: storedUpdate.updatedPacks,
      newPacks: storedUpdate.newPacks,
      checkedAt: storedUpdate.checkedAt,
      due: isPackUpdateDue(storedUpdate, autoUpdateHours),
    };
  } else {
    const newerBundled =
      isDefaultRepo && isNewerRelease(DEFAULT_REGISTRY.release, lock.release);
    packUpdate = {
      hasUpdate: newerBundled,
      lockedRelease: lock.release,
      latestRelease: newerBundled ? DEFAULT_REGISTRY.release : lock.release,
      updatedPacks: [],
      newPacks: [],
      due: isPackUpdateDue(null, autoUpdateHours),
    };
  }

  const { packs, projectDeps } = collectPackCatalog(
    resolved,
    lock,
    new Set(packUpdate.updatedPacks),
    new Set(packUpdate.newPacks),
  );

  return {
    project: resolved,
    projectName: path.basename(resolved) || resolved,
    initialized: hasConfig && (hasLock || Boolean(parsedCfg?.enabled)),
    hasConfig,
    hasLock,
    hasPolicy,
    hasComposition,
    stack,
    packsCount: lock ? Object.keys(lock.packs).length : 0,
    ...(lock?.release ? { packRelease: lock.release } : {}),
    signed: Boolean(lock?.signature || parsedCfg?.registry?.publicKey),
    config: {
      enabled: Boolean(parsedCfg?.enabled),
      documentation: parsedCfg ? parsedCfg.documentation : true,
      autoSync: Boolean(parsedCfg?.registry?.autoSync),
      autoUpdateMap: Boolean(parsedCfg?.autoUpdateMap),
      autoUpdateHours,
      confirmShell: Boolean(parsedCfg?.confirmShell),
      showUnknown: Boolean(parsedCfg?.showUnknown),
    },
    packUpdate,
    shardMode,
    standards: {
      naming: policy?.standards?.naming ?? "off",
      vocabulary: policy?.standards?.vocabulary ?? "off",
      ownerReturn: policy?.standards?.ownerReturn ?? "off",
      rawSql: policy?.rawSql?.enforce ?? "off",
      reuseHint: policy?.standards?.reuseHint ?? "off",
      dtsContracts: policy?.standards?.dtsContracts ?? "off",
      composition: policy?.composition?.enforce ?? "off",
    },
    ruleLists: {
      prepositions: policy?.verbs?.prepositions ?? [...DEFAULT_PREPOSITIONS],
      customVerbs: policy?.verbs?.custom ?? [],
      nouns: policy?.vocabulary?.nouns ?? [],
      forbiddenVerbs: recordPairsToStrings(
        policy?.verbs?.forbidden ?? DEFAULT_FORBIDDEN_VERBS,
      ),
    },
    exemptions: {
      aliases: recordPairsToStrings(policy?.vocabulary?.aliases ?? {}),
      rawSqlAllowIn: policy?.rawSql?.allowIn ?? [],
      repositories: policy?.exemptions?.repositories ?? [],
      methods: policy?.exemptions?.methods ?? [],
    },
    map: mapSummary,
    today: readTodayStats(dataDir, resolved),
    packs,
    projectDeps,
    lastAnalyze: readLastAnalyze(resolved),
  };
}

function readRawConfigObject(root: string): Record<string, unknown> {
  const cfgPath = path.join(root, ".code-assist", "config.json");
  const raw = readRegularJson(cfgPath);
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return { ...(raw as Record<string, unknown>) };
  }
  return { enabled: true, documentation: true };
}

function saveConfigObject(root: string, obj: Record<string, unknown>): void {
  const cfgPath = path.join(root, ".code-assist", "config.json");
  writeAtomicJson(cfgPath, obj);
  // Validate against strict schema immediately
  const validated = config(root);
  if (!validated) throw Error("Failed to validate updated config.json");
}

function loadOrCreatePolicy(root: string): Policy {
  const existing = readPolicy(root);
  if (existing) return existing;
  try {
    return draftPolicy(readProjectMap(root)?.map.records);
  } catch {
    return draftPolicy();
  }
}

function parsePair(raw: string): [string, string] {
  const idx = raw.indexOf("=");
  if (idx <= 0 || idx === raw.length - 1) {
    throw Error(`Expected "key=value" format, got "${raw}"`);
  }
  const left = raw.slice(0, idx).trim().toLowerCase();
  const right = raw.slice(idx + 1).trim().toLowerCase();
  if (!left || !right) throw Error(`Expected non-empty "key=value" pair`);
  return [left, right];
}

export type ListKey =
  | "prepositions"
  | "customVerbs"
  | "nouns"
  | "forbiddenVerbs"
  | "aliases"
  | "rawSqlAllowIn"
  | "exemptRepos"
  | "exemptMethods";

export function applyPanelMutation(
  root: string,
  action: string,
  args: readonly string[],
): string {
  if (action === "config") {
    const [key, rawVal] = args;
    const obj = readRawConfigObject(root);
    if (key === "autoUpdateHours") {
      const hours = Number(rawVal);
      if (![0, 1, 3, 6, 12, 24].includes(hours)) {
        throw Error("Expected 0, 1, 3, 6, 12, or 24");
      }
      const reg =
        obj.registry && typeof obj.registry === "object" && !Array.isArray(obj.registry)
          ? { ...(obj.registry as Record<string, unknown>) }
          : {};
      reg.autoUpdateHours = hours;
      obj.registry = reg;
      saveConfigObject(root, obj);
      return hours === 0
        ? "code-assist · automatic pack updates turned off."
        : `code-assist · automatic pack updates set to every ${hours}h.`;
    }
    if (rawVal !== "on" && rawVal !== "off") {
      throw Error("Expected on or off");
    }
    const boolVal = rawVal === "on";
    if (
      key === "enabled" ||
      key === "documentation" ||
      key === "autoUpdateMap" ||
      key === "confirmShell" ||
      key === "showUnknown"
    ) {
      obj[key] = boolVal;
    } else if (key === "autoSync") {
      const reg =
        obj.registry && typeof obj.registry === "object" && !Array.isArray(obj.registry)
          ? { ...(obj.registry as Record<string, unknown>) }
          : {};
      reg.autoSync = boolVal;
      obj.registry = reg;
    } else {
      throw Error("Unknown config key: " + key);
    }
    saveConfigObject(root, obj);
    return `code-assist · config.${key} set to ${rawVal}.`;
  }

  if (action === "policy-init") {
    const existing = readPolicy(root);
    if (existing) return "code-assist · .code-assist/policy.json already exists.";
    const created = loadOrCreatePolicy(root);
    writePolicy(root, created);
    return `code-assist · created .code-assist/policy.json (${created.vocabulary?.nouns.length ?? 0} nouns).`;
  }

  if (action === "map-shard") {
    const [mode] = args;
    if (mode !== "auto" && mode !== "sharded" && mode !== "single") {
      throw Error("Expected auto, sharded, or single");
    }
    const base = loadOrCreatePolicy(root);
    const nextMap = { ...(base.map ?? {}) };
    if (mode === "auto") delete nextMap.sharded;
    else nextMap.sharded = mode === "sharded";
    const next = parsePolicy({
      ...base,
      ...(Object.keys(nextMap).length ? { map: nextMap } : {}),
    });
    if (!Object.keys(nextMap).length) delete next.map;
    writePolicy(root, next);
    return `code-assist · map sharding set to ${mode}.`;
  }

  if (action === "enforce") {
    const [target, level] = args;
    if (level !== "off" && level !== "ask" && level !== "deny") {
      throw Error("Expected off, ask, or deny");
    }
    const base = loadOrCreatePolicy(root);
    let next: Policy;
    if (target === "rawSql") {
      next = parsePolicy({
        ...base,
        rawSql: { ...(base.rawSql ?? {}), enforce: level },
      });
    } else if (target === "composition") {
      if (!base.composition) {
        throw Error(
          "Composition stages and checks are not configured in .code-assist/policy.json yet.",
        );
      }
      next = parsePolicy({
        ...base,
        composition: { ...base.composition, enforce: level },
      });
    } else if (target === "reuseHint") {
      if (level === "deny") throw Error("reuseHint supports off or ask only");
      next = parsePolicy({
        ...base,
        standards: { ...(base.standards ?? {}), reuseHint: level },
      });
    } else if (
      target === "naming" ||
      target === "vocabulary" ||
      target === "ownerReturn" ||
      target === "dtsContracts"
    ) {
      next = parsePolicy({
        ...base,
        standards: { ...(base.standards ?? {}), [target]: level },
      });
    } else {
      throw Error("Unknown policy target: " + target);
    }
    writePolicy(root, next);
    return `code-assist · ${target} set to ${level}.`;
  }

  if (action === "list-add" || action === "list-remove" || action === "list-edit") {
    const listKey = args[0] as ListKey;
    const base = loadOrCreatePolicy(root);
    const verbs = {
      canonical: [...(base.verbs?.canonical ?? DEFAULT_CANONICAL_VERBS)],
      custom: [...(base.verbs?.custom ?? [])],
      forbidden: { ...(base.verbs?.forbidden ?? DEFAULT_FORBIDDEN_VERBS) },
      prepositions: [...(base.verbs?.prepositions ?? DEFAULT_PREPOSITIONS)],
    };
    const vocabulary = {
      nouns: [...(base.vocabulary?.nouns ?? [])],
      aliases: { ...(base.vocabulary?.aliases ?? {}) },
      irregularPlurals: { ...(base.vocabulary?.irregularPlurals ?? {}) },
      qualifiers: [...(base.vocabulary?.qualifiers ?? [])],
    };
    const rawSql = {
      enforce: base.rawSql?.enforce ?? ("off" as const),
      allowIn: [...(base.rawSql?.allowIn ?? [])],
      methods: [...(base.rawSql?.methods ?? [])],
      calls: [...(base.rawSql?.calls ?? [])],
    };
    const exemptions = {
      repositories: [...(base.exemptions?.repositories ?? [])],
      methods: [...(base.exemptions?.methods ?? [])],
    };

    const mutateArray = (
      arr: string[],
      normalize: (s: string) => string,
    ): string[] => {
      if (action === "list-add") {
        const val = normalize(args[1] ?? "");
        if (!val) throw Error("Value cannot be empty");
        return arr.includes(val) ? arr : [...arr, val];
      }
      if (action === "list-remove") {
        const idx = Number(args[1]);
        if (!Number.isInteger(idx) || idx < 0 || idx >= arr.length) {
          throw Error("Invalid index");
        }
        return arr.filter((_, i) => i !== idx);
      }
      const idx = Number(args[1]);
      const val = normalize(args[2] ?? "");
      if (!Number.isInteger(idx) || idx < 0 || idx >= arr.length) {
        throw Error("Invalid index");
      }
      if (!val) return arr.filter((_, i) => i !== idx);
      return arr.map((x, i) => (i === idx ? val : x));
    };

    const mutateMap = (rec: Record<string, string>): Record<string, string> => {
      const entries = recordPairsToStrings(rec);
      const next = { ...rec };
      if (action === "list-add") {
        const [k, v] = parsePair(args[1] ?? "");
        next[k] = v;
        return next;
      }
      const idx = Number(args[1]);
      if (!Number.isInteger(idx) || idx < 0 || idx >= entries.length) {
        throw Error("Invalid index");
      }
      const [oldK] = parsePair(entries[idx]);
      delete next[oldK];
      if (action === "list-edit") {
        const rawNew = (args[2] ?? "").trim();
        if (rawNew) {
          const [k, v] = parsePair(rawNew);
          next[k] = v;
        }
      }
      return next;
    };

    if (listKey === "prepositions") {
      verbs.prepositions = mutateArray(verbs.prepositions, (s) => s.trim());
    } else if (listKey === "customVerbs") {
      verbs.custom = mutateArray(verbs.custom, (s) => s.trim().toLowerCase()).sort();
    } else if (listKey === "nouns") {
      vocabulary.nouns = mutateArray(vocabulary.nouns, (s) => s.trim().toLowerCase()).sort();
    } else if (listKey === "forbiddenVerbs") {
      verbs.forbidden = mutateMap(verbs.forbidden);
    } else if (listKey === "aliases") {
      vocabulary.aliases = mutateMap(vocabulary.aliases);
    } else if (listKey === "rawSqlAllowIn") {
      rawSql.allowIn = mutateArray(rawSql.allowIn, (s) => s.trim());
    } else if (listKey === "exemptRepos") {
      exemptions.repositories = mutateArray(exemptions.repositories, (s) => s.trim());
    } else if (listKey === "exemptMethods") {
      exemptions.methods = mutateArray(exemptions.methods, (s) => s.trim());
    } else {
      throw Error("Unknown list key: " + listKey);
    }

    const next = parsePolicy({
      ...base,
      verbs,
      vocabulary,
      ...(base.rawSql || listKey === "rawSqlAllowIn" ? { rawSql } : {}),
      exemptions,
    });
    writePolicy(root, next);
    return `code-assist · updated ${listKey} in .code-assist/policy.json.`;
  }

  throw Error("Unknown panel action: " + action);
}

function anonymizeRelPath(rel: string | undefined): string {
  if (!rel) return "<file>";
  const norm = rel.replace(/\\/g, "/");
  const base = path.posix.basename(norm);
  const extMatch = /((?:\.(?:spec|test|e2e-spec|d))?\.[a-z0-9]+)$/i.exec(base);
  const suffix = extMatch ? extMatch[1] : "";
  if (/(?:^|\/)scripts\//i.test(norm)) return `scripts/<file>${suffix}`;
  if (/(?:^|\/)(?:test|tests|__tests__)\//i.test(norm))
    return `tests/<file>${suffix}`;
  return `<file>${suffix}`;
}

function sanitizeSnippetLine(line: string): string {
  const trimmed = line.trim();
  const redacted = trimmed.replace(
    /(['"`])((?:\\.|(?!\1).)*)\1/g,
    (full, q: string, body: string) => {
      if (
        body.length >= 24 ||
        /:\/\/|@|secret|token|password|passwd|apikey|api_key|bearer|private_key/i.test(
          body,
        )
      ) {
        return `${q}<redacted>${q}`;
      }
      return full;
    },
  );
  return redacted.length > 180 ? redacted.slice(0, 179) + "…" : redacted;
}

export function buildShareGapReport(
  root: string,
  input: { rule: string; file?: string; line?: number; reason: string },
): string {
  const rule = (input.rule || "UNKNOWN").slice(0, 80);
  const reason = (input.reason || "Unknown analysis gap").slice(0, 240);
  let snippet = "";
  const resolvedRoot = path.resolve(root);
  if (input.file && input.line && input.line > 0) {
    const abs = path.resolve(resolvedRoot, input.file);
    const inside =
      abs === resolvedRoot || abs.startsWith(resolvedRoot + path.sep);
    const base = path.basename(abs);
    if (inside && !/^\.env($|\.)/i.test(base) && !/\.env$/i.test(base)) {
      try {
        const st = fs.lstatSync(abs, { throwIfNoEntry: false });
        if (st?.isFile() && st.size <= 2 * 1024 * 1024) {
          const fd = fs.openSync(abs, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
          try {
            const text = fs.readFileSync(fd, "utf8");
            const lines = text.split(/\r?\n/);
            const rawLine = lines[input.line - 1];
            if (typeof rawLine === "string") {
              snippet = sanitizeSnippetLine(rawLine);
            }
          } finally {
            fs.closeSync(fd);
          }
        }
      } catch {
        // Ignore unreadable files and still emit rule + reason template.
      }
    }
  }
  const shape = anonymizeRelPath(input.file);
  const title = `Analysis gap: ${rule} — ${reason.slice(0, 60)}`;
  const bodyLines = [
    `**Rule:** \`${rule}\``,
    `**Reason:** ${reason}`,
    `**File shape:** \`${shape}\``,
    ...(snippet ? ["", "**Line (sanitized):**", "```ts", snippet, "```"] : []),
    "",
    "_Review and remove any proprietary identifiers before submitting._",
  ];
  const body = bodyLines.join("\n");
  const url =
    "https://github.com/girayk/code-assist-gaps/issues/new?" +
    `labels=${encodeURIComponent("analysis-gap")}` +
    `&title=${encodeURIComponent(title)}` +
    `&body=${encodeURIComponent(body)}`;
  return [
    "Nothing was sent automatically. Review this sanitized gap report and open the link to submit it on GitHub:",
    "",
    body,
    "",
    url,
  ].join("\n");
}
