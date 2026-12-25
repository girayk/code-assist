import ts from "typescript";
import { evaluateCandidates } from "./coverage";
import {
  Failure,
  Fields,
  Language,
  RegisteredSymbol,
  Value,
  identity,
  place,
  relative,
  unbox,
  walk,
} from "./language";
import { Context } from "./model";
import { Pack } from "./pack";

type FeatureBinding = NonNullable<Pack["features"]>[number];
type Origin = { from: string; name: string };
type ModuleNode = {
  cls: ts.ClassDeclaration;
  name: string;
  global: boolean;
  open: boolean;
  exportsOpen: boolean;
  provided: Set<string>;
  imported: Set<ts.ClassDeclaration>;
  exportedModules: Set<ts.ClassDeclaration>;
  reexportsFeature: boolean;
  custom: Set<string>;
  exportedCustom: Set<string>;
};

function matchesCall(lang: Language, callee: ts.Expression, target: Origin): boolean {
  const expr = unbox(callee);
  const dot = target.name.indexOf(".");
  if (dot === -1) {
    return lang.origin(expr) === `${target.from}#${target.name}`;
  }
  const base = target.name.slice(0, dot);
  const member = target.name.slice(dot + 1);
  return (
    ts.isPropertyAccessExpression(expr) &&
    expr.name.text === member &&
    lang.origin(unbox(expr.expression)) === `${target.from}#${base}`
  );
}

function unwrapConstExpr(lang: Language, node: ts.Expression): ts.Expression {
  let cur = unbox(node);
  for (let i = 0; i < 16 && ts.isIdentifier(cur); i++) {
    const decl = lang.declaration(cur);
    if (
      !decl ||
      !ts.isVariableDeclaration(decl) ||
      !decl.initializer ||
      !(decl.parent.flags & ts.NodeFlags.Const) ||
      lang.modified(decl)
    )
      break;
    cur = unbox(decl.initializer);
  }
  return cur;
}

function unwrapImportExpr(
  lang: Language,
  raw: ts.Expression,
  deferred?: Origin,
): ts.Expression {
  let cur = raw;
  for (let i = 0; i < 8; i++) {
    cur = unwrapConstExpr(lang, cur);
    if (ts.isAwaitExpression(cur)) {
      cur = cur.expression;
      continue;
    }
    if (
      deferred &&
      ts.isCallExpression(cur) &&
      !ts.isOptionalChain(cur) &&
      matchesCall(lang, cur.expression, deferred) &&
      cur.arguments.length >= 1
    ) {
      const fn = unbox(cur.arguments[0]);
      if (ts.isArrowFunction(fn) && !ts.isBlock(fn.body)) {
        cur = fn.body;
        continue;
      }
      if (
        (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) &&
        ts.isBlock(fn.body) &&
        fn.body.statements.length === 1 &&
        ts.isReturnStatement(fn.body.statements[0]) &&
        fn.body.statements[0].expression
      ) {
        cur = fn.body.statements[0].expression;
        continue;
      }
    }
    break;
  }
  return cur;
}

function resolveExprIdentity(
  lang: Language,
  expr: ts.Expression,
): { key: string; label: string } | undefined {
  let cur = unbox(expr);
  for (let i = 0; i < 16 && ts.isIdentifier(cur); i++) {
    const ext = lang.origin(cur);
    if (ext) return { key: "origin:" + ext, label: cur.text };
    const decl = lang.declaration(cur);
    if (!decl) return undefined;
    if (ts.isClassDeclaration(decl)) {
      const id = identity(decl);
      return id ? { key: "decl:" + id, label: decl.name?.text ?? id } : undefined;
    }
    if (
      ts.isVariableDeclaration(decl) &&
      decl.initializer &&
      (decl.parent.flags & ts.NodeFlags.Const) &&
      !lang.modified(decl)
    ) {
      const init = unbox(decl.initializer);
      if (ts.isIdentifier(init)) {
        cur = init;
        continue;
      }
      const isTopLevel =
        ts.isVariableDeclarationList(decl.parent) &&
        ts.isVariableStatement(decl.parent.parent) &&
        ts.isSourceFile(decl.parent.parent.parent);
      if (
        isTopLevel &&
        ts.isIdentifier(decl.name) &&
        (ts.isCallExpression(init) || ts.isNewExpression(init))
      ) {
        return {
          key: "const:" + relative(decl) + "#" + decl.name.text,
          label: decl.name.text,
        };
      }
      return undefined;
    }
    return undefined;
  }
  const ext = lang.origin(cur);
  if (ext) return { key: "origin:" + ext, label: cur.getText() };
  return undefined;
}

