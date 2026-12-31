import ts from "typescript";
import { Language, place, relative, unbox } from "./language";
import { hash, sourceFile } from "./model";
import {
  MapRecord,
  MetaRecord,
  ProjectMap,
  sortMapRecords,
} from "./map-store";
import type { Pack } from "./pack";
import type { MapConfig } from "./policy";
import {
  capEntityFields,
  declareWrappers,
  extractEntityFields,
  extractFieldsFromFactoryCall,
  extractParams,
  extractReturnShape,
} from "./types";

const SKIP_FILE_RE = /\.(spec|test|e2e-spec|generated)\.([cm]?[jt]s|[jt]sx)$/i;

function matchesEntityFile(file: string, suffixes: readonly string[]): boolean {
  const base = file.replace(/\.([cm]?[jt]s|[jt]sx)$/i, "").toLowerCase();
  return suffixes.some((s) => {
    const norm = (s.startsWith(".") ? s : "." + s).toLowerCase();
    return base.endsWith(norm);
  });
}

export const isEligibleMapSource = (file: string) =>
  sourceFile(file) && !SKIP_FILE_RE.test(file);

type CompiledEntityReader = {
  source: string;
  origin: string;
  nameField: string;
  fieldsField: string;
  decorator: boolean;
};

function compileEntityReaders(packs: readonly Pack[]): CompiledEntityReader[] {
  const out: CompiledEntityReader[] = [];
  for (const p of packs) {
    for (const e of p.entities ?? []) {
      out.push({
        source: p.name,
        origin: `${e.call.from}#${e.call.name}`,
        nameField: e.nameField ?? "name",
        fieldsField: e.fieldsField ?? "properties",
        decorator: Boolean(e.decorator),
      });
    }
  }
  return out;
}

function readStringFieldFromCall(
  expr: ts.CallExpression | ts.NewExpression,
  field: string,
): string | undefined {
  const arg = expr.arguments?.[0];
  if (!arg || !ts.isObjectLiteralExpression(arg)) return undefined;
  const prop = arg.properties.find(
    (p): p is ts.PropertyAssignment =>
      ts.isPropertyAssignment(p) &&
      (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)) &&
      p.name.text === field,
  );
  if (!prop) return undefined;
  const val = unbox(prop.initializer);
  return ts.isStringLiteralLike(val) && val.text ? val.text : undefined;
}

function isExported(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  return Boolean(
    ts
      .getModifiers(node)
      ?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword),
  );
}

function isPublicMethod(member: ts.MethodDeclaration): boolean {
  if (ts.isPrivateIdentifier(member.name)) return false;
  if (!ts.canHaveModifiers(member)) return true;
  return !ts
    .getModifiers(member)
    ?.some(
      (m) =>
        m.kind === ts.SyntaxKind.PrivateKeyword ||
        m.kind === ts.SyntaxKind.ProtectedKeyword,
    );
}

function methodNameText(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  return undefined;
}

function leadingVerb(name: string): string | undefined {
  const m = /^[a-z]+/.exec(name);
  return m ? m[0] : undefined;
}

function singularize(word: string): string {
  if (!word) return word;
  const lower = word.toLowerCase();
  if (lower.endsWith("ies") && word.length > 3) return word.slice(0, -3) + "y";
  if (
    (lower.endsWith("ses") ||
      lower.endsWith("xes") ||
      lower.endsWith("zes") ||
      lower.endsWith("ches") ||
      lower.endsWith("shes")) &&
    word.length > 3
  ) {
    return word.slice(0, -2);
  }
  if (lower.endsWith("s") && !lower.endsWith("ss") && word.length > 1) {
    return word.slice(0, -1);
  }
  return word;
}

function pluralize(word: string): string {
  if (!word) return word;
  const lower = word.toLowerCase();
  if (lower.endsWith("y") && !/[aeiou]y$/i.test(word) && word.length > 1) {
    return word.slice(0, -1) + "ies";
  }
  if (
    lower.endsWith("s") ||
    lower.endsWith("x") ||
    lower.endsWith("z") ||
    lower.endsWith("ch") ||
    lower.endsWith("sh")
  ) {
    return word + "es";
  }
  return word + "s";
}

