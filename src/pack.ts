import fs from "node:fs";
import path from "node:path";
import { compare as compareSemver, major, valid } from "semver";
import { schema, type Pack } from "./pack/schema";
import { rules } from "./pack/rules";
export type { Rule } from "./pack/vocabulary";
export {
  matchMemberPattern,
  regexInputLimit,
  isSafeRegexPattern,
} from "./pack/pattern";
export type { Selector } from "./pack/selector";
export type { FileMap } from "./pack/file-map";
export { bestPracticeSchema, schema } from "./pack/schema";
export type { Pack, BestPractice } from "./pack/schema";
export { scopeRules, rules } from "./pack/rules";

const lower = (a: string, b: string) =>
  !!valid(a) && !!valid(b) && compareSemver(a, b) < 0;
export function parsePack(input: unknown) {
  const p = schema.parse(input);
  if (
    !p.scope &&
    !p.features &&
    !p.dtsContracts &&
    !p.composition &&
    !p.ignoredChecks &&
    !p.declarations &&
    !p.ownership &&
    !p.options &&
    !p.bestPractices &&
    !((p.selectors || p.files || p.manifest) && p.evidence)
  )
    throw Error("Empty pack");
  if (p.scope?.sharedBindings && !p.scope.access)
    throw Error("Shared bindings need lifetime metadata");
  if (p.scope?.http && (!p.scope.routes || !p.scope.handlerChecks))
    throw Error("HTTP contracts need entry methods and route projections");
  if (
    p.participants &&
    !p.participants.handlers &&
    (p.participants.transport ||
      p.participants.contracts.some((x) =>
        [
          "handlerOnly",
          "filterResult",
          "nativeConflict",
          "numericOptions",
        ].includes(x.kind),
      ))
  )
    throw Error("Method contracts need a handler collection");
  if (p.files?.trees.some((t) => t.branches && (!t.group || !t.slot)))
    throw Error("Branch contracts need group and slot syntax");
  if (
    p.files?.trees.some(({ branches: b }) =>
      b?.builds?.failures.some(
        (x) => x.mode !== "default" && !b.builds!.flags.includes(x.mode),
      ),
    )
  )
    throw Error("Build failures need a listed flag or the default mode");
  if (
    p.manifest?.packages?.some((x) => x.minimum && (!x.extensions || !p.files))
  )
    throw Error("Minimum versions need typed file roles and extensions");
  if (p.manifest?.commands?.some((x) => x.conflict) && !p.ownership)
    throw Error("Command conflicts need resolved configuration");
  const checks = rules(p);
  for (const selector of p.selectors ?? []) {
    const pin = selector.compiled?.retainFactoryScope;
    if (
      pin &&
      (!Object.hasOwn(p.requires, pin.dependency) ||
        valid(pin.version) !== pin.version)
    )
      throw Error("Invalid factory scope companion in " + p.name);
  }
  const ids = checks.map((x) => x.id);
  if (new Set(ids).size !== ids.length)
    throw Error("Duplicate rule in " + p.name);
  for (const id of Object.keys(p.ruleDefaults ?? {}))
    if (!ids.includes(id)) throw Error("Unknown default rule " + id);
  for (const r of checks)
    if (r.since && lower(r.evidenceVersion ?? p.version, r.since))
      throw Error("Rule " + r.id + " starts after its evidence in " + p.name);
  if (p.bestPractices) {
    const ruleIds = new Set(ids);
    const seenBp = new Set<string>();
    for (const bp of p.bestPractices) {
      if (seenBp.has(bp.id))
        throw Error("Duplicate best practice in " + p.name + ": " + bp.id);
      if (ruleIds.has(bp.id))
        throw Error(
          "Best practice id collides with rule in " + p.name + ": " + bp.id,
        );
      seenBp.add(bp.id);
      if (bp.sources) {
        const urls = new Set([bp.source]);
        for (const extra of bp.sources) {
          if (urls.has(extra))
            throw Error(
              "Duplicate best practice source in " + p.name + ": " + bp.id,
            );
          urls.add(extra);
        }
      }
    }
  }
  const releases = new Set([p.version]);
  for (const release of p.verifiedReleases ?? []) {
    if (releases.has(release.version))
      throw Error("Duplicate release in " + p.name);
    releases.add(release.version);
    if (
      Object.keys(release.requires).length !== Object.keys(p.requires).length ||
      Object.keys(p.requires).some(
        (key) => !Object.hasOwn(release.requires, key),
      )
    )
      throw Error("Release companion set differs in " + p.name);
    if (!Object.keys(release.rules).length)
      throw Error("Empty release evidence in " + p.name);
    for (const id of Object.keys(release.inapplicable ?? {}))
      if (!ids.includes(id) || Object.hasOwn(release.rules, id))
        throw Error("Invalid inapplicable release rule " + id);
    for (const name of Object.keys(release.uncertainConfigs ?? {}))
      if (!p.ownership?.configs.includes(name))
        throw Error("Invalid release configuration " + name);
    for (const field of Object.keys(release.ignoredSettings ?? {}))
      if (!p.files?.fields?.includes(field) || field === p.ownership?.field)
        throw Error("Invalid release setting " + field);
    for (const id of Object.keys(release.rules)) {
      const check = checks.find((r) => r.id === id);
      if (!check || check.advisory || check.evidenceVersion)
        throw Error("Ineligible release rule " + id);
      if (check.since && lower(release.version, check.since))
        throw Error("Rule " + id + " starts after release " + release.version);
    }
  }
  return p;
}
const MAX_PACKS = 4096;
const MAX_PACK_BYTES = 1024 * 1024;
const MAX_RELEASE_BYTES = 256 * 1024;
const LINE_PATTERN = /^v(?:0|[1-9][0-9]*)$/;
const ECOSYSTEMS = new Set(["npm"]);
const ROOT_META = new Set([
  ".git",
  ".github",
  ".gitignore",
  "CHANGELOG.md",
  "CODE_OF_CONDUCT.md",
  "CONTRIBUTING.md",
  "LICENSE",
  "README.md",
  "SECURITY.md",
  "index.json",
  "index.json.sig",
  "index.json.sha256",
  "scripts",
  "tests",
  "reports",
]);

