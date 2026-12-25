import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { evaluateCandidates } from "./coverage";
import { Language, place, relative, unbox, walk } from "./language";
import type { Context } from "./model";
import type { Pack } from "./pack";
import type { Policy } from "./policy";

const MAX_DTS_FILES_PER_PKG = 128;
const MAX_DTS_BYTES = 2 * 1024 * 1024;
const MAX_EXPORT_DEPTH = 12;

export type InterfaceContract = {
  name: string;
  requiredMethods: string[];
  optionalMethods: string[];
  extends: string[];
};

export type DtsFinding = {
  rule: "POLICY-DTS-001";
  enforce: "deny" | "ask";
  consumer: string;
  file: string;
  line: number;
  container: string;
  iface: string;
  pkg: string;
  missing: string[];
  message: string;
};

export type DtsSource = {
  rootDir?: string;
  virtualFiles?: Record<string, string>;
};

function splitPackageSpecifier(spec: string): { pkgRoot: string; subpath: string } {
  if (spec.startsWith("@")) {
    const parts = spec.split("/");
    if (parts.length >= 2) {
      return {
        pkgRoot: parts[0] + "/" + parts[1],
        subpath: parts.length > 2 ? "./" + parts.slice(2).join("/") : ".",
      };
    }
  }
  const slash = spec.indexOf("/");
  if (slash === -1) return { pkgRoot: spec, subpath: "." };
  return { pkgRoot: spec.slice(0, slash), subpath: "./" + spec.slice(slash + 1) };
}

function typesPackageName(pkgRoot: string): string {
  if (pkgRoot.startsWith("@")) {
    return "@types/" + pkgRoot.slice(1).replace("/", "__");
  }
  return "@types/" + pkgRoot;
}

function readDiskRegular(absPath: string): string | undefined {
  const st = fs.lstatSync(absPath, { throwIfNoEntry: false });
  if (!st || !st.isFile() || st.size > MAX_DTS_BYTES) return undefined;
  let fd: number;
  try {
    fd = fs.openSync(absPath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  } catch {
    return undefined;
  }
  try {
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.size > MAX_DTS_BYTES) return undefined;
    return fs.readFileSync(fd, "utf8");
  } finally {
    fs.closeSync(fd);
  }
}

function pickExportTypes(node: unknown): string | undefined {
  if (typeof node === "string") return node.endsWith(".d.ts") || node.endsWith(".d.mts") || node.endsWith(".d.cts") ? node : undefined;
  if (!node || typeof node !== "object" || Array.isArray(node)) return undefined;
  const rec = node as Record<string, unknown>;
  if (typeof rec.types === "string") return rec.types;
  for (const key of ["import", "require", "default"]) {
    if (rec[key]) {
      const sub = pickExportTypes(rec[key]);
      if (sub) return sub;
    }
  }
  return undefined;
}