function tokenIdentity(
  lang: Language,
  expr: ts.Expression | undefined,
  val: Value,
): { key: string; label: string } | undefined {
  if (val instanceof Failure || val === undefined || val === null) {
    return expr ? resolveExprIdentity(lang, expr) : undefined;
  }
  if (typeof val === "string" && val.length) {
    return { key: "string:" + val, label: JSON.stringify(val) };
  }
  if (val instanceof RegisteredSymbol) {
    return { key: "symbol:" + val.key, label: val.key };
  }
  if (typeof val === "object" && "kind" in val && ts.isClassDeclaration(val)) {
    const id = identity(val);
    if (id) return { key: "decl:" + id, label: val.name?.text ?? id };
  }
  if (expr) return resolveExprIdentity(lang, expr);
  return undefined;
}

// A provider written by hand may use the token of a registration. Keep its
// text, or "" when the token is only known at runtime. Skip other tokens.
function customToken(lang: Language, expr: ts.Expression): string[] {
  const item = lang.value(expr);
  const token = item instanceof Fields ? item.read("provide") : item;
  const site = item instanceof Fields ? item.expressions.get("provide") : expr;
  if (typeof token === "string") return [JSON.stringify([null, token])];
  return token instanceof Failure && !(site && lang.origin(unbox(site)))
    ? [JSON.stringify([null, ""])]
    : [];
}

// Tokens may be built from the entity name. A class, its schema, its name and a
// token written by hand can then all mean the same entity.
function mayMatch(
  entry: string,
  channel: string,
  token: { key: string; label: string },
): boolean {
  const kind = (key: string) => key.slice(0, key.indexOf(":"));
  const [scope, key] = JSON.parse(entry) as [string | null, string];
  if (scope !== null)
    return (
      scope === channel &&
      (kind(key) !== kind(token.key) || key.endsWith("#" + token.label))
    );
  return (
    !key ||
    !["decl", "string"].includes(kind(token.key)) ||
    key.includes(token.label.replaceAll('"', ""))
  );
}

function extractRegistered(
  lang: Language,
  call: ts.CallExpression,
  reg: FeatureBinding["register"],
): { tokens: string[]; open: boolean } {
  if (call.arguments.some(ts.isSpreadElement)) return { tokens: [], open: true };
  if (!reg.rest) return registeredBy(lang, call, reg, reg.argument);
  // register(a, b, c): every argument from this one on is an entry.
  const all = call.arguments
    .slice(reg.argument)
    .map((_, i) => registeredBy(lang, call, reg, reg.argument + i));
  return {
    tokens: all.flatMap((x) => x.tokens),
    open: !all.length || all.some((x) => x.open),
  };
}

