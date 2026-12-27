import fs from "node:fs";
import path from "node:path";
import ignore from "ignore";
import { z } from "zod";
import { compositionPolicySchema } from "./composition/schema";

const enforceLevel = z.enum(["off", "ask", "deny"]);

export const DEFAULT_CANONICAL_VERBS = [
  "create",
  "get",
  "list",
  "update",
  "delete",
  "count",
  "exists",
];

export const DEFAULT_FORBIDDEN_VERBS: Record<string, string> = {
  new: "create",
  insert: "create",
  add: "create",
  make: "create",
  fetch: "get",
  load: "get",
  read: "get",
  retrieve: "get",
  put: "update",
  edit: "update",
  modify: "update",
  patch: "update",
  remove: "delete",
  destroy: "delete",
};

export const DEFAULT_PREPOSITIONS = [
  "By",
  "With",
  "Without",
  "In",
  "On",
  "Of",
  "For",
  "From",
  "To",
];

const rawSqlSchema = z
  .object({
    enforce: enforceLevel.default("off"),
    allowIn: z.array(z.string().min(1)).max(128).default([]),
    methods: z.array(z.string().min(1)).max(32).default([]),
    calls: z.array(z.string().min(1)).max(32).default([]),
  })
  .strict();

const standardsSchema = z
  .object({
    ownerReturn: enforceLevel.default("off"),
    vocabulary: enforceLevel.default("off"),
    naming: enforceLevel.default("off"),
    reuseHint: z.enum(["off", "ask"]).default("off"),
    dtsContracts: enforceLevel.default("off"),
  })
  .strict();

const vocabularySchema = z
  .object({
    nouns: z.array(z.string().min(1)).max(2000).default([]),
    aliases: z.record(z.string().min(1), z.string().min(1)).default({}),
    irregularPlurals: z.record(z.string().min(1), z.string().min(1)).default({}),
    qualifiers: z.array(z.string().min(1)).max(200).default([]),
  })
  .strict();

const verbsSchema = z
  .object({
    canonical: z.array(z.string().min(1)).max(64).default(DEFAULT_CANONICAL_VERBS),
    custom: z.array(z.string().min(1)).max(256).default([]),
    forbidden: z
      .record(z.string().min(1), z.string().min(1))
      .default(DEFAULT_FORBIDDEN_VERBS),
    prepositions: z.array(z.string().min(1)).max(64).default(DEFAULT_PREPOSITIONS),
  })
  .strict();

const exemptionsSchema = z
  .object({
    repositories: z.array(z.string().min(1)).max(256).default([]),
    methods: z.array(z.string().min(1)).max(512).default([]),
  })
  .strict();

// "function", or the last word of the class names that the standards apply to.
// "repository" also covers the classes that the project map records as one.
const containerWords = z
  .array(z.string().regex(/^[A-Za-z][A-Za-z0-9]*$/).max(64))
  .max(32)
  .default([]);
const scopeSchema = z
  .object({ naming: containerWords, vocabulary: containerWords })
  .strict();

const mapConfigSchema = z
  .object({
    entityFileSuffixes: z.array(z.string().min(1)).max(32).optional(),
    repositorySuffixes: z.array(z.string().min(1)).max(32).optional(),
    entitySuffixes: z.array(z.string().min(1)).max(32).optional(),
    listKeys: z.array(z.string().min(1)).max(32).optional(),
    typeWrappers: z.array(z.string().min(1)).max(64).optional(),
    sharded: z.boolean().optional(),
    shardThreshold: z.number().int().min(1).max(1_000_000).optional(),
  })
  .strict();

export type MapConfig = z.infer<typeof mapConfigSchema>;

const policySchema = z
  .object({
    version: z.literal(1),
    map: mapConfigSchema.optional(),
    rawSql: rawSqlSchema.optional(),
    standards: standardsSchema.optional(),
    vocabulary: vocabularySchema.optional(),
    verbs: verbsSchema.optional(),
    exemptions: exemptionsSchema.optional(),
    scope: scopeSchema.optional(),
    composition: compositionPolicySchema.optional(),
  })
  .strict();

export type Policy = z.infer<typeof policySchema>;

export function parsePolicy(input: unknown): Policy {
  return policySchema.parse(input);
}

export function defaultPolicyPath(root: string): string {
  return path.join(root, ".code-assist", "policy.json");
}

export function readPolicy(
  root: string,
  filePath = defaultPolicyPath(root),
): Policy | undefined {
  const st = fs.lstatSync(filePath, { throwIfNoEntry: false });
  if (!st) return undefined;
  const fd = fs.openSync(filePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.size > 1024 * 1024) {
      throw Error("Invalid or oversized policy file");
    }
    const raw = fs.readFileSync(fd, "utf8");
    return policySchema.parse(JSON.parse(raw));
  } finally {
    fs.closeSync(fd);
  }
}

export function writePolicy(
  root: string,
  policy: Policy,
  filePath = defaultPolicyPath(root),
): void {
  const parsed = policySchema.parse(policy);
  const dir = path.dirname(filePath);
  const dirStat = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (!dirStat) fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
  else if (!dirStat.isDirectory()) throw Error("Invalid policy directory path");
  const existing = fs.lstatSync(filePath, { throwIfNoEntry: false });
  if (existing && !existing.isFile())
    throw Error("Refusing to overwrite non-file policy path");
  const tmp = filePath + "." + process.pid + ".tmp";
  const fd = fs.openSync(tmp, "wx", 0o644);
  let published = false;
  try {
    try {
      fs.writeFileSync(fd, JSON.stringify(parsed, null, 2) + "\n", "utf8");
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, filePath);
    published = true;
  } finally {
    if (!published) fs.unlinkSync(tmp);
  }
}

export function emptyPolicy(
  nouns: readonly string[] = [],
  conventions: { map?: MapConfig; scope?: readonly string[] } = {},
): Policy {
  return policySchema.parse({
    version: 1,
    standards: {
      ownerReturn: "ask",
      vocabulary: "ask",
      naming: "ask",
      reuseHint: "ask",
    },
    vocabulary: {
      nouns: [...new Set(nouns.map((n) => n.toLowerCase()))].sort(),
    },
    verbs: {},
    exemptions: {},
    scope: {
      naming: conventions.scope ?? [],
      vocabulary: conventions.scope ?? [],
    },
    ...(conventions.map ? { map: conventions.map } : {}),
    rawSql: {},
  });
}

export function isAllowedByGlobs(
  file: string,
  globs: readonly string[],
): boolean {
  if (!globs.length) return false;
  const clean = file.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!clean) return false;
  return ignore().add([...globs]).ignores(clean);
}