function extractPkgTypesRel(pkgJsonText: string, subpath: string): string | undefined {
  let pkg: Record<string, unknown>;
  try {
    pkg = JSON.parse(pkgJsonText) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  if (!pkg || typeof pkg !== "object") return undefined;
  if (pkg.exports && typeof pkg.exports === "object" && !Array.isArray(pkg.exports)) {
    const exportsMap = pkg.exports as Record<string, unknown>;
    if (exportsMap[subpath] !== undefined) {
      const found = pickExportTypes(exportsMap[subpath]);
      if (found) return found;
    }
    if (subpath === ".") {
      const direct = pickExportTypes(exportsMap);
      if (direct) return direct;
    }
  }
  if (subpath === ".") {
    if (typeof pkg.types === "string") return pkg.types;
    if (typeof pkg.typings === "string") return pkg.typings;
    return "index.d.ts";
  }
  const clean = subpath.replace(/^\.\//, "");
  return clean.endsWith(".d.ts") ? clean : clean + ".d.ts";
}

type PkgReader = {
  baseDir: string;
  readRel: (relPosix: string) => string | undefined;
};

function locatePackageReader(
  source: DtsSource,
  consumer: string,
  pkgRoot: string,
): PkgReader | undefined {
  const candidates = [pkgRoot, typesPackageName(pkgRoot)];
  if (source.virtualFiles) {
    const vFiles = source.virtualFiles;
    for (const pkg of candidates) {
      const prefix = `node_modules/${pkg}/`;
      const hasAny = Object.keys(vFiles).some((k) => k.startsWith(prefix));
      if (!hasAny) continue;
      return {
        baseDir: prefix,
        readRel: (relPosix) => {
          const norm = path.posix.normalize(relPosix).replace(/^\.\//, "");
          if (norm.startsWith("..") || norm.startsWith("/")) return undefined;
          return vFiles[prefix + norm];
        },
      };
    }
  }
  if (source.rootDir) {
    const rootAbs = path.resolve(source.rootDir);
    let cur = consumer ? path.resolve(rootAbs, consumer) : rootAbs;
    for (let i = 0; i < 16; i++) {
      for (const pkg of candidates) {
        const pkgDir = path.join(cur, "node_modules", ...pkg.split("/"));
        const st = fs.lstatSync(pkgDir, { throwIfNoEntry: false });
        if (st && (st.isDirectory() || st.isSymbolicLink())) {
          let realPkgDir: string;
          try {
            realPkgDir = fs.realpathSync(pkgDir);
          } catch {
            continue;
          }
          return {
            baseDir: realPkgDir,
            readRel: (relPosix) => {
              const norm = path.posix.normalize(relPosix).replace(/^\.\//, "");
              if (norm.startsWith("..") || norm.startsWith("/")) return undefined;
              const abs = path.resolve(realPkgDir, norm);
              if (abs !== realPkgDir && !abs.startsWith(realPkgDir + path.sep))
                return undefined;
              return readDiskRegular(abs);
            },
          };
        }
      }
      if (cur === rootAbs) break;
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return undefined;
}

function resolveDtsRelPath(
  reader: PkgReader,
  fromRel: string,
  specifier: string,
): { rel: string; text: string } | undefined {
  if (!specifier.startsWith(".")) return undefined;
  const baseDir = path.posix.dirname(fromRel);
  const isDts = /\.d\.[cm]?ts$/i.test(specifier);
  const stripped = isDts ? specifier : specifier.replace(/\.[cm]?[jt]s$/i, "");
  const raw = path.posix.normalize(path.posix.join(baseDir, stripped));
  const tries = isDts
    ? [raw]
    : [
        raw + ".d.ts",
        raw + ".d.mts",
        raw + ".d.cts",
        path.posix.join(raw, "index.d.ts"),
        path.posix.join(raw, "index.d.mts"),
      ];
  for (const rel of tries) {
    const text = reader.readRel(rel);
    if (text !== undefined) return { rel, text };
  }
  return undefined;
}

function memberName(name: ts.PropertyName | undefined): string | undefined {
  if (!name) return undefined;
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  return undefined;
}

function parseInterfaceDecl(
  decl: ts.InterfaceDeclaration,
): InterfaceContract {
  const required = new Set<string>();
  const optional = new Set<string>();
  const bases: string[] = [];
  for (const clause of decl.heritageClauses ?? []) {
    if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue;
    for (const expr of clause.types) {
      if (ts.isIdentifier(expr.expression)) bases.push(expr.expression.text);
      else if (ts.isPropertyAccessExpression(expr.expression))
        bases.push(expr.expression.name.text);
    }
  }
  for (const m of decl.members) {
    if (ts.isMethodSignature(m)) {
      const n = memberName(m.name);
      if (!n) continue;
      if (m.questionToken) optional.add(n);
      else required.add(n);
    } else if (ts.isPropertySignature(m)) {
      const n = memberName(m.name);
      if (!n) continue;
      if (m.type && ts.isFunctionTypeNode(m.type)) {
        if (m.questionToken) optional.add(n);
        else required.add(n);
      }
    }
  }
  return {
    name: decl.name.text,
    requiredMethods: [...required].sort(),
    optionalMethods: [...optional].sort(),
    extends: bases,
  };
}

function parseDtsPackageContracts(
  reader: PkgReader,
  subpath: string,
): Map<string, InterfaceContract> {
  const pkgJsonText = reader.readRel("package.json");
  const entryRelRaw = pkgJsonText
    ? extractPkgTypesRel(pkgJsonText, subpath)
    : subpath === "."
      ? "index.d.ts"
      : subpath.replace(/^\.\//, "") + ".d.ts";
  if (!entryRelRaw) return new Map();

  const entryResolved = resolveDtsRelPath(
    reader,
    "package.json",
    entryRelRaw.startsWith(".") ? entryRelRaw : "./" + entryRelRaw,
  );
  if (!entryResolved) return new Map();

  const rawByName = new Map<string, InterfaceContract>();
  const visited = new Set<string>();
  const queue: { rel: string; text: string; depth: number }[] = [
    { rel: entryResolved.rel, text: entryResolved.text, depth: 0 },
  ];

  while (queue.length && visited.size < MAX_DTS_FILES_PER_PKG) {
    const item = queue.shift()!;
    if (visited.has(item.rel) || item.depth > MAX_EXPORT_DEPTH) continue;
    visited.add(item.rel);

    const sf = ts.createSourceFile(
      item.rel,
      item.text,
      ts.ScriptTarget.Latest,
      false,
      ts.ScriptKind.TS,
    );
    const localIfaces = new Map<string, InterfaceContract>();
    const visitStmt = (stmt: ts.Statement) => {
      if (ts.isInterfaceDeclaration(stmt)) {
        const parsed = parseInterfaceDecl(stmt);
        const existing = localIfaces.get(parsed.name);
        if (existing) {
          localIfaces.set(parsed.name, {
            name: parsed.name,
            requiredMethods: [
              ...new Set([...existing.requiredMethods, ...parsed.requiredMethods]),
            ].sort(),
            optionalMethods: [
              ...new Set([...existing.optionalMethods, ...parsed.optionalMethods]),
            ].sort(),
            extends: [...new Set([...existing.extends, ...parsed.extends])],
          });
        } else {
          localIfaces.set(parsed.name, parsed);
        }
      } else if (
        ts.isExportDeclaration(stmt) &&
        stmt.moduleSpecifier &&
        ts.isStringLiteral(stmt.moduleSpecifier)
      ) {
        const target = resolveDtsRelPath(reader, item.rel, stmt.moduleSpecifier.text);
        if (target && !visited.has(target.rel)) {
          queue.push({ rel: target.rel, text: target.text, depth: item.depth + 1 });
        }
      }
    };
    for (const stmt of sf.statements) visitStmt(stmt);
    for (const [name, contract] of localIfaces) {
      const prev = rawByName.get(name);
      if (prev) {
        rawByName.set(name, {
          name,
          requiredMethods: [
            ...new Set([...prev.requiredMethods, ...contract.requiredMethods]),
          ].sort(),
          optionalMethods: [
            ...new Set([...prev.optionalMethods, ...contract.optionalMethods]),
          ].sort(),
          extends: [...new Set([...prev.extends, ...contract.extends])],
        });
      } else {
        rawByName.set(name, contract);
      }
    }
  }

  // Flatten inherited methods across `extends` within the package.
  const flattened = new Map<string, InterfaceContract>();
  const resolveFlat = (
    name: string,
    seen = new Set<string>(),
  ): InterfaceContract | undefined => {
    if (flattened.has(name)) return flattened.get(name);
    if (seen.has(name)) return undefined;
    const base = rawByName.get(name);
    if (!base) return undefined;
    seen.add(name);
    const req = new Set(base.requiredMethods);
    const opt = new Set(base.optionalMethods);
    for (const parentName of base.extends) {
      const parent = resolveFlat(parentName, seen);
      if (!parent) continue;
      for (const m of parent.requiredMethods) req.add(m);
      for (const m of parent.optionalMethods) opt.add(m);
    }
    const out: InterfaceContract = {
      name,
      requiredMethods: [...req].sort(),
      optionalMethods: [...opt].sort(),
      extends: base.extends,
    };
    flattened.set(name, out);
    return out;
  };
  for (const name of rawByName.keys()) resolveFlat(name);
  return flattened;
}

export class DtsCatalog {
  private readonly cache = new Map<string, Map<string, InterfaceContract>>();
  constructor(
    private readonly source: DtsSource,
    private readonly consumer: string,
  ) {}

  getPackage(specifier: string): Map<string, InterfaceContract> {
    const cached = this.cache.get(specifier);
    if (cached) return cached;
    const { pkgRoot, subpath } = splitPackageSpecifier(specifier);
    const reader = locatePackageReader(this.source, this.consumer, pkgRoot);
    const contracts = reader
      ? parseDtsPackageContracts(reader, subpath)
      : new Map<string, InterfaceContract>();
    this.cache.set(specifier, contracts);
    return contracts;
  }

  getInterface(origin: string): InterfaceContract | undefined {
    const hashIdx = origin.indexOf("#");
    if (hashIdx === -1) return undefined;
    const pkg = origin.slice(0, hashIdx);
    const name = origin.slice(hashIdx + 1);
    return this.getPackage(pkg).get(name);
  }
}

function collectImplementedMembers(
  lang: Language,
  cls: ts.ClassDeclaration,
  seen = new Set<ts.ClassDeclaration>(),
): { members: Set<string>; hasExternalBase: boolean } {
  const members = new Set<string>();
  let hasExternalBase = false;
  if (seen.has(cls)) return { members, hasExternalBase };
  seen.add(cls);
  for (const m of cls.members) {
    if (
      ts.isMethodDeclaration(m) ||
      ts.isPropertyDeclaration(m) ||
      ts.isGetAccessorDeclaration(m)
    ) {
      const n = memberName(m.name);
      if (n) members.add(n);
    }
  }
  for (const clause of cls.heritageClauses ?? []) {
    if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue;
    for (const expr of clause.types) {
      const decl = lang.declaration(unbox(expr.expression));
      if (decl && ts.isClassDeclaration(decl)) {
        const sub = collectImplementedMembers(lang, decl, seen);
        for (const n of sub.members) members.add(n);
        if (sub.hasExternalBase) hasExternalBase = true;
      } else {
        hasExternalBase = true;
      }
    }
  }
  return { members, hasExternalBase };
}

function isAbstractClass(cls: ts.ClassDeclaration): boolean {
  return Boolean(
    ts
      .getModifiers(cls)
      ?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword),
  );
}

export function checkPackDtsContracts(
  c: Context,
  lang: Language,
  spec: NonNullable<Pack["dtsContracts"]>,
  source: DtsSource,
) {
  const catalog = new DtsCatalog(source, c.consumer);
  const allowed = new Set(spec.packages);
  type Candidate = {
    key: string;
    cls: ts.ClassDeclaration;
    typeExpr: ts.ExpressionWithTypeArguments;
    origin: string;
  };
  const candidates: Candidate[] = [];
  for (const sf of lang.sources) {
    walk(sf, (node) => {
      lang.tick();
      if (!ts.isClassDeclaration(node)) return;
      for (const clause of node.heritageClauses ?? []) {
        if (clause.token !== ts.SyntaxKind.ImplementsKeyword) continue;
        for (const expr of clause.types) {
          const orig = lang.origin(unbox(expr.expression), true);
          if (!orig) continue;
          const pkg = orig.slice(0, orig.indexOf("#"));
          if (!allowed.has(pkg)) continue;
          const key = JSON.stringify([
            "dtsContract",
            relative(expr),
            expr.getStart(),
            orig,
          ]);
          c.plan.expect(key, [spec.rule]);
          candidates.push({ key, cls: node, typeExpr: expr, origin: orig });
        }
      }
    });
  }

  c.plan.declare([spec.rule]);
  const domainName = "dts contracts";
  c.plan.domain(
    domainName,
    candidates.map((x) => x.key),
  );

  const planned = candidates.map(({ key, cls, typeExpr, origin }) => () => {
    c.plan.scanned(domainName, key);
    const p = place(typeExpr);
    const scoped = c.candidate(key).partition(p.file, spec.rule.id);
    if (isAbstractClass(cls)) {
      scoped.inapplicable(spec.rule, p);
      return;
    }
    const contract = catalog.getInterface(origin);
    if (!contract) {
      scoped.gap(`No installed .d.ts contract found for ${origin}`, p, [
        spec.rule.id,
      ]);
      scoped.check(spec.rule, key, p, false, spec.rule.requirement ?? "");
      return;
    }
    if (!contract.requiredMethods.length) {
      scoped.inapplicable(spec.rule, p);
      return;
    }
    const { members, hasExternalBase } = collectImplementedMembers(lang, cls);
    const missing = contract.requiredMethods.filter((m) => !members.has(m));
    const subject = JSON.stringify([cls.name?.text ?? relative(cls), origin]);
    if (missing.length && hasExternalBase) {
      scoped.gap(
        `Cannot verify ${origin} on ${cls.name?.text ?? relative(cls)} with external base class`,
        p,
        [spec.rule.id],
      );
      scoped.check(spec.rule, subject, p, false, spec.rule.requirement ?? "");
      return;
    }
    if (missing.length) {
      scoped.check(
        spec.rule,
        subject,
        p,
        true,
        `${cls.name?.text ?? "Class"} implements ${contract.name} (${origin}) but is missing required method(s): ${missing.join(", ")}`,
      );
    } else {
      scoped.check(spec.rule, subject, p, false, spec.rule.requirement ?? "");
    }
  });

  evaluateCandidates(planned);
}

export function scanConsumerDtsContracts(
  lang: Language,
  consumer: string,
  policy: Policy | undefined,
  source: DtsSource,
): { findings: DtsFinding[]; excludedMethods: Record<string, string[]> } {
  const enforce = policy?.standards?.dtsContracts ?? "off";
  const catalog = new DtsCatalog(source, consumer);
  const findings: DtsFinding[] = [];
  const excludedMethods: Record<string, string[]> = {};

  for (const sf of lang.sources) {
    walk(sf, (node) => {
      lang.tick();
      if (!ts.isClassDeclaration(node) || !node.name) return;
      const file = relative(node);
      const classKey = `${file}#${node.name.text}`;
      const excluded = new Set<string>();
      const abs = isAbstractClass(node);
      const implInfo =
        enforce !== "off" && !abs ? collectImplementedMembers(lang, node) : undefined;

      for (const clause of node.heritageClauses ?? []) {
        if (clause.token !== ts.SyntaxKind.ImplementsKeyword) continue;
        for (const expr of clause.types) {
          const origin = lang.origin(unbox(expr.expression), true);
          if (!origin) continue;
          const contract = catalog.getInterface(origin);
          if (!contract) continue;
          for (const m of contract.requiredMethods) excluded.add(m);
          for (const m of contract.optionalMethods) excluded.add(m);

          if (
            enforce !== "off" &&
            !abs &&
            implInfo &&
            !implInfo.hasExternalBase &&
            contract.requiredMethods.length
          ) {
            const missing = contract.requiredMethods.filter(
              (m) => !implInfo.members.has(m),
            );
            if (missing.length) {
              const p = place(expr);
              const pkg = origin.slice(0, origin.indexOf("#"));
              findings.push({
                rule: "POLICY-DTS-001",
                enforce,
                consumer,
                file: p.file,
                line: p.line,
                container: node.name.text,
                iface: contract.name,
                pkg,
                missing,
                message: `${node.name.text} implements ${contract.name} from ${pkg} (.d.ts) but is missing required method(s): ${missing.join(", ")}.`,
              });
            }
          }
        }
      }
      if (excluded.size) {
        excludedMethods[classKey] = [...excluded].sort();
      }
    });
  }

  return { findings, excludedMethods };
}

export function diffDtsFindings(
  before: readonly DtsFinding[],
  after: readonly DtsFinding[],
): DtsFinding[] {
  const counts = new Map<string, number>();
  const key = (f: DtsFinding) =>
    JSON.stringify([f.consumer, f.file, f.container, f.iface, f.missing]);
  for (const f of before) counts.set(key(f), (counts.get(key(f)) ?? 0) + 1);
  const added: DtsFinding[] = [];
  for (const f of after) {
    const k = key(f);
    const n = counts.get(k) ?? 0;
    if (n > 0) counts.set(k, n - 1);
    else added.push(f);
  }
  return added;
}