function registeredBy(
  lang: Language,
  call: ts.CallExpression,
  reg: FeatureBinding["register"],
  argument: number,
): { tokens: string[]; open: boolean } {
  const argExpr = call.arguments[argument];
  if (!argExpr) return { tokens: [], open: true };
  const argUnwrapped = unwrapConstExpr(lang, argExpr);

  // Resolve channel (either positional argument or object field).
  let channel = reg.channel?.fallback ?? "default";
  if (reg.channel) {
    let chVal: Value | undefined;
    if (reg.channel.argument !== undefined && call.arguments[reg.channel.argument]) {
      chVal = lang.value(call.arguments[reg.channel.argument]);
    }
    if (chVal === undefined && reg.channel.field) {
      const obj = lang.value(argUnwrapped);
      if (obj instanceof Fields) chVal = obj.read(reg.channel.field);
    }
    if (chVal !== undefined) {
      if (typeof chVal !== "string" || !chVal) return { tokens: [], open: true };
      channel = chVal;
    }
  }

  // Locate list of entity expressions/values.
  let itemExprs: ts.Expression[] | undefined;
  let itemVals: Value[] | undefined;
  if (reg.entitiesField && ts.isObjectLiteralExpression(argUnwrapped)) {
    if (argUnwrapped.properties.some(ts.isSpreadAssignment))
      return { tokens: [], open: true };
    const prop = argUnwrapped.properties.find(
      (p): p is ts.PropertyAssignment | ts.ShorthandPropertyAssignment =>
        (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) &&
        (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)) &&
        p.name.text === reg.entitiesField,
    );
    if (!prop) return { tokens: [], open: true };
    const init = unwrapConstExpr(
      lang,
      ts.isPropertyAssignment(prop) ? prop.initializer : prop.name,
    );
    if (ts.isArrayLiteralExpression(init)) {
      if (init.elements.some((e) => ts.isSpreadElement(e) || ts.isOmittedExpression(e)))
        return { tokens: [], open: true };
      itemExprs = [...init.elements];
    } else {
      const v = lang.value(init);
      if (!Array.isArray(v)) return { tokens: [], open: true };
      itemVals = v;
    }
  } else if (reg.list) {
    if (ts.isArrayLiteralExpression(argUnwrapped)) {
      if (
        argUnwrapped.elements.some(
          (e) => ts.isSpreadElement(e) || ts.isOmittedExpression(e),
        )
      )
        return { tokens: [], open: true };
      itemExprs = [...argUnwrapped.elements];
    } else {
      const v = lang.value(argUnwrapped);
      if (!Array.isArray(v)) return { tokens: [], open: true };
      itemVals = v;
    }
  } else {
    itemExprs = [argUnwrapped];
  }

  const tokens: string[] = [];
  let open = false;
  if (itemExprs) {
    for (const el of itemExprs) {
      lang.tick();
      let targetExpr: ts.Expression | undefined = el;
      let val: Value;
      if (reg.field) {
        const obj = lang.value(el);
        if (!(obj instanceof Fields)) {
          open = true;
          continue;
        }
        val = obj.read(reg.field);
        targetExpr = obj.expressions.get(reg.field);
      } else {
        val = lang.value(el);
      }
      const id = tokenIdentity(lang, targetExpr, val);
      if (!id) open = true;
      else tokens.push(JSON.stringify([channel, id.key]));
    }
  } else if (itemVals) {
    for (const v of itemVals) {
      lang.tick();
      const val = reg.field
        ? v instanceof Fields
          ? v.read(reg.field)
          : undefined
        : v;
      const expr = reg.field && v instanceof Fields ? v.expressions.get(reg.field) : undefined;
      const id = tokenIdentity(lang, expr, val);
      if (!id) open = true;
      else tokens.push(JSON.stringify([channel, id.key]));
    }
  }
  return { tokens, open };
}

function readMetadataArray(
  lang: Language,
  metaObj: ts.Expression,
  field: string,
): { present: boolean; elements?: ts.Expression[]; open: boolean } {
  const unwrapped = unwrapConstExpr(lang, metaObj);
  if (!ts.isObjectLiteralExpression(unwrapped))
    return { present: false, open: true };
  if (unwrapped.properties.some(ts.isSpreadAssignment))
    return { present: false, open: true };
  const prop = unwrapped.properties.find(
    (p): p is ts.PropertyAssignment | ts.ShorthandPropertyAssignment =>
      (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) &&
      (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)) &&
      p.name.text === field,
  );
  if (!prop) return { present: false, open: false };
  const initExpr = ts.isPropertyAssignment(prop)
    ? unwrapConstExpr(lang, prop.initializer)
    : unwrapConstExpr(lang, prop.name);
  if (!ts.isArrayLiteralExpression(initExpr))
    return { present: true, open: true };
  if (
    initExpr.elements.some(
      (e) => ts.isSpreadElement(e) || ts.isOmittedExpression(e),
    )
  )
    return { present: true, open: true };
  return { present: true, elements: [...initExpr.elements], open: false };
}

