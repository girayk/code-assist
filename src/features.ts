import ts from "typescript";
import { evaluateCandidates } from "./coverage";
import { Language, place, relative, walk } from "./language";
import { Context } from "./model";
import { Pack } from "./pack";
import {
  matchesCall,
  unwrapConstExpr,
  unwrapImportExpr,
  readMetadataArray,
} from "./features/expressions";
import {
  type FeatureBinding,
  tokenIdentity,
  customToken,
  mayMatch,
  extractRegistered,
} from "./features/tokens";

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
