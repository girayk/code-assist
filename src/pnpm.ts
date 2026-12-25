import { parseAllDocuments } from "yaml";
import { valid } from "semver";
import { accepts, catalogEntry, LockError, unreadableYaml } from "./locks";

type Row = Record<string, unknown>;
function row(value: unknown): Row | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Row)
    : undefined;
}
function field(value: unknown, key: string) {
  const obj = row(value);
  return obj && Object.hasOwn(obj, key) ? obj[key] : undefined;
}

// Keep nested peer contexts intact. Only immediate peers describe this instance.
function reference(value: unknown) {
  if (typeof value !== "string") return;
  const version = value.split("(", 1)[0];
  if (!valid(version) || !/^\d/.test(version)) return;
  const peers = new Map<string, string>();
  // pnpm writes a hash for a long list of peers. A patch has "patch_hash=".
  if (/^\([a-z0-9]{26,64}\)$/.test(value.slice(version.length)))
    return { version, peers };
  const starts: number[] = [];
  for (let i = version.length; i < value.length; i++) {
    const c = value[i];
    if (c === "(") {
      if (starts.length >= 32) return;
      starts.push(i + 1);
    } else if (c === ")") {
      const start = starts.pop();
      if (start === undefined) return;
      const head = value.slice(start, i).split("(", 1)[0];
      const at = head.lastIndexOf("@");
      const name = head.slice(0, at);
      if (
        at <= 0 ||
        !/^(?:@[\w.-]+\/)?[\w.-]+$/.test(name) ||
        !valid(head.slice(at + 1))
      )
        return;
      if (!starts.length) {
        if (peers.has(name)) return;
        peers.set(name, value.slice(start + at + 1, i));
      }
    } else if (!starts.length || value[i - 1] === ")") return;
  }
  if (!starts.length) return { version, peers };
}

function entry(importer: Row, name: string) {
  const rows = ["dependencies", "devDependencies", "optionalDependencies"]
    .map((group) => field(importer[group], name))
    .filter((v) => v !== undefined);
  return rows.length === 1 ? row(rows[0]) : undefined;
}

function bootDocument(doc: Row) {
  const importers = row(doc.importers);
  if (
    Object.hasOwn(doc, "importers") &&
    (!importers || Object.keys(importers).length !== 1)
  )
    return false;
  const root = importers ? row(importers["."]) : doc;
  if (!root) return false;
  const keys = ["configDependencies", "packageManagerDependencies"];
  if (importers && Object.keys(root).some((k) => !keys.includes(k)))
    return false;
  return (
    keys.some((k) => row(root[k])) &&
    keys.every((k) => !Object.hasOwn(root, k) || row(root[k]))
  );
}

export function pnpmLock(text: string): Row | undefined {
  try {
    const docs = parseAllDocuments(text, {
      stringKeys: true,
      prettyErrors: false,
    });
    if (!docs.length || unreadableYaml(docs))
      throw new LockError("pnpm-lock.yaml");
    if (docs.some((d) => d.warnings.length)) return;
    const records = docs.map((d) => row(d.toJS({ maxAliasCount: 0 })));
    if (records.some((d) => d?.lockfileVersion !== "9.0")) return;
    // A boot document may have package data of its own. Never join documents.
    if (
      records.length > 2 ||
      (records.length === 2 && !bootDocument(records[0]!))
    )
      return;
    const project = records.at(-1);
    return row(project?.importers) ? project : undefined;
  } catch (e) {
    if (e instanceof LockError) throw e;
    return;
  }
}

export function pnpmRelease(
  lock: Row | undefined,
  workspace: string,
  name: string,
  requested: string | undefined,
  manifest: Row,
  required: string[],
) {
  if (!lock || typeof requested !== "string" || !requested.trim()) return;
  const importer = row(field(lock.importers, workspace || "."));
  if (!importer) return;
  const dep = entry(importer, name);
  if (!dep) return;
  const groups = ["dependencies", "devDependencies", "optionalDependencies"];
  const declared = groups.filter(
    (group) => field(manifest[group], name) !== undefined,
  );
  if (declared.length > 1) return;
  // pnpm installs a package that is only a peer as a normal dependency.
  if (field(importer[declared[0] ?? "dependencies"], name) !== dep) return;
  const request = declared.length
    ? field(manifest[declared[0]], name)
    : requested;
  // An override of the workspace replaces the range that the project declares.
  const forced = [name, name + "@*"].map((key) => field(lock.overrides, key));
  if (
    typeof request !== "string" ||
    typeof dep.specifier !== "string" ||
    (dep.specifier !== request && !forced.includes(dep.specifier))
  )
    return;
  const range = dep.specifier.startsWith("catalog:")
    ? field(
        catalogEntry(dep.specifier, undefined, lock.catalogs, name),
        "specifier",
      )
    : dep.specifier;
  const ref = reference(dep.version);
  if (!ref || typeof range !== "string" || !accepts(ref.version, range)) return;
  const pkg = row(field(lock.packages, name + "@" + ref.version));
  const snapshot = row(field(lock.snapshots, name + "@" + dep.version));
  if (
    !pkg ||
    !snapshot ||
    (pkg.name !== undefined && pkg.name !== name) ||
    (pkg.version !== undefined && pkg.version !== ref.version)
  )
    return;
  const resolution = row(pkg.resolution);
  if (
    resolution?.directory ||
    resolution?.type ||
    resolution?.repo ||
    resolution?.tarball
  )
    return;
  const transitive = snapshot.transitivePeerDependencies;
  const recorded = (peer: string) =>
    ["dependencies", "optionalDependencies"].some(
      (section) => field(snapshot[section], peer) !== undefined,
    ) ||
    (Array.isArray(transitive) && transitive.includes(peer));
  for (const peer of new Set([...ref.peers.keys(), ...required])) {
    const direct = entry(importer, peer)?.version;
    const suffix = ref.peers.get(peer);
    const resolved = ["dependencies", "optionalDependencies"]
      .map((section) => field(snapshot[section], peer))
      .filter((v) => v !== undefined);
    if (resolved.length > 1) return;
    if (direct !== undefined && resolved.length && direct !== resolved[0])
      return;
    const instance = direct ?? resolved[0];
    if (!suffix || instance === undefined || instance === suffix) continue;
    // A cycle can truncate the suffix to a bare release. The snapshot must then
    // record the peer, and for a companion both full records must identify the
    // very same peer context.
    if (required.includes(peer) ? !direct || !resolved.length : !recorded(peer))
      return;
    if (reference(instance)?.version !== suffix) return;
  }
  return ref.version;
}
