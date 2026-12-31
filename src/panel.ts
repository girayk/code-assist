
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
  DEFAULT_REGISTRY,
  isNewerRelease,
  isPackUpdateDue,
  readPacksLock,
  readRevisionLock,
  readPackUpdateStatus,
} from "./registry";
import { config } from "./workspace";
import {
  writeAtomicJson,
  readRegularJson,
  readTodayStats,
} from "./panel/files";
import { type AnalyzeSnapshot, readLastAnalyze } from "./panel/snapshot";
import {
  type PanelPackItem,
  type PanelDepItem,
  deriveStackLabels,
  collectPackCatalog,
} from "./panel/catalog";
export {
  grantFilePath,
  writePanelGrant,
  consumePanelGrant,
  appendPanelEvent,
  readTodayStats,
} from "./panel/files";
export {
  lastAnalyzePath,
  buildAnalyzeSnapshot,
  writeLastAnalyze,
  readLastAnalyze,
} from "./panel/snapshot";
export type {
  PanelFindingItem,
  PanelUnknownItem,
  AnalyzeSnapshot,
} from "./panel/snapshot";
export type { PanelPackItem, PanelDepItem } from "./panel/catalog";
export { buildShareGapReport } from "./panel/gap-report";

export type PanelEnforce = "off" | "ask" | "deny";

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

function recordPairsToStrings(rec: Record<string, string>): string[] {
  return Object.keys(rec)
    .sort()
    .map((k) => `${k}=${rec[k]}`);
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
      return readRevisionLock(resolved) ?? readPacksLock(resolved);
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
    lock?.lockVersion === 1 && lock.url.startsWith(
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
    parsedCfg?.registry?.publicKey,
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
  if (action === "rule") throw Error("Rule preferences are read-only");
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
