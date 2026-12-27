import ts from "typescript";
import {
  type DtsSource,
  splitPackageSpecifier,
  extractPkgTypesRel,
  type PkgReader,
  locatePackageReader,
  resolveDtsRelPath,
} from "./dts-package";

const MAX_DTS_FILES_PER_PKG = 128;
const MAX_EXPORT_DEPTH = 12;

export type InterfaceContract = {
  name: string;
  requiredMethods: string[];
  optionalMethods: string[];
  extends: string[];
};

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

export { memberName };