function checkOneFeature(c: Context, lang: Language, spec: FeatureBinding, index: number) {
  const modules = new Map<ts.ClassDeclaration, ModuleNode>();
  const classToModules = new Map<ts.ClassDeclaration, Set<ModuleNode>>();
  const addMember = (cls: ts.ClassDeclaration, mod: ModuleNode) => {
    let set = classToModules.get(cls);
    if (!set) {
      set = new Set();
      classToModules.set(cls, set);
    }
    set.add(mod);
  };

  // Pass 1: discover container modules.
  const pendingModules: { cls: ts.ClassDeclaration; meta?: ts.Expression; mod: ModuleNode }[] = [];
  for (const source of lang.program.getSourceFiles()) {
    if (source.isDeclarationFile) continue;
    walk(source, (node) => {
      lang.tick();
      if (!ts.isClassDeclaration(node)) return;
      const dec = lang.decorator(node, spec.container);
      if (!dec) return;
      const mod: ModuleNode = {
        cls: node,
        name: node.name?.text ?? relative(node),
        global: !!(spec.global && lang.decorator(node, spec.global)),
        open: dec.arguments.length === 0,
        exportsOpen: dec.arguments.length === 0,
        provided: new Set(),
        imported: new Set(),
        exportedModules: new Set(),
        reexportsFeature: false,
        custom: new Set(),
        exportedCustom: new Set(),
      };
      modules.set(node, mod);
      pendingModules.push({ cls: node, meta: dec.arguments[0], mod });
    });
  }

  // Pass 2: populate imports, exports, and members.
  const featureModuleOrigin = spec.register.module
    ? `${spec.register.module.from}#${spec.register.module.name}`
    : undefined;
  const resolveClass = (expr: ts.Expression): ts.ClassDeclaration | undefined => {
    const u = unwrapImportExpr(lang, expr, spec.deferred);
    const decl = lang.declaration(u);
    if (decl && ts.isClassDeclaration(decl)) return decl;
    const val = lang.value(u);
    if (val && typeof val === "object" && "kind" in val && ts.isClassDeclaration(val))
      return val;
    return undefined;
  };

  for (const { meta, mod } of pendingModules) {
    if (!meta) continue;
    const imp = readMetadataArray(lang, meta, spec.imports);
    if (imp.open) mod.open = true;
    for (const el of imp.elements ?? []) {
      lang.tick();
      const u = unwrapImportExpr(lang, el, spec.deferred);
      if (
        ts.isCallExpression(u) &&
        !ts.isOptionalChain(u) &&
        matchesCall(lang, u.expression, spec.register.call)
      ) {
        const reg = extractRegistered(lang, u, spec.register);
        if (reg.open) mod.open = true;
        for (const t of reg.tokens) mod.provided.add(t);
        continue;
      }
      const targetCls = resolveClass(u);
      if (targetCls && modules.has(targetCls)) {
        mod.imported.add(targetCls);
      } else {
        // Unknown/external dynamic module import could re-export the feature.
        mod.open = true;
        // The dynamic form of a local module can add imports and exports to
        // that module.
        walk(u, (n) => {
          const decl = ts.isIdentifier(n) && lang.declaration(n);
          const target =
            decl && ts.isClassDeclaration(decl) && modules.get(decl);
          if (!target) return;
          target.open = true;
          const added = readMetadataArray(lang, u, spec.exports);
          if (added.present || added.open) target.exportsOpen = true;
        });
      }
    }

    const exp = readMetadataArray(lang, meta, spec.exports);
    if (exp.open) mod.exportsOpen = true;
    for (const el of exp.elements ?? []) {
      lang.tick();
      const u = unwrapImportExpr(lang, el, spec.deferred);
      if (featureModuleOrigin && lang.origin(u) === featureModuleOrigin) {
        mod.reexportsFeature = true;
        continue;
      }
      if (
        ts.isCallExpression(u) &&
        !ts.isOptionalChain(u) &&
        matchesCall(lang, u.expression, spec.register.call)
      ) {
        const reg = extractRegistered(lang, u, spec.register);
        if (reg.open) mod.exportsOpen = true;
        for (const t of reg.tokens) mod.provided.add(t);
        mod.reexportsFeature = true;
        continue;
      }
      const targetCls = resolveClass(u);
      if (targetCls && modules.has(targetCls)) {
        mod.exportedModules.add(targetCls);
        continue;
      }
      for (const t of customToken(lang, u)) mod.exportedCustom.add(t);
      if (!targetCls && mod.open && lang.origin(u)) {
        mod.exportsOpen = true;
      }
    }

    for (const listName of spec.memberLists) {
      const mem = readMetadataArray(lang, meta, listName);
      if (!mem.elements) continue;
      for (const el of mem.elements) {
        lang.tick();
        const direct = resolveClass(el);
        if (direct) {
          addMember(direct, mod);
          continue;
        }
        for (const t of customToken(lang, el)) mod.custom.add(t);
        const u = unwrapConstExpr(lang, el);
        if (ts.isObjectLiteralExpression(u)) {
          const useClass = u.properties.find(
            (p): p is ts.PropertyAssignment =>
              ts.isPropertyAssignment(p) &&
              (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)) &&
              p.name.text === "useClass",
          );
          if (useClass) {
            const cDecl = resolveClass(useClass.initializer);
            if (cDecl) addMember(cDecl, mod);
          }
        }
      }
    }
  }

  const globals = [...modules.values()].filter((m) => m.global);
  function exported(
    mod: ModuleNode,
    seen = new Set<ModuleNode>(),
  ): { tokens: Set<string>; open: boolean } {
    if (seen.has(mod)) return { tokens: new Set(), open: false };
    seen.add(mod);
    const tokens = new Set<string>(mod.exportedCustom);
    let open = mod.exportsOpen || (mod.open && mod.reexportsFeature);
    if (mod.reexportsFeature) {
      for (const t of mod.provided) tokens.add(t);
    }
    for (const childCls of mod.exportedModules) {
      const child = modules.get(childCls);
      if (!child) continue;
      const sub = exported(child, seen);
      if (sub.open) open = true;
      for (const t of sub.tokens) tokens.add(t);
    }
    return { tokens, open };
  }

  function visible(mod: ModuleNode): { tokens: Set<string>; open: boolean } {
    const tokens = new Set<string>([...mod.provided, ...mod.custom]);
    let open = mod.open;
    for (const impCls of mod.imported) {
      const imp = modules.get(impCls);
      if (!imp) continue;
      const sub = exported(imp);
      if (sub.open) open = true;
      for (const t of sub.tokens) tokens.add(t);
    }
    for (const g of globals) {
      if (g === mod) continue;
      const sub = exported(g);
      if (sub.open) open = true;
      for (const t of sub.tokens) tokens.add(t);
    }
    return { tokens, open };
  }

  // Pass 3: collect all injection decorators on parameters and properties.
  type Candidate = {
    key: string;
    cls: ts.ClassDeclaration;
    dec: ts.CallExpression;
  };
  const candidates: Candidate[] = [];
  for (const source of lang.program.getSourceFiles()) {
    if (source.isDeclarationFile) continue;
    walk(source, (node) => {
      lang.tick();
      if (!ts.isClassDeclaration(node)) return;
      for (const member of node.members) {
        if (ts.isConstructorDeclaration(member)) {
          for (const param of member.parameters) {
            const dec = lang.decorator(param, spec.inject.decorator);
            if (!dec) continue;
            const key = JSON.stringify([
              "feature",
              index,
              relative(dec),
              dec.getStart(),
            ]);
            c.plan.expect(key, [spec.rule]);
            candidates.push({ key, cls: node, dec });
          }
        } else if (ts.isPropertyDeclaration(member)) {
          const dec = lang.decorator(member, spec.inject.decorator);
          if (!dec) continue;
          const key = JSON.stringify([
            "feature",
            index,
            relative(dec),
            dec.getStart(),
          ]);
          c.plan.expect(key, [spec.rule]);
          candidates.push({ key, cls: node, dec });
        }
      }
    });
  }

  c.plan.declare([spec.rule]);
  const domainName = "feature injections #" + index;
  c.plan.domain(
    domainName,
    candidates.map((x) => x.key),
  );

  const planned = candidates.map(({ key, cls, dec }) => () => {
    c.plan.scanned(domainName, key);
    const p = place(dec);
    const scoped = c.candidate(key).partition(p.file, spec.rule.id);
    const owners = classToModules.get(cls);
    if (!owners?.size) {
      scoped.inapplicable(spec.rule, p);
      return;
    }
    if (dec.arguments.some(ts.isSpreadElement)) {
      scoped.gap("Unresolved spread argument in " + spec.inject.decorator.name, p, [
        spec.rule.id,
      ]);
      scoped.check(spec.rule, key, p, false, spec.rule.requirement ?? "");
      return;
    }
    const argExpr = dec.arguments[spec.inject.argument];
    const token = argExpr ? tokenIdentity(lang, argExpr, lang.value(argExpr)) : undefined;
    let channel = spec.inject.channel?.fallback ?? "default";
    let badChannel = false;
    if (spec.inject.channel && dec.arguments[spec.inject.channel.argument]) {
      const chVal = lang.value(dec.arguments[spec.inject.channel.argument]);
      if (typeof chVal === "string" && chVal) channel = chVal;
      else badChannel = true;
    }
    if (!token || badChannel) {
      scoped.gap("Unresolved token in " + spec.inject.decorator.name, p, [
        spec.rule.id,
      ]);
      scoped.check(spec.rule, key, p, false, spec.rule.requirement ?? "");
      return;
    }
    const lookupKey = JSON.stringify([channel, token.key]);
    const missingIn: string[] = [];
    let uncertain = false;
    // Another decorator can make the parameter optional or replace the token.
    const decorated = dec.parent.parent;
    const combined =
      ts.canHaveDecorators(decorated) &&
      ts.getDecorators(decorated)!.length > 1;
    for (const mod of [...owners].sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    )) {
      const vis = visible(mod);
      if (vis.tokens.has(lookupKey)) continue;
      if (
        vis.open ||
        combined ||
        [...vis.tokens].some((t) => mayMatch(t, channel, token))
      )
        uncertain = true;
      else missingIn.push(mod.name);
    }
    const subject = JSON.stringify([
      cls.name?.text ?? relative(cls),
      channel,
      token.key,
    ]);
    if (missingIn.length) {
      const msg =
        `${token.label} (context: ${channel}) is not registered via ${spec.register.call.name} in ` +
        missingIn.join(", ");
      scoped.check(spec.rule, subject, p, true, msg);
    } else if (uncertain) {
      scoped.gap(
        `Unproven registration of ${token.label} in ${cls.name?.text ?? relative(cls)}`,
        p,
        [spec.rule.id],
      );
      scoped.check(spec.rule, subject, p, false, spec.rule.requirement ?? "");
    } else {
      scoped.check(spec.rule, subject, p, false, spec.rule.requirement ?? "");
    }
  });

  evaluateCandidates(planned);
}

export function checkFeatures(
  c: Context,
  lang: Language,
  specs: NonNullable<Pack["features"]>,
) {
  for (let i = 0; i < specs.length; i++) {
    checkOneFeature(c, lang, specs[i], i);
  }
}
