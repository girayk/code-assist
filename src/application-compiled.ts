import ts from "typescript";
import { Context } from "./model";
import { Selector } from "./pack";
import {
  Language,
  Fields,
  Value,
  functionValue,
  Choice,
  identity,
  place,
  relative,
  unbox,
} from "./language";
import { type Class, checkAccess } from "./application-access";

// A test runner can replace an imported module by its specifier.
function replacesModule(lang: Language, sf: ts.SourceFile) {
  const imported = new Set(
    sf.statements.flatMap((st) =>
      ts.isImportDeclaration(st) && ts.isStringLiteralLike(st.moduleSpecifier)
        ? [st.moduleSpecifier.text]
        : [],
    ),
  );
  function visit(n: ts.Node): boolean {
    lang.tick();
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const arg = n.arguments[0] && unbox(n.arguments[0]);
      if (
        arg &&
        (ts.isStringLiteralLike(arg)
          ? arg.text.startsWith(".") || imported.has(arg.text)
          : ts.isCallExpression(arg) &&
            arg.expression.kind === ts.SyntaxKind.ImportKeyword)
      )
        return true;
    }
    return !!ts.forEachChild(n, visit);
  }
  return visit(sf);
}
export function checkCompiled(
  ctx: Context,
  lang: Language,
  entry: ts.CallExpression,
  s: NonNullable<Selector["compiled"]>,
  retainFactoryScope: boolean,
) {
  let end: ts.Node = entry;
  while (
    ts.isPropertyAccessExpression(end.parent) &&
    end.parent.expression === end &&
    ts.isCallExpression(end.parent.parent)
  )
    end = end.parent.parent;
  const dest = ts.isAwaitExpression(end.parent) ? end.parent.parent : undefined;
  const group =
    dest && ts.isVariableDeclaration(dest) && ts.isIdentifier(dest.name)
      ? dest.name.text
      : undefined;
  const c = ctx.partition(relative(entry), undefined, group);
  const gap = () =>
    c.gap("Unresolved compiled context", place(entry), [s.rule.id]);
  const data = entry.arguments[0] && lang.value(entry.arguments[0]);
  if (
    !(data instanceof Fields) ||
    data.opaque ||
    replacesModule(lang, entry.getSourceFile())
  )
    return gap();
  const owners = new Map<string, Class>();
  const seen = new Set<Class>();
  function concrete(item: Value): item is Class {
    return (
      !!item &&
      typeof item === "object" &&
      "kind" in item &&
      ts.isClassDeclaration(item) &&
      !!item.name &&
      !lang.modified(item)
    );
  }
  // A compiled container sees imports even for non-strict lookups. Refuse
  // ambiguous tokens, opaque registries and inherited module metadata.
  function collect(meta: Fields, depth: number): boolean {
    if (depth > 32 || meta.opaque) return false;
    const imports = meta.read(s.imports),
      members = meta.read(s.members);
    if (imports !== undefined) {
      if (!Array.isArray(imports)) return false;
      for (const mod of imports) {
        lang.tick();
        if (
          !concrete(mod) ||
          mod.heritageClauses?.length ||
          ts.getDecorators(mod)?.length !== 1
        )
          return false;
        if (seen.has(mod)) continue;
        seen.add(mod);
        const arg = lang.decorator(mod, s.module)?.arguments[0];
        const sub = arg && lang.value(arg);
        if (!(sub instanceof Fields) || !collect(sub, depth + 1)) return false;
      }
    }
    if (members === undefined) return true;
    if (!Array.isArray(members)) return false;
    for (const item of members) {
      lang.tick();
      if (!concrete(item)) return false;
      const key = identity(item)!;
      if (owners.has(key)) return false;
      owners.set(key, item);
    }
    return true;
  }
  if (!collect(data, 0)) return gap();
  // Only the last replacement per token is applied to the original owner.
  const originals = retainFactoryScope ? new Map(owners) : undefined;
  const staticKeys = new Set<string>();
  let cur = entry;
  function step(call: ts.CallExpression) {
    lang.tick();
    const prop = call.parent;
    if (
      !ts.isPropertyAccessExpression(prop) ||
      !ts.isCallExpression(prop.parent) ||
      prop.parent.expression !== prop ||
      ts.isOptionalChain(prop.parent)
    )
      return;
    return { name: prop.name.text, call: prop.parent };
  }
  for (;;) {
    const op = step(cur);
    if (!op) return gap();
    if (op.name === s.finish && op.call.arguments.length === 0) {
      checkAccess(
        c,
        lang,
        [op.call],
        {
          method: s.method,
          field: s.field,
          enum: s.enum,
          decorator: s.decorator,
          forbidden: [
            { member: s.forbidden[0], rule: s.rule },
            ...s.forbidden.slice(1).map((member) => ({ member, rule: s.rule })),
          ],
        },
        false,
        (key) => owners.get(key),
        staticKeys,
        s.callbacks,
      );
      return;
    }
    if (op.name !== s.override || op.call.arguments.length !== 1) return gap();
    const target = lang.value(op.call.arguments[0]);
    const key = identity(target);
    const replace = step(op.call);
    if (
      !key ||
      target instanceof Choice ||
      !replace ||
      replace.call.arguments.length !== 1 ||
      ts.isSpreadElement(replace.call.arguments[0])
    )
      return gap();
    const arg = replace.call.arguments[0];
    if (replace.name === s.value) {
      if (owners.has(key)) staticKeys.add(key);
    } else if (replace.name === s.replacement) {
      const cls = lang.value(arg);
      if (!concrete(cls)) return gap();
      if (owners.has(key)) {
        owners.set(key, cls);
        staticKeys.delete(key);
        if (!ts.getDecorators(cls)?.length && !cls.heritageClauses?.length)
          staticKeys.add(key);
      }
    } else if (replace.name === s.factory) {
      const opts = lang.value(arg);
      if (
        !(opts instanceof Fields) ||
        opts.opaque ||
        [...opts.keys()].some((k) => k !== s.callback)
      )
        return gap();
      const cb = functionValue(opts.read(s.callback));
      if (
        !cb ||
        typeof cb !== "object" ||
        !("kind" in cb) ||
        !(
          ts.isArrowFunction(cb) ||
          ts.isFunctionExpression(cb) ||
          ts.isFunctionDeclaration(cb) ||
          ts.isMethodDeclaration(cb)
        )
      )
        return gap();
      const original = originals?.get(key);
      if (original) {
        owners.set(key, original);
        staticKeys.delete(key);
      } else if (owners.has(key)) staticKeys.add(key);
    } else return gap();
    cur = replace.call;
  }
}