function detectRepository(
  lang: Language,
  cls: ts.ClassDeclaration,
  name: string,
  repoSuffixes: readonly string[],
  repoBases: ReadonlySet<string>,
): { owner?: string; via: string } | undefined {
  const hasSuffix = (s: string) =>
    repoSuffixes.find((suf) => s.endsWith(suf) && s.length > suf.length);
  for (const clause of cls.heritageClauses ?? []) {
    if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue;
    for (const expr of clause.types) {
      const baseName = ts.isIdentifier(expr.expression)
        ? expr.expression.text
        : ts.isPropertyAccessExpression(expr.expression)
          ? expr.expression.name.text
          : undefined;
      if (
        !baseName ||
        (!repoSuffixes.some((suf) => baseName.endsWith(suf)) &&
          !repoBases.has(lang.origin(expr.expression) ?? ""))
      )
        continue;
      const arg = expr.typeArguments?.[0];
      if (arg && ts.isTypeReferenceNode(arg)) {
        const owner = ts.isIdentifier(arg.typeName)
          ? arg.typeName.text
          : arg.typeName.right.text;
        return { owner, via: `${baseName}<${owner}>` };
      }
      return { via: baseName };
    }
  }
  const matched = hasSuffix(name);
  if (matched) {
    const stem = name.slice(0, -matched.length);
    return { owner: singularize(stem), via: "name" };
  }
  return undefined;
}