export function packLocation(pack: Pick<Pack, "dependency" | "version">) {
  if (valid(pack.version) !== pack.version)
    throw Error("Invalid pack version " + pack.version);
  return `npm/${pack.dependency}/v${major(pack.version)}`;
}

export type PackEntry = {
  pack: Pack;
  dir: string;
  files: string[];
};

function readDirectory(abs: string, rel: string) {
  const stat = fs.lstatSync(abs);
  if (!stat.isDirectory()) throw Error("Invalid pack directory " + rel);
  return fs
    .readdirSync(abs)
    .filter((name) => name !== ".DS_Store")
    .sort();
}

function readJsonFile(abs: string, rel: string, maxBytes: number): unknown {
  const stat = fs.lstatSync(abs);
  if (!stat.isFile() || stat.size > maxBytes)
    throw Error("Invalid pack file " + rel);
  return JSON.parse(fs.readFileSync(abs, "utf8"));
}

export function loadPackEntry(root: string, relDir: string): PackEntry {
  return loadLine(root, relDir);
}

function loadLine(root: string, relDir: string): PackEntry {
  const absDir = path.join(root, relDir);
  const children = readDirectory(absDir, relDir);
  for (const child of children) {
    if (!["pack.json", "releases", "docs"].includes(child))
      throw Error("Unexpected entry in pack directory " + relDir + "/" + child);
  }
  const packRel = relDir + "/pack.json";
  const packAbs = path.join(absDir, "pack.json");
  if (!fs.existsSync(packAbs)) throw Error("Missing pack file " + packRel);
  const raw = readJsonFile(packAbs, packRel, MAX_PACK_BYTES);
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw Error("Invalid pack file " + packRel);
  if (
    "verifiedReleases" in raw &&
    (raw as { verifiedReleases?: unknown }).verifiedReleases !== undefined
  )
    throw Error("Move verifiedReleases to releases/ in " + relDir);
  const files = [packRel];
  const verifiedReleases: unknown[] = [];
  if (children.includes("releases")) {
    const releasesRel = relDir + "/releases";
    const releasesAbs = path.join(absDir, "releases");
    for (const file of readDirectory(releasesAbs, releasesRel)) {
      if (!file.endsWith(".json"))
        throw Error("Invalid release file " + releasesRel + "/" + file);
      const fileRel = releasesRel + "/" + file;
      const entry = readJsonFile(
        path.join(releasesAbs, file),
        fileRel,
        MAX_RELEASE_BYTES,
      );
      if (
        !entry ||
        typeof entry !== "object" ||
        Array.isArray(entry) ||
        (entry as { version?: unknown }).version + ".json" !== file
      )
        throw Error("Release version mismatch " + fileRel);
      verifiedReleases.push(entry);
      files.push(fileRel);
    }
  }
  const input = verifiedReleases.length
    ? { ...(raw as Record<string, unknown>), verifiedReleases }
    : raw;
  const pack = parsePack(input);
  if (packLocation(pack) !== relDir)
    throw Error(
      "Pack path mismatch " + relDir + " (expected " + packLocation(pack) + ")",
    );
  return { pack, dir: relDir, files };
}

export function loadPackEntries(dir: string): PackEntry[] {
  const entries: PackEntry[] = [];
  const seenNames = new Set<string>();
  for (const ecosystem of readDirectory(dir, ".")) {
    if (ROOT_META.has(ecosystem)) continue;
    if (ecosystem === "docs" && fs.lstatSync(path.join(dir, ecosystem)).isDirectory()) continue;
    if (!ECOSYSTEMS.has(ecosystem))
      throw Error("Unsupported pack ecosystem " + ecosystem);
    const ecoAbs = path.join(dir, ecosystem);
    for (const item of readDirectory(ecoAbs, ecosystem)) {
      const pkgNames = item.startsWith("@")
        ? readDirectory(path.join(ecoAbs, item), ecosystem + "/" + item).map(
            (name) => item + "/" + name,
          )
        : [item];
      for (const pkg of pkgNames) {
        const pkgRel = ecosystem + "/" + pkg;
        for (const line of readDirectory(path.join(dir, pkgRel), pkgRel)) {
          if (!LINE_PATTERN.test(line))
            throw Error("Invalid pack version line " + pkgRel + "/" + line);
          if (entries.length >= MAX_PACKS)
            throw Error("Too many packs in " + dir);
          const entry = loadLine(dir, pkgRel + "/" + line);
          if (seenNames.has(entry.pack.name))
            throw Error("Duplicate pack name " + entry.pack.name);
          seenNames.add(entry.pack.name);
          entries.push(entry);
        }
      }
    }
  }
  return entries.sort((a, b) =>
    a.pack.name < b.pack.name ? -1 : a.pack.name > b.pack.name ? 1 : 0,
  );
}

export function loadPacks(dir: string) {
  return loadPackEntries(dir).map((entry) => entry.pack);
}