export function indexConsumerMap(
  lang: Language,
  consumer: string,
  paths: readonly string[],
  files: Record<string, string>,
  packs: readonly Pack[] = [],
  mapConfig?: MapConfig,
  packDigest?: string,
): MapRecord[] {
  // How a project names its files and classes is known only from its policy.
  const entitySuffixes = mapConfig?.entityFileSuffixes ?? [];
  const repoSuffixes = mapConfig?.repositorySuffixes ?? [];
  const repoBases = new Set(
    packs.flatMap((p) =>
      (p.rawSql ?? []).flatMap((r) =>
        (r.repositoryBases ?? []).map((name) => `${r.from}#${name}`),
      ),
    ),
  );
  const frameworkMethods = new Set(packs.flatMap((p) => p.frameworkMethods ?? []));
  const readers = compileEntityReaders(packs);
  const callReaders = readers.filter((r) => !r.decorator);
  const decoratorReaders = readers.filter((r) => r.decorator);
  const records: MapRecord[] = [];
  const eligible = new Set<string>();
  for (const f of paths) {
    if (!isEligibleMapSource(f)) continue;
    eligible.add(f);
    records.push({
      kind: "file",
      consumer,
      file: f,
      sha256: hash(files[f] ?? ""),
      ...(packDigest && {packDigest}),
    });
  }
  const checker = lang.checker;
  declareWrappers(checker, {
    names: new Set(mapConfig?.typeWrappers),
    listKeys: new Set(mapConfig?.listKeys),
    imported: new Map(
      packs.flatMap((p) =>
        (p.entityTypes ?? []).flatMap((x) =>
          x.names.map(
            (name) =>
              [`${x.from}#${name}`, x.list ? "list" : "single"] as const,
          ),
        ),
      ),
    ),
  });
  for (const sf of lang.sources) {
    const file = relative(sf);
    if (!eligible.has(file)) continue;
    const isEntityFile = matchesEntityFile(file, entitySuffixes);
    for (const stmt of sf.statements) {
      lang.tick();
      if (ts.isClassDeclaration(stmt) && stmt.name && isExported(stmt)) {
        const className = stmt.name.text;
        const p = place(stmt);
        const repo = detectRepository(
          lang,
          stmt,
          className,
          repoSuffixes,
          repoBases,
        );
        if (repo) {
          records.push({
            kind: "repository",
            consumer,
            file: p.file,
            line: p.line,
            name: className,
            ...(repo.owner ? { owner: repo.owner } : {}),
            via: repo.via,
          });
        } else {
          const decMatch = decoratorReaders.find((r) => {
            const [from, name] = r.origin.split("#");
            return Boolean(lang.decorator(stmt, { from, name }));
          });
          if (decMatch || isEntityFile) {
            const { fields, truncated } = extractEntityFields(checker, stmt);
            const singular = singularize(className).toLowerCase();
            records.push({
              kind: "entity",
              consumer,
              file: p.file,
              line: p.line,
              name: className,
              singular,
              plural: pluralize(singular),
              source: decMatch ? decMatch.source : "convention",
              fields,
              ...(truncated ? { truncated: true } : {}),
            });
          }
        }
        for (const member of stmt.members) {
          if (!ts.isMethodDeclaration(member) || !isPublicMethod(member)) continue;
          const mName = methodNameText(member.name);
          if (!mName) continue;
          const mp = place(member);
          const params = extractParams(checker, member);
          const returns = extractReturnShape(checker, member);
          const verb = leadingVerb(mName);
          records.push({
            kind: "method",
            consumer,
            file: mp.file,
            line: mp.line,
            container: className,
            name: mName,
            ...(verb ? { verb } : {}),
            ...(repo?.owner ? { owner: repo.owner } : {}),
            ...(frameworkMethods.has(mName) ? { framework: true } : {}),
            params,
            returns,
          });
        }
      } else if (
        ts.isFunctionDeclaration(stmt) &&
        stmt.name &&
        stmt.body &&
        isExported(stmt)
      ) {
        const fnName = stmt.name.text;
        const fp = place(stmt);
        const params = extractParams(checker, stmt);
        const returns = extractReturnShape(checker, stmt);
        const verb = leadingVerb(fnName);
        records.push({
          kind: "method",
          consumer,
          file: fp.file,
          line: fp.line,
          name: fnName,
          ...(verb ? { verb } : {}),
          params,
          returns,
        });
      } else if (ts.isVariableStatement(stmt) && isExported(stmt)) {
        for (const decl of stmt.declarationList.declarations) {
          if (!ts.isIdentifier(decl.name) || !decl.initializer) continue;
          const init = unbox(decl.initializer);
          if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
            const fnName = decl.name.text;
            const fp = place(decl);
            const params = extractParams(checker, init);
            const returns = extractReturnShape(checker, init);
            const verb = leadingVerb(fnName);
            records.push({
              kind: "method",
              consumer,
              file: fp.file,
              line: fp.line,
              name: fnName,
              ...(verb ? { verb } : {}),
              params,
              returns,
            });
            continue;
          }
          if (ts.isCallExpression(init) || ts.isNewExpression(init)) {
            const calleeOrigin = lang.origin(unbox(init.expression));
            const reader = calleeOrigin
              ? callReaders.find((r) => r.origin === calleeOrigin)
              : undefined;
            if (reader || isEntityFile) {
              const nameField = reader?.nameField ?? "name";
              const fieldsField = reader?.fieldsField ?? "properties";
              const rawFields = extractFieldsFromFactoryCall(init, fieldsField);
              const explicitName = readStringFieldFromCall(init, nameField);
              if (reader || explicitName || rawFields.length) {
                const entityName = explicitName ?? decl.name.text;
                const { fields, truncated } = capEntityFields(rawFields);
                const singular = singularize(entityName).toLowerCase();
                const ep = place(decl);
                records.push({
                  kind: "entity",
                  consumer,
                  file: ep.file,
                  line: ep.line,
                  name: entityName,
                  singular,
                  plural: pluralize(singular),
                  source: reader ? reader.source : "convention",
                  fields,
                  ...(truncated ? { truncated: true } : {}),
                });
              }
            }
          }
        }
      }
    }
  }
  return records;
}

export function assembleProjectMap(
  records: readonly MapRecord[],
  packRelease?: string,
): ProjectMap {
  const meta: MetaRecord = {
    kind: "meta",
    version: 2,
    ...(packRelease ? { packRelease } : {}),
  };
  return { meta, records: sortMapRecords(records) };
}
