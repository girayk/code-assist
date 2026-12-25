import { evaluateCandidates } from "./coverage";
import { checkApplicationCalls } from "./application-calls";
import { checkHttp } from "./http";
import ts from "typescript";
import { reachedEntry } from "./receivers";
import { accepts } from "./items";
import {
  declaredLifetime,
  checkAccess,
  checkHandlers,
  moduleOrigin,
  loadedFiles,
  passesOn,
  reaches,
} from "./application";
import { append, Context, hash } from "./model";
import { Pack, Rule, scopeRules } from "./pack";
import {
  Language,
  functionValue,
  guaranteedCallable,
  guaranteedPresent,
  Value,
  Fields,
  Failure,
  Choice,
  identity,
  settled,
  unbox,
  place,
  relative,
} from "./language";

type Scope = NonNullable<Pack["scope"]>;
type Class = ts.ClassDeclaration;
type Owner = Class | ts.CallExpression;
const cls = (v: Value): v is Class =>
  !!v && typeof v === "object" && "kind" in v && ts.isClassDeclaration(v);
type Registration = {
  unit: Unit;
  key: string;
  owner?: Class;
  alias?: string;
  aliasInput?: Value;
  site: ts.Node;
  inputs?: Value[];
  metadata?: Fields;
  comparisonKey?: string;
};
type Ref = Class | Fields;
type Unit = {
  id: string;
  group: string;
  node: Owner;
  imports: Ref[];
  importSlots: (Ref | undefined)[];
  exports: Set<string>;
  entries: Map<string, Registration>;
  handlers: Class[];
  open: boolean;
  openMembers: boolean;
  serviceImports: Set<string>;
  opaqueServices: boolean;
  // Inputs of imported dependency modules, and gaps of any other kind.
  external: ts.Expression[];
  // Calls to a module that is known to provide only one service.
  services: ts.Expression[];
  incomplete: boolean;
  // A registration whose key cannot be read may be any class. An unsure one
  // has an implementation that cannot be read, but answers only for its key.
  hidden: boolean;
  unsure: Set<string>;
  global: boolean;
  conditionalGlobal: boolean;
  lists: Map<string, Value[]>;
};
const sharedKey = (name: string, slot: number) => "multi:" + name + "#" + slot;
function isShared(
  lang: Language,
  item: Fields,
  field: string,
  token: { from: string; name: string },
) {
  const expr = item.expressions.get(field);
  return (
    item.read(field) === token.name ||
    (!!expr && lang.origin(unbox(expr)) === token.from + "#" + token.name)
  );
}
export function scopes(
  c: Context,
  lang: Language,
  s: Scope,
  metadata: ReadonlySet<string>,
  dependency: (spec: string) => boolean,
) {
  const units = new Map<Ref, Unit>(),
    roots = new Set<Ref>();
  const inlines = new Map<Fields, { call: ts.CallExpression; id: string }>();
  const declarations = new Map<
    Class,
    { decl: ts.CallExpression; data: Value }
  >();
  const rewrittenMetadata = new Set<Class>();
  const conditionalGlobals = new Set<Class>();
  // `undefined` stands for a class that could not be resolved.
  const rewrittenHandlers = new Set<Class | undefined>();
  const boots = new Map<Ref, ts.CallExpression[]>();
  let uncertainRoots = false;
  const pending = new Set<Ref>();
  const anchors = new Map<Fields, string>();
  const copies = new Map<string, number>();
  function anchor(item: Fields, site: ts.Node, parent: string) {
    const binding = lang.bindings.get(item);
    if (binding) return hash(JSON.stringify(["binding", binding]));
    // Base class identity is part of the final id. Anchor anonymous instances
    // to what they register, independently of unrelated option values, input
    // requests, comments, import order and the spelling of the factory call.
    const keys = (field: string) => {
      const items = item.read(field);
      if (!Array.isArray(items)) return [];
      return items
        .map((value) => {
          lang.tick();
          return (
            identity(
              value instanceof Fields
                ? (base(value) ?? value.read(s.registration.key))
                : value,
            ) ?? "?"
          );
        })
        .sort();
    };
    return hash(
      JSON.stringify([
        "inline",
        parent,
        relative(site),
        keys(s.members),
        keys(s.exports),
        keys(s.handlers),
      ]),
    );
  }
  function base(ref: Ref) {
    if (cls(ref)) return ref;
    const target = s.dynamic && ref.read(s.dynamic.target);
    return cls(target) ? target : undefined;
  }
  function reference(v: Value, site: ts.Node, parent: string) {
    if (s.awaitImports) v = settled(v);
    const item = lang.deferred(v, s.deferred);
    // A thunk may allocate a fresh object on each visit. Follow deferred
    // dynamic modules only when their shared object identity is known.
    if (
      item !== v &&
      !cls(item) &&
      !(item instanceof Fields && lang.bindings.has(item))
    )
      return;
    if ((cls(item) || item instanceof Fields) && base(item)) {
      if (item instanceof Fields && !anchors.has(item))
        anchors.set(item, anchor(item, site, parent));
      pending.add(item);
      return item;
    }
  }
  const dec = lang.decorator.bind(lang);
  const inheritance = new Map<Class, { chain: Class[]; complete: boolean }>();
  function hierarchy(owner: Class) {
    let result = inheritance.get(owner);
    if (result) return result;
    const chain: Class[] = [owner];
    let complete = true;
    if (s.inheritance)
      for (;;) {
        lang.tick();
        const parent = chain
          .at(-1)!
          .heritageClauses?.find(
            (x) => x.token === ts.SyntaxKind.ExtendsKeyword,
          )?.types[0];
        if (!parent) break;
        const decl = lang.value(parent.expression);
        if (
          !cls(decl) ||
          !lang.local(decl.getSourceFile()) ||
          chain.includes(decl) ||
          chain.length >= 32
        ) {
          complete = false;
          break;
        }
        chain.push(decl);
      }
    result = { chain, complete };
    inheritance.set(owner, result);
    return result;
  }
  function instance(member: ts.ClassElement) {
    return (
      !ts.canHaveModifiers(member) ||
      !ts
        .getModifiers(member)
        ?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)
    );
  }
  function* effectiveMethods(owner: Class) {
    const seen = new Set<string>();
    for (const cls of s.inheritance?.methods
      ? hierarchy(owner).chain
      : [owner]) {
      for (const member of cls.members) {
        lang.tick();
        if (
          !instance(member) ||
          !member.name ||
          !(ts.isIdentifier(member.name) || ts.isStringLiteralLike(member.name))
        )
          continue;
        if (ts.isMethodDeclaration(member) && !member.body) continue;
        const name = member.name.text;
        if (seen.has(name)) continue;
        seen.add(name);
        if (ts.isMethodDeclaration(member)) yield member;
      }
    }
  }
  const r = s.registration;
  const multiToken = (expr: ts.Expression | undefined) => {
    if (!expr || !s.lookup.multiTokens) return;
    const origin = lang.origin(unbox(expr));
    return s.lookup.multiTokens.find((t) => origin === t.from + "#" + t.name)
      ?.name;
  };
  const reflectMember = (e: ts.Expression) => {
    const target = ts.isPropertyAccessExpression(e) && unbox(e.expression);
    return target && ts.isIdentifier(target) && target.text === "Reflect"
      ? (e as ts.PropertyAccessExpression).name.text
      : undefined;
  };
  for (const sf of lang.sources) {
    lang.syntax(sf).scopes.forEach((n) => {
      lang.tick();
      if (ts.isCallExpression(n) && ts.isCallExpression(n.expression)) {
        const origin = lang.origin(n.expression.expression);
        const changes =
          origin === s.decorator.from + "#" + s.decorator.name
            ? rewrittenMetadata
            : origin === s.global.from + "#" + s.global.name
              ? conditionalGlobals
              : (s.routes &&
                    origin === s.routes.owner.from + "#" + s.routes.owner.name) ||
                  reflectMember(n.expression.expression) === "metadata"
                ? rewrittenHandlers
                : undefined;
        if (changes) {
          const owner = n.arguments[0] && lang.value(n.arguments[0]);
          if (cls(owner)) changes.add(owner);
          else if (origin && changes === rewrittenHandlers)
            rewrittenHandlers.add(undefined);
        }
      }
      if (ts.isCallExpression(n)) {
        const name = reflectMember(n.expression);
        const target =
          name === "decorate"
            ? n.arguments[1]
            : name === "defineMetadata"
              ? n.arguments[2]
              : undefined;
        const owner = target && lang.value(target);
        if (cls(owner)) rewrittenHandlers.add(owner);
      }
      if (
        ts.isCallExpression(n) &&
        ts.isPropertyAccessExpression(n.expression) &&
        s.methods.includes(n.expression.name.text) &&
        lang.origin(n.expression.expression) ===
          s.entry.from + "#" + s.entry.name
      ) {
        if (!reachedEntry(lang, n)) {
          uncertainRoots = true;
          c.partition(relative(n)).gap(
            "Unverified application startup",
            place(n),
          );
          return;
        }
        const arg = n.arguments[0];
        const raw = arg && lang.value(arg);
        const data = s.awaitImports ? settled(raw) : raw;
        let v = arg && reference(data, arg, "entry");
        if (
          !v &&
          s.inline &&
          data instanceof Fields &&
          !data.opaque &&
          !s.inline.exclude.some((k) => data.has(k))
        ) {
          const parent = ts.isAwaitExpression(n.parent)
            ? n.parent.parent
            : n.parent;
          const label =
            ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)
              ? parent.name.text
              : "";
          const id = JSON.stringify([
            "entry",
            relative(n),
            n.expression.name.text,
            label,
          ]);
          const keys = new Set([s.imports, s.members, s.handlers, s.exports]);
          let valid = true;
          const fields = [...data.keys()].map((field) => {
            const key = JSON.stringify([
              "inline",
              relative(n),
              n.getStart(),
              field,
            ]);
            c.plan.expect(key, [s.inline!.rule]);
            return { field, key };
          });
          for (const { field, key } of fields) {
            lang.tick();
            const invalid = !keys.has(field);
            valid &&= !invalid;
            c.partition(id)
              .candidate(key)
              .check(
                s.inline.rule,
                JSON.stringify([id, field]),
                place(arg),
                invalid,
                "Invalid metadata property " + field,
              );
          }
          if (!valid) return;
          // Every inline entry gets its own root even when the metadata
          // object is reused. Keep referenced modules interned as usual.
          v = new Fields(data);
          inlines.set(v, { call: n, id });
          pending.add(v);
        }
        if (v) {
          roots.add(v);
          const boot = boots.get(v) ?? [];
          boot.push(n);
          boots.set(v, boot);
        } else {
          uncertainRoots = true;
          c.gap("Unknown application entry", place(n));
        }
      }
      if (!ts.isClassDeclaration(n)) return;
      const route = s.routes;
      const owner = route && dec(n, route.owner);
      if (owner && route) {
        const base = owner.arguments[0] ? lang.value(owner.arguments[0]) : "";
        for (const m of effectiveMethods(n))
          for (const method of route.methods) {
            const call = dec(m, method);
            if (!call) continue;
            const arg = call.arguments[0] ? lang.value(call.arguments[0]) : "";
            if (typeof base === "string" && typeof arg === "string")
              c.observe(
                place(m),
                "route",
                method.name +
                  " /" +
                  [base, arg].filter(Boolean).join("/").replace(/^\/+/, ""),
                n.name?.text,
              );
            else c.observe(place(m), "route", method.name, "unknown");
          }
      }
      const decl = dec(n, s.decorator);
      if (!decl) return;
      const data = decl.arguments[0] && lang.value(decl.arguments[0]);
      declarations.set(n, { decl, data });
      pending.add(n);
    });
    c.plan.scanned("scope sources", relative(sf));
  }
  c.plan.scanned("scope discovery", "sources");
  // Imported dynamic objects can extend the worklist during collection.
  // Intern by the actual metadata object. Two invocations of the same factory
  // may expose different registrations. A shared const keeps one identity.
  for (const ref of pending) {
    lang.tick();
    const inline = ref instanceof Fields ? inlines.get(ref) : undefined;
    const n = inline?.call ?? base(ref);
    if (!n || !lang.local(n.getSourceFile())) continue;
    const moduleClass = ts.isClassDeclaration(n) ? n : undefined;
    const ancestry =
      moduleClass && s.inheritModuleMetadata
        ? hierarchy(moduleClass)
        : { chain: moduleClass ? [moduleClass] : [], complete: true };
    const layers = ancestry.chain.map((item) => declarations.get(item));
    if (moduleClass && !layers.some(Boolean) && !s.registerModuleClass)
      continue;
    const decl = moduleClass ? (layers.find((layer) => layer)?.decl ?? n) : n;
    const moduleData = (field: string) => {
      if (!moduleClass)
        return ref instanceof Fields ? ref.read(field) : undefined;
      for (const layer of layers) {
        if (!layer) continue;
        if (!(layer.data instanceof Fields))
          return new Failure("Unresolved module metadata");
        if (layer.data.has(field) || layer.data.opaque)
          return layer.data.read(field);
      }
    };
    const global = ancestry.chain.some((owner) => !!dec(owner, s.global));
    const extra = !inline && ref instanceof Fields ? ref : undefined;
    const flag = extra && s.dynamic ? extra.read(s.dynamic.global) : undefined;
    let id = inline?.id ?? identity(n)!;
    if (extra) id += "#instance:" + anchors.get(extra)!;
    // Keep object identity in the graph. Compare equivalent instances as a
    // multiset so that reordering them cannot create fresh violations.
    const group = id;
    if (extra) {
      const copy = copies.get(id) ?? 0;
      copies.set(id, copy + 1);
      if (copy) id += ":" + copy;
    }
    const openMembers =
      !ancestry.complete ||
      !!extra?.opaque ||
      (!!moduleClass && !layers.some(Boolean)) ||
      ancestry.chain.some((owner) => rewrittenMetadata.has(owner)) ||
      (!moduleClass && ref instanceof Fields && ref.opaque) ||
      ancestry.chain.some((owner) =>
        ts
          .getDecorators(owner)
          ?.some(
            (d) =>
              d.expression !== declarations.get(owner)?.decl &&
              d.expression !== dec(owner, s.global),
          ),
      ) ||
      layers.some(
        (layer) =>
          layer && (!(layer.data instanceof Fields) || layer.data.opaque),
      );
    const u: Unit = {
      node: n,
      group,
      id,
      lists: new Map(),
      entries: new Map(),
      imports: [],
      importSlots: [],
      exports: new Set(),
      handlers: [],
      open: openMembers,
      openMembers,
      serviceImports: new Set(),
      opaqueServices: false,
      external: [],
      services: [],
      incomplete: false,
      hidden: false,
      unsure: new Set(),
      conditionalGlobal:
        !global &&
        flag !== true &&
        (ancestry.chain.some((x) => conditionalGlobals.has(x)) ||
          (flag !== undefined && typeof flag !== "boolean")),
      global: global || flag === true,
    };
    units.set(ref, u);
    function list(field: string) {
      const values: Value[] = [],
        locations: ts.Node[] = [];
      for (const input of [moduleData(field), extra?.read(field)]) {
        if (!Array.isArray(input)) {
          if (input !== undefined) {
            u.open = true;
            if (field === s.members) u.openMembers = true;
          }
          continue;
        }
        for (const [i, item] of input.entries()) {
          lang.tick();
          values.push(item);
          locations.push(lang.sites.get(input)?.[i] ?? decl);
        }
      }
      lang.sites.set(values, locations);
      u.lists.set(field, values);
      return values;
    }
    // Only the module's own registrations stay unknown.
    const external = (node?: ts.Node) => {
      if (
        node &&
        ts.isExpression(node) &&
        dependency(moduleOrigin(lang, node)?.split("#")[0] ?? "")
      )
        u.external.push(node);
      else u.open = true;
    };
    const imports = list(s.imports);
    for (const [i, v] of imports.entries()) {
      const child = reference(v, lang.sites.get(imports)?.[i] ?? decl, u.group);
      u.importSlots.push(child);
      if (child) u.imports.push(child);
      else {
        const node = lang.sites.get(imports)?.[i];
        const origin =
          node && ts.isExpression(node) ? lang.origin(unbox(node)) : undefined;
        if (
          node &&
          ts.isExpression(node) &&
          origin &&
          s.applicationCalls?.some(
            (x) =>
              x.service?.providedBy &&
              origin ===
                x.service.providedBy.from + "#" + x.service.providedBy.name,
          )
        ) {
          u.serviceImports.add(origin);
          u.services.push(node);
        } else external(node);
      }
    }
    for (const v of list(s.handlers))
      if (cls(v) && lang.local(v.getSourceFile())) u.handlers.push(v);
      else u.open = true;
    const exported = list(s.exports);
    for (const [i, v] of exported.entries()) {
      const item = lang.deferred(v, s.deferred);
      const key = identity(
        item instanceof Fields ? (base(item) ?? item.read(r.key)) : item,
      );
      if (key) u.exports.add(key);
      else external(lang.sites.get(exported)?.[i]);
    }
    if (moduleClass && s.registerModuleClass) {
      const key = identity(moduleClass)!;
      u.entries.set(key, {
        unit: u,
        key,
        owner: moduleClass,
        site: moduleClass,
      });
    }
    const members = list(s.members);
    for (const [slot, v] of members.entries()) {
      const custom = v instanceof Fields ? v : undefined;
      const shared =
        custom &&
        (s.lookup.multiTokens?.find((t) => isShared(lang, custom, r.key, t)) ??
          s.sharedBindings?.find((spec) =>
            isShared(lang, custom, r.key, spec.token),
          )?.token);
      // Independent multi-bindings still contribute class and factory requests.
      const key = shared
        ? sharedKey(shared.name, slot)
        : identity(custom ? custom.read(r.key) : v);
      // Only the selected binding can contribute dependencies. Presence
      // matters for value bindings even when the actual value is undefined.
      const binding = custom
        ? r.priority.find((k) =>
            k === "value"
              ? custom.opaque || custom.has(r.value)
              : custom.read(r[k]) != null,
          )
        : "implementation";
      const owner = custom
        ? binding === "implementation"
          ? custom.read(r.implementation)
          : undefined
        : v;
      const aliasInput =
        custom && binding === "alias"
          ? (multiToken(custom.expressions.get(r.alias)) ??
            custom.read(r.alias))
          : undefined;
      // Register the effective target but keep the original request for the
      // lookup plan, including deferred and unresolved aliases.
      const alias = identity(lang.deferred(aliasInput, s.deferred));
      if (binding === "alias" && !alias) u.open = u.openMembers = true;
      const implExpr =
        custom && binding === "implementation"
          ? custom.expressions.get(r.implementation)
          : undefined;
      const opaqueImpl =
        !!custom &&
        binding === "implementation" &&
        (!cls(owner) || !lang.local(owner.getSourceFile())) &&
        !!implExpr &&
        guaranteedCallable(lang, implExpr);
      const factoryExpr =
        custom && binding === "factory"
          ? custom.expressions.get(r.factory)
          : undefined;
      const opaqueFactory =
        !!custom &&
        binding === "factory" &&
        custom.read(r.factory) instanceof Failure &&
        !!factoryExpr &&
        guaranteedCallable(lang, factoryExpr);
      if (
        !key ||
        !binding ||
        (binding === "implementation" &&
          (!cls(owner) || !lang.local(owner.getSourceFile())) &&
          !opaqueImpl) ||
        (custom && binding === "value" && !custom.has(r.value)) ||
        (custom &&
          binding === "factory" &&
          custom.read(r.factory) instanceof Failure &&
          !opaqueFactory)
      ) {
        if (key && binding) u.unsure.add(key);
        else u.hidden = true;
        u.openMembers = true;
        continue;
      }
      if (opaqueImpl || opaqueFactory) u.unsure.add(key);
      if (u.entries.has(key)) u.open = u.openMembers = true;
      const site = lang.sites.get(members)?.[slot] ?? decl;
      const inputs =
        custom && binding === "factory" && s.factoryInputs
          ? custom.read(s.factoryInputs.list)
          : undefined;
      if (inputs !== undefined && !Array.isArray(inputs))
        u.open = u.openMembers = true;
      u.entries.set(key, {
        unit: u,
        key,
        owner: cls(owner) ? owner : undefined,
        alias,
        aliasInput,
        metadata: custom,
        // Keep separate graph vertices, but compare the number of findings
        // per strategy instead of using the current array position.
        comparisonKey: shared
          ? "multi:" + shared.name + "#" + binding
          : undefined,
        inputs: Array.isArray(inputs) ? inputs : undefined,
        site,
      });
      c.observe(
        place(site),
        "registration",
        key,
        ts.isClassDeclaration(n) ? n.name?.text : id,
        alias,
        undefined,
        {
          module: u.id,
          index: slot,
          binding: custom ? r[binding] : "class",
        },
      );
    }
    // A known external service module proves only its selected service.
    // Its other registrations still leave the general dependency graph open.
    if (u.open) u.hidden = true;
    if (u.unsure.size || u.hidden) u.open = true;
    u.incomplete = u.open;
    if (u.external.length) u.open = true;
    u.opaqueServices = u.open;
    if (u.serviceImports.size) u.open = true;
  }
  if (units.size && !roots.size) c.gap("No verified application entry");
  const entryKey = (ref: Ref) => {
    const boot = boots.get(ref)![0];
    return JSON.stringify([relative(boot), boot.getStart()]);
  };
  c.plan.domain("applications", [...roots].map(entryKey));
  if (uncertainRoots || (units.size && !roots.size))
    c.plan.partial("applications");
  for (const entryRef of roots) {
    const root = units.get(entryRef)?.node ?? base(entryRef)!;
    const rootId = units.get(entryRef)?.id ?? identity(root)!;
    const partition = units.get(entryRef)?.group ?? rootId;
    const scoped = c.partition(partition);
    const active = new Set<Unit>();
    let open = false,
      opaqueServices = false,
      incomplete = false,
      hidden = false;
    const serviceImports = new Set<string>();
    const external: ts.Expression[] = [];
    const services: ts.Expression[] = [];
    function visit(node: Ref) {
      lang.tick();
      const u = units.get(node);
      if (!u) {
        const target = base(node);
        if (target && !lang.local(target.getSourceFile()))
          scoped.gap(
            "Module metadata belongs to another consumer",
            place(target),
          );
        open = opaqueServices = incomplete = hidden = true;
        return;
      }
      if (active.has(u)) return;
      active.add(u);
      if (u.open) open = true;
      if (u.opaqueServices) opaqueServices = true;
      if (u.incomplete) incomplete = true;
      if (u.hidden) hidden = true;
      append(external, u.external);
      append(services, u.services);
      for (const name of u.serviceImports) serviceImports.add(name);
      for (const imported of u.imports) visit(imported);
    }
    visit(entryRef);
    // A module of a dependency cannot know a class of the project unless the
    // project passes it, lets it load the file or marks it with a decorator of
    // that dependency.
    const supplied = new Map<Class, boolean>();
    let starts: ReturnType<typeof loadedFiles>[] | undefined;
    const framework = (origin: string) =>
      [s.decorator.from, s.lookup.constructs?.from].includes(
        origin.split("#")[0],
      );
    const mayComeFromOutside = (key: Value) => {
      if (
        hidden ||
        !cls(key) ||
        !lang.local(key.getSourceFile()) ||
        [...active].some((u) => u.unsure.has(identity(key)!))
      )
        return true;
      let known = supplied.get(key);
      if (known === undefined) {
        known =
          (ts.getDecorators(key) ?? []).some((d) => {
            const e = unbox(d.expression);
            const from = lang
              .origin(ts.isCallExpression(e) ? unbox(e.expression) : e)
              ?.split("#")[0];
            return (
              from !== s.decorator.from && from !== s.lookup.constructs?.from
            );
          }) ||
          ([...external, ...services].some((input) =>
            reaches(lang, input, key, dependency),
          ) &&
            // One start of the application without the class is enough.
            (starts ??= (boots.get(entryRef) ?? []).map((boot) =>
              loadedFiles(lang, boot.getSourceFile(), dependency),
            )).every((loaded) => !loaded || passesOn(lang, loaded, key, framework)));
        supplied.set(key, known);
      }
      return known;
    };
    const application = entryKey(entryRef);
    c.plan.scanned("applications", application);
    const unitDomain = "modules " + application;
    const unitKey = (u: Unit) =>
      JSON.stringify([u.id, relative(u.node), u.node.getStart()]);
    c.plan.domain(unitDomain, [...active].map(unitKey));
    if (open) c.plan.partial(unitDomain);
    const ownersDomain = "dependency owners " + application;
    const dependencyOwner = (
      unit: Unit,
      reg: string | undefined,
      owner: Owner,
    ) =>
      JSON.stringify([unitKey(unit), reg, relative(owner), owner.getStart()]);
    c.plan.domain(
      ownersDomain,
      [...active].flatMap((unit) => [
        ...Array.from(unit.entries.values(), (reg) =>
          dependencyOwner(unit, reg.key, reg.owner ?? unit.node),
        ),
        ...Array.from(new Set(unit.handlers), (owner) =>
          dependencyOwner(unit, undefined, owner),
        ),
      ]),
    );
    if (open) c.plan.partial(ownersDomain);
    if (open) {
      const separate = [
        ...(opaqueServices ? [] : (s.applicationCalls ?? [])),
        ...(incomplete ? [] : (s.access?.forbidden ?? [])),
      ].map((contract) => contract.rule);
      scoped.gap(
        "Incomplete registration scope for " +
          (ts.isClassDeclaration(root) ? root.name?.text : rootId),
        place(root),
        separate.length
          ? scopeRules(s)
              .filter((rule) => !separate.includes(rule))
              .map((rule) => rule.id)
          : undefined,
      );
    }
    const entries = boots.get(entryRef) ?? [];
    if (s.applicationCalls) {
      const domain = "application calls " + application;
      const inputs = entries.map((boot) => ({
        boot,
        key: JSON.stringify([relative(boot), boot.getStart()]),
      }));
      c.plan.domain(
        domain,
        inputs.map((x) => x.key),
      );
      checkApplicationCalls(
        scoped,
        lang,
        inputs,
        s.applicationCalls,
        opaqueServices,
        serviceImports,
        partition,
        domain,
      );
    }
    if (s.access)
      checkAccess(scoped, lang, entries, s.access, incomplete, (key) => {
        const candidates = [...active].flatMap((u) => {
          lang.tick();
          const r = u.entries.get(key);
          return r ? [r] : [];
        });
        const reg = candidates.length === 1 ? candidates[0] : undefined;
        const owner = reg && !reg.metadata ? reg.owner : undefined;
        return owner &&
          !external.some((input) => reaches(lang, input, owner, dependency))
          ? owner
          : undefined;
      });
    const handlers = s.handlerChecks;
    if (handlers && s.http && s.routes) {
      const { interceptorToken, responders } = s.http;
      const registered = (token: { from: string; name: string }) =>
        [...active].some((unit) =>
          [...unit.entries.values()].some(
            (reg) => reg.metadata && isShared(lang, reg.metadata, r.key, token),
          ),
        );
      const intercepted = registered(interceptorToken);
      // Middleware and guards run first and may already send the response.
      const answered =
        !!responders &&
        (responders.tokens.some(registered) ||
          [...active].some(
            ({ node }) =>
              ts.isClassDeclaration(node) &&
              [...effectiveMethods(node)].some(
                (m) => m.name.getText() === handlers.builder.method,
              ),
          ));
      for (const e of entries)
        if (
          ts.isPropertyAccessExpression(e.expression) &&
          handlers.entries.includes(e.expression.name.text)
        )
          checkHttp(
            scoped,
            lang,
            s.http,
            s.routes,
            handlers.hostField,
            e,
            [...active].flatMap((x) => x.handlers),
            open,
            intercepted,
            answered,
          );
    }
    if (
      handlers &&
      s.routes &&
      entries.some(
        (e) =>
          ts.isPropertyAccessExpression(e.expression) &&
          handlers.entries.includes(e.expression.name.text),
      )
    )
      for (const u of active)
        checkHandlers(
          scoped,
          lang,
          u,
          application,
          handlers,
          s.routes,
          (owner) => {
            const { chain, complete } = hierarchy(owner);
            const rewritten =
              rewrittenHandlers.has(undefined) ||
              chain.some((x) => rewrittenHandlers.has(x));
            return { chain, complete: complete && !rewritten };
          },
          effectiveMethods,
        );
    const globals = [...active].filter((x) => x.global);
    const conditional = [...active].filter((x) => x.conditionalGlobal);
    const hasConditionalRegistration = [...active].some((unit) =>
      [...unit.entries.keys()].some((k) => k.startsWith("choice:")),
    );
    function visible(
      u: Unit,
      key: string,
      exported = false,
      seen = new Set<Unit>(),
    ): Registration[] {
      lang.tick();
      if (seen.has(u)) return [];
      seen.add(u);
      const own = u.entries.get(key);
      if (own && (!exported || u.exports.has(key))) return [own];
      const results: Registration[] = [];
      for (const child of u.imports) {
        if (exported && !u.exports.has(identity(base(child))!)) continue;
        const dep = units.get(child);
        if (dep) append(results, visible(dep, key, true, seen));
        if (results.length && s.lookup.firstImportMatch) return results;
      }
      if (!exported)
        for (const g of globals)
          if (g !== u) append(results, visible(g, key, true, seen));
      return results;
    }
    const edges = new Map<Registration, Set<Registration>>();
    // The requested key can change as an opaque expression becomes known.
    // Keep the slot stable across that change and separate from its subject.
    const lookupRules = [s.lookup.self.id, s.lookup.missing.id];
    const ownerId = (u: Unit, owner: Owner) =>
      ts.isClassDeclaration(owner) ? identity(owner)! : u.group;
    const comparisonKey = (u: Unit, key: string | undefined) =>
      key === undefined
        ? undefined
        : (u.entries.get(key)?.comparisonKey ?? key);
    const lookup = (
      u: Unit,
      owner: Owner,
      registration: string | undefined,
      slot?: string | number,
    ) =>
      c.partition(
        partition,
        slot,
        JSON.stringify([
          u.group,
          comparisonKey(u, registration) ?? ownerId(u, owner),
          ownerId(u, owner),
        ]),
      );
    const parameterSlot = (p: ts.ParameterDeclaration, index: string) =>
      ts.isIdentifier(p.name) ? "parameter:" + p.name.text : index;
    const candidates: (() => void)[] = [];
    const diRules = [s.lookup.self, s.lookup.missing];
    const candidateId = (
      u: Unit,
      owner: Owner,
      registration: string | undefined,
      slot: string | number,
      site: ts.Node,
    ) =>
      JSON.stringify([
        application,
        unitKey(u),
        registration,
        ownerId(u, owner),
        slot,
        relative(site),
        site.getStart(),
      ]);
    function enqueue(
      u: Unit,
      owner: Owner,
      registration: string | undefined,
      slot: string | number,
      site: ts.Node,
      rules: Rule[],
      evaluate: (request: Context) => void,
    ) {
      const key = candidateId(u, owner, registration, slot, site);
      c.plan.expect(key, rules);
      const request = lookup(u, owner, registration, slot).candidate(key);
      candidates.push(() => evaluate(request));
    }
    function resolve(
      request: Context,
      u: Unit,
      owner: Owner,
      registration: string | undefined,
      index: string,
      v: Value,
      site: ts.Node,
      optional: boolean,
      type: string,
      sites: ReturnType<typeof place>[],
      externalType = false,
    ) {
      lang.tick();
      const p = place(site);
      const actual = lang.deferred(v, s.deferred);
      const deferred = actual !== v;
      v = actual;
      const facts = {
        deferred,
        root: rootId,
        module: u.id,
        owner: ownerId(u, owner)!,
        registration: registration ?? "",
        slot: index,
        optional,
      };
      const key = identity(v);
      if (!key) {
        const distinctFromSelf =
          externalType &&
          (registration === undefined ||
            registration.startsWith("declaration:"));
        request.gap(
          v instanceof Failure ? v.reason : "Unsupported or implicit key",
          p,
          distinctFromSelf ? [s.lookup.missing.id] : lookupRules,
        );
        c.observe(p, "lookup", "?", "unknown", type, sites, facts);
        for (const rule of [s.lookup.self, s.lookup.missing])
          request.check(
            rule,
            JSON.stringify([partition, u.group, ownerId(u, owner), index]),
            p,
            false,
            "Unresolved key",
          );
        return;
      }
      const subject = JSON.stringify([
        partition,
        u.group,
        comparisonKey(u, registration) ?? ownerId(u, owner),
        ownerId(u, owner),
        index.startsWith("property:") ? index : index.split(":")[0],
        key,
      ]);
      const own = registration === key;
      const matches = visible(u, key);
      const trace = [key];
      let target = matches.length === 1 ? matches[0] : undefined;
      const seen = new Set<Registration>();
      let chainOpen = u.openMembers;
      while (target?.alias) {
        lang.tick();
        if (seen.has(target)) {
          target = undefined;
          break;
        }
        seen.add(target);
        const scope = target.unit;
        if (scope.openMembers) chainOpen = true;
        trace.push(target.alias);
        const next: Registration[] = visible(scope, target.alias);
        target = next.length === 1 ? next[0] : undefined;
      }
      // Keep self-dependency and missing-registration uncertainty separate.
      // An opaque external import cannot turn a distinct key into a self-edge
      // or erase an already resolved visible registration.
      const selfIncomplete = own && !optional && (deferred || u.openMembers);
      const ownEntry = u.entries.has(key) && !u.openMembers;
      const resolvedVisible =
        matches.length === 1 &&
        !!target &&
        !chainOpen &&
        !target.unit.openMembers;
      const conditionalConflict =
        !u.entries.has(key) &&
        conditional.some(
          (g) =>
            g !== u &&
            visible(g, key, true).length > 0 &&
            !matches.some((x) => x.unit === g),
        );
      const missingIncomplete =
        !own &&
        !optional &&
        !resolvedVisible &&
        ((open && mayComeFromOutside(v)) ||
          conditionalConflict ||
          matches.length > 1 ||
          (!!matches.length && !target) ||
          (!matches.length &&
            (v instanceof Choice ||
              (typeof v === "string" && s.lookup.implicitKeys.includes(v)))) ||
          (!matches.length && hasConditionalRegistration));
      const exactTarget =
        resolvedVisible && (ownEntry || (!open && !conditionalConflict));
      const related = [...(target ? [place(target.site)] : []), ...sites];
      const self = own && !optional && !u.openMembers && !deferred;
      const missing =
        !own && !optional && !matches.length && !missingIncomplete;
      const status =
        selfIncomplete || missingIncomplete
          ? "unknown"
          : self
            ? "self"
            : missing
              ? "missing"
              : optional && !target
                ? "optional"
                : "resolved";
      c.observe(
        p,
        "lookup",
        key,
        status,
        trace.join(" -> ") + " | " + (type ?? "?"),
        related,
        {
          ...facts,
          trace,
          ...(target && exactTarget
            ? {
                targetModule: target.unit.id,
                targetKey: target.key,
              }
            : {}),
        },
      );
      if (registration && exactTarget && target) {
        const source = u.entries.get(registration)!;
        const deps = edges.get(source) ?? new Set<Registration>();
        deps.add(target);
        edges.set(source, deps);
      }
      const incompleteRules: string[] = [];
      if (selfIncomplete) incompleteRules.push(s.lookup.self.id);
      if (missingIncomplete) incompleteRules.push(s.lookup.missing.id);
      if (incompleteRules.length)
        request.gap(
          "Unresolved registration path " + trace.join(" -> "),
          p,
          incompleteRules,
        );
      request.check(
        s.lookup.self,
        subject,
        p,
        self,
        "Direct self-dependency " + key,
        related,
      );
      request.check(
        s.lookup.missing,
        subject,
        p,
        missing,
        "No visible registration for " + key,
        [place(u.node), ...sites],
      );
    }
    const participants = new Map<Registration, ts.MethodDeclaration[]>();
    function methods(u: Unit, owner: Class, registration?: string) {
      if (!s.participantMethods) return;
      for (const m of effectiveMethods(owner)) {
        if (
          !ts.isMethodDeclaration(m) ||
          !m.body ||
          !ts.isIdentifier(m.name) ||
          !s.participantMethods.includes(m.name.text) ||
          m.modifiers?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword)
        )
          continue;
        const source = registration && u.entries.get(registration);
        if (source) {
          const list = participants.get(source) ?? [];
          list.push(m);
          participants.set(source, list);
        }
        c.observe(
          place(m),
          "participant",
          m.name.text,
          "declared",
          owner.name?.text,
          undefined,
          {
            root: rootId,
            module: u.id,
            owner: identity(owner)!,
            lifetime: s.access
              ? declaredLifetime(lang, owner, s.access) || "unspecified"
              : "unspecified",
            declaredBy: identity(m.parent) ?? "?",
            registration: registration ?? "",
          },
        );
      }
    }
    function inspect(u: Unit, owner: Class, registration?: string) {
      methods(u, owner, registration);
      const { chain, complete } = hierarchy(owner);
      const local = lookup(u, owner, registration);
      if (
        !complete &&
        (s.inheritance?.parameters || s.inheritance?.properties)
      ) {
        c.plan.partial(ownersDomain);
        local.gap("Unresolved base class", place(owner), [
          s.lookup.self.id,
          s.lookup.missing.id,
        ]);
      }
      const optionalKeys = new Set<string>();
      function parameter(
        param: ts.ParameterDeclaration | ts.PropertyDeclaration,
        key: string,
        reason?: string,
        optional = !!dec(param, s.lookup.optional) || optionalKeys.has(key),
        position = param,
      ) {
        const slot = ts.isParameter(position)
          ? parameterSlot(position, key)
          : key;
        enqueue(u, owner, registration, slot, param, diRules, (context) => {
          if (reason) {
            context.gap(reason, place(param), lookupRules);
            for (const rule of diRules)
              context.check(rule, key, place(param), false, reason);
            return;
          }
          const request = dec(param, s.lookup.decorator);
          const expr = request?.arguments[0];
          // A tokenless injection decorator reads the emitted design metadata.
          // Parameter decorators run before any class dependency list override.
          const inferredByDecorator = request?.arguments.length === 0;
          const metadata =
            (!request || inferredByDecorator) &&
            s.lookup.parameterTypes &&
            lang.metadata &&
            (inferredByDecorator ||
              (ts.isParameter(param) && param.parent === designCtor) ||
              ts.getDecorators(
                ts.isConstructorDeclaration(param.parent)
                  ? param.parent.parent
                  : owner,
              )?.length) &&
            param.type &&
            ts.isTypeReferenceNode(param.type)
              ? lang.declaration(param.type.typeName)
              : undefined;
          const traced = expr && lang.trace(expr);
          const { value, sites } =
            expr && traced
              ? { ...traced, value: multiToken(expr) ?? traced.value }
              : {
                  value:
                    metadata && ts.isClassDeclaration(metadata)
                      ? metadata
                      : undefined,
                  sites: [],
                };
          const externalType =
            !expr &&
            !metadata &&
            !!param.type &&
            ts.isTypeReferenceNode(param.type) &&
            !!lang.origin(param.type.typeName);
          resolve(
            context,
            u,
            owner,
            registration,
            key,
            value,
            request ?? param,
            optional,
            param.type?.getText() ?? "?",
            sites,
            externalType,
          );
        });
      }
      const properties = new Map<string, ts.PropertyDeclaration>();
      let ctor: ts.ConstructorDeclaration | undefined;
      // Explicit tokens accumulate by position, but optional flags belong to
      // the nearest class with its own constructor metadata.
      const tokens = new Map<number, ts.ParameterDeclaration>();
      const optionalSlots = new Set<number>();
      let optionalOwner = false,
        uncertainOwner = false;
      let tokenLength = 0;
      const selector = s.lookup.classDependencies;
      let vector: ts.CallExpression | undefined;
      let designCtor: ts.ConstructorDeclaration | undefined;
      let uncertainDesign = false;
      for (const current of chain) {
        let ownConstructor: ts.ConstructorDeclaration | undefined;
        for (const member of current.members) {
          lang.tick();
          if (
            ts.isConstructorDeclaration(member) &&
            member.body &&
            (current === owner || s.inheritance?.parameters)
          ) {
            ctor ??= member;
            ownConstructor = member;
            member.parameters.forEach((p, i) => {
              if (!tokens.has(i) && dec(p, s.lookup.decorator)) {
                tokens.set(i, p);
                tokenLength = Math.max(tokenLength, i + 1);
              }
            });
          }
          if (
            !ts.isPropertyDeclaration(member) ||
            !instance(member) ||
            (current !== owner && !s.inheritance?.properties)
          )
            continue;
          if (
            !ts.isIdentifier(member.name) &&
            !ts.isStringLiteralLike(member.name)
          ) {
            if (dec(member, s.lookup.decorator))
              enqueue(
                u,
                owner,
                registration,
                "computed",
                member,
                diRules,
                (request) => {
                  local
                    .candidate(
                      candidateId(u, owner, registration, "computed", member),
                    )
                    .gap(
                      "Computed injection property",
                      place(member),
                      lookupRules,
                    );
                  // This gap can affect any property of the owner.
                  for (const rule of diRules)
                    request.check(
                      rule,
                      "computed",
                      place(member),
                      false,
                      "Unresolved injection property",
                    );
                },
              );
            continue;
          }
          const key = "property:" + member.name.text;
          if (dec(member, s.lookup.optional)) optionalKeys.add(key);
          if (!properties.has(key) && dec(member, s.lookup.decorator))
            properties.set(key, member);
        }
        if (current !== owner && !s.inheritance?.parameters) continue;
        const params = ownConstructor?.parameters ?? [];
        const decorated =
          ownConstructor &&
          (ts.getDecorators(current)?.length ||
            params.some((p) => ts.getDecorators(p)?.length));
        // A constructor declaration alone does not write design:paramtypes.
        // An explicit class list overrides emitted types on that same class.
        const declared = selector && dec(current, selector);
        if (!vector && !designCtor) {
          if (declared) vector = declared;
          else if (decorated && lang.metadata) designCtor = ownConstructor;
          else if (decorated && !lang.metadataDisabled) uncertainDesign = true;
        }
        if (optionalOwner) continue;
        if (
          declared ||
          params.some(
            (p) => dec(p, s.lookup.decorator) || dec(p, s.lookup.optional),
          ) ||
          (decorated && lang.metadata)
        ) {
          optionalOwner = true;
          params.forEach((p, i) => {
            if (dec(p, s.lookup.optional)) optionalSlots.add(i);
          });
        } else if (decorated && !lang.metadataDisabled) uncertainOwner = true;
      }
      const parameters = (designCtor ?? ctor)?.parameters ?? [];
      const slots: { value: Value; site: ts.Expression }[] = [];
      let opaque = false;
      if (vector) {
        const add = (value: Value, site: ts.Expression) => {
          lang.tick();
          if (Array.isArray(value)) {
            const nodes = lang.sites.get(value);
            for (const [i, entry] of value.entries()) {
              const child = nodes?.[i];
              add(entry, child && ts.isExpression(child) ? child : site);
            }
          } else {
            const token = multiToken(site) ?? value;
            if (
              token instanceof Failure &&
              lang.deferred(token, s.deferred) instanceof Failure
            )
              opaque = true;
            slots.push({ value: token, site });
          }
        };
        for (const arg of vector.arguments) {
          const part = ts.isSpreadElement(arg) ? arg.expression : arg;
          const value = lang.value(part);
          if (ts.isSpreadElement(arg) && !Array.isArray(value)) opaque = true;
          add(value, part);
        }
        if (opaque) {
          c.plan.partial(ownersDomain);
          local.gap(
            "Unresolved class dependency list",
            place(vector),
            lookupRules,
          );
        }
      }
      const reflectedLength = vector ? slots.length : parameters.length;
      for (let i = 0; i < Math.max(tokenLength, reflectedLength); i++) {
        const param = parameters[i];
        const key = "parameter:" + i;
        const token = tokens.get(i);
        const optional = optionalSlots.has(i);
        if (token) {
          const ambiguous =
            (uncertainOwner && optional) ||
            (token !== param &&
              (!complete ||
                (!!param &&
                  (ts.getDecorators(param) ?? []).some(
                    (d) => d.expression !== dec(param, s.lookup.optional),
                  ))));
          parameter(
            token,
            key,
            ambiguous ? "Overlapping constructor metadata" : undefined,
            optional,
            param ?? token,
          );
        } else if (!vector && param) {
          parameter(param, key, undefined, optional);
        } else {
          // Extending the reflected list materializes intervening holes.
          // A hole has no token whose visibility can be proven.
          const site = slots[i]?.site ?? param ?? vector ?? ctor!;
          if (
            !slots[i] &&
            vector &&
            !opaque &&
            !uncertainDesign &&
            optional &&
            !uncertainOwner
          ) {
            // The explicit list ends here and a later token extends it. Nest
            // supplies undefined for this optional position before lookup.
            enqueue(u, owner, registration, i, site, diRules, (request) => {
              const at = place(site);
              c.observe(at, "lookup", "?", "optional", "metadata", [], {
                root: rootId,
                module: u.id,
                owner: ownerId(u, owner)!,
                registration: registration ?? "",
                slot: key,
                optional: true,
                deferred: false,
              });
              for (const rule of diRules)
                request.check(
                  rule,
                  key,
                  at,
                  false,
                  "Optional constructor slot",
                );
            });
            continue;
          }
          const value =
            vector && uncertainDesign
              ? new Failure("Uncertain inherited dependency list")
              : !slots[i]
                ? new Failure("Sparse constructor metadata")
                : opaque
                  ? new Failure("Unresolved class dependency list")
                  : slots[i].value;
          enqueue(
            u,
            owner,
            registration,
            param ? parameterSlot(param, key) : i,
            site,
            diRules,
            (request) =>
              resolve(
                request,
                u,
                owner,
                registration,
                key,
                value,
                site,
                optional,
                "metadata",
                vector ? [place(vector)] : [],
              ),
          );
        }
      }
      for (const [key, property] of properties) parameter(property, key);
    }
    function factory(u: Unit, reg: Registration) {
      const projection = s.factoryInputs;
      if (!projection || !reg.inputs) return;
      for (const [index, item] of reg.inputs.entries()) {
        const site = lang.sites.get(reg.inputs)?.[index] ?? reg.site;
        enqueue(
          u,
          u.node,
          reg.key,
          index,
          site,
          [projection.invalid, ...diRules],
          (input) => {
            const wrapped =
              item instanceof Fields && item.has(projection.key)
                ? item
                : undefined;
            const expression = wrapped
              ? wrapped.expressions.get(projection.key)
              : ts.isExpression(site)
                ? site
                : undefined;
            const value =
              multiToken(expression) ??
              (wrapped ? wrapped.read(projection.key) : item);
            const invalid = value === null || value === undefined;
            if (value instanceof Failure && !(value instanceof Choice))
              input.gap(value.reason, place(site), [projection.invalid.id]);
            input.check(
              projection.invalid,
              JSON.stringify([
                partition,
                u.group,
                reg.comparisonKey ?? reg.key,
              ]),
              place(site),
              invalid,
              projection.list + "[" + index + "] has no token",
            );
            const optional = wrapped?.read(projection.optional);
            if (invalid || optional instanceof Failure) {
              if (optional instanceof Failure)
                input.gap(optional.reason, place(site), lookupRules);
              for (const rule of diRules)
                if (invalid) input.inapplicable(rule, place(site));
                else
                  input.check(
                    rule,
                    reg.key,
                    place(site),
                    false,
                    "Unresolved factory dependency",
                  );
              return;
            }
            resolve(
              input,
              u,
              u.node,
              reg.key,
              "factory:" + index,
              value,
              site,
              !!optional,
              "factory",
              [],
            );
          },
        );
      }
    }
    for (const u of active) {
      if (u.id !== identity(u.node))
        c.observe(
          place(u.node),
          "scope",
          u.id,
          u.open
            ? "partial"
            : ts.isClassDeclaration(u.node)
              ? "dynamic"
              : "inline",
          undefined,
          undefined,
          {
            root: rootId,
            global: u.global,
            imports: u.imports.map((x) => units.get(x)?.id ?? "?"),
            exports: [...u.exports].sort(),
          },
        );
      if (u.global || u.conditionalGlobal)
        c.observe(
          place(u.node),
          "visibility",
          u.id,
          u.conditionalGlobal ? "conditional" : "global",
          undefined,
          undefined,
          {
            root: rootId,
            exports: [...u.exports].sort(),
            reexports: u.imports
              .filter((child) => u.exports.has(identity(base(child))!))
              .map((child) => units.get(child)?.id ?? "?"),
          },
        );
      if (ts.isClassDeclaration(u.node) && !s.registerModuleClass)
        methods(u, u.node);
      for (const entry of s.entries ?? []) {
        const list = u.lists.get(entry.field);
        if (!Array.isArray(list)) continue;
        for (const [i, value] of list.entries()) {
          const site = lang.sites.get(list)?.[i] ?? u.node;

          const key = JSON.stringify([application, unitKey(u), entry.field, i]);
          c.plan.expect(key, [entry.rule]);
          candidates.push(() => {
            if (
              value instanceof Failure &&
              !(value instanceof Choice) &&
              !(entry.field === s.imports && u.importSlots[i])
            )
              scoped
                .candidate(key)
                .gap("Unresolved collection entry", place(site), [
                  entry.rule.id,
                ]);
            const invalid =
              entry.reject === "null" ? value === null : value === undefined;
            scoped
              .candidate(key)
              .check(
                entry.rule,
                JSON.stringify([partition, u.group, entry.field]),
                place(site),
                invalid,
                entry.field + "[" + i + "] is " + entry.reject,
              );
          });
        }
      }
      const rawImports = u.lists.get(s.imports)!;
      for (const [index, ref] of u.importSlots.entries()) {
        const site = lang.sites.get(rawImports)?.[index] ?? u.node;
        const key = JSON.stringify([application, unitKey(u), "import", index]);
        c.plan.expect(
          key,
          s.prohibited.map((x) => x.rule),
        );
        candidates.push(() => {
          const request = scoped.candidate(key);
          for (const x of s.prohibited) {
            // The marker check receives the actual imported value. A dynamic
            // definition is a metadata object even when its target is decorated.
            const raw = rawImports[index];
            const promised =
              s.awaitImports && raw instanceof Failure && settled(raw) !== raw;
            if (raw == null || ref instanceof Fields || promised) {
              request.inapplicable(x.rule, place(site));
              continue;
            }
            const ancestry =
              ref && lang.local(ref.getSourceFile())
                ? hierarchy(ref)
                : undefined;
            const marked = ancestry?.chain.find((owner) =>
              dec(owner, x.decorator),
            );
            if (!marked && !ancestry?.complete)
              request.gap("Unresolved import marker", place(site), [x.rule.id]);
            request.check(
              x.rule,
              JSON.stringify([partition, u.group, identity(ref)]),
              place(site),
              !!marked,
              x.decorator.name + " in " + s.imports,
              marked ? [place(marked)] : [],
            );
          }
        });
      }
      for (const v of u.entries.values()) {
        if (v.owner) inspect(u, v.owner, v.key);
        else if (
          v.aliasInput !== undefined &&
          v.metadata &&
          s.lookup.aliasDependencies
        ) {
          const node = v.metadata.expressions.get(r.alias) ?? v.site;
          enqueue(u, u.node, v.key, "alias", node, diRules, (request) =>
            resolve(
              request,
              u,
              u.node,
              v.key,
              "alias",
              v.aliasInput,
              node,
              false,
              "alias",
              [],
            ),
          );
        } else factory(u, v);
        c.plan.scanned(
          ownersDomain,
          dependencyOwner(u, v.key, v.owner ?? u.node),
        );
      }
      for (const owner of new Set(u.handlers)) {
        inspect(u, owner);
        c.plan.scanned(ownersDomain, dependencyOwner(u, undefined, owner));
      }
      c.plan.scanned(unitDomain, unitKey(u));
    }
    const registrationCandidates = [...active].flatMap((u) =>
      planRegistrationContracts(
        scoped,
        lang,
        s,
        metadata,
        u,
        application,
        unitKey(u),
        edges,
        (unit, key) => {
          if (unit.openMembers || key.startsWith("choice:")) return;
          const local = unit.entries.get(key);
          if (local) return local;
          if (open || conditional.length || hasConditionalRegistration) return;
          const found = visible(unit, key);
          return found.length === 1 ? found[0] : undefined;
        },
      ),
    );
    evaluateCandidates(candidates, "dependencies");
    // Resolve every unit before evaluating transitive lifetime contracts.
    evaluateCandidates(registrationCandidates);
    // A declared dependency is a witness, not proof of hook invocation.
    // Walk in reverse once per selected lifetime instead of traversing
    // every dependency tree for every participant.
    if (participants.size && s.access) {
      const parents = new Map<Registration, Registration[]>();
      for (const [reg, dependencies] of edges)
        for (const dep of dependencies) {
          lang.tick();
          const list = parents.get(dep) ?? [];
          list.push(reg);
          parents.set(dep, list);
        }
      for (const { member } of s.access.forbidden) {
        const paths = new Map<
          Registration,
          { site: ts.Node; distance: number }
        >();
        for (const reg of parents.keys()) {
          lang.tick();
          if (
            reg.owner &&
            !reg.metadata &&
            declaredLifetime(lang, reg.owner, s.access) === member
          )
            paths.set(reg, { site: reg.site, distance: 0 });
        }
        for (const [reg, witness] of paths) {
          lang.tick();
          if (witness.distance)
            for (const m of participants.get(reg) ?? []) {
              lang.tick();
              c.observe(
                place(m),
                "participantDependency",
                m.name.getText(),
                "declared",
                member,
                [place(witness.site)],
                {
                  root: rootId,
                  module: reg.unit.id,
                  distance: witness.distance,
                },
              );
            }
          for (const parent of parents.get(reg) ?? []) {
            lang.tick();
            if (!paths.has(parent))
              paths.set(parent, {
                site: witness.site,
                distance: witness.distance + 1,
              });
          }
        }
      }
    }
    // Record DFS witnesses only. A back edge alone says nothing about
    // construction order, deferred requests or runtime validity.
    const visited = new Set<Registration>();
    const ancestors = new Map<Registration, number>();
    for (const start of edges.keys()) {
      if (visited.has(start)) continue;
      const stack: { reg: Registration; iterator: Iterator<Registration> }[] =
        [];
      function enter(reg: Registration) {
        visited.add(reg);
        ancestors.set(reg, stack.length);
        stack.push({
          reg,
          iterator: (edges.get(reg) ?? new Set<Registration>()).values(),
        });
      }
      enter(start);
      while (stack.length) {
        lang.tick();
        const { reg, iterator } = stack[stack.length - 1];
        const next = iterator.next();
        if (next.done) {
          ancestors.delete(reg);
          stack.pop();
          continue;
        }
        const target = next.value;
        const index = ancestors.get(target);
        if (index === undefined) {
          if (!visited.has(target)) enter(target);
          continue;
        }
        const chain = stack.slice(index).map(({ reg }) => {
          lang.tick();
          return reg;
        });
        chain.push(target);
        c.observe(
          place(reg.site),
          "cycle",
          target.key,
          "structural",
          undefined,
          chain.map((x) => place(x.site)),
          {
            root: rootId,
            keys: chain.map((x) => x.key),
            modules: chain.map((x) => x.unit.id),
          },
        );
      }
    }
  }
}

// Evaluate only registrations in the current application. A structural
// dependency cycle in the general graph remains an observation.
function planRegistrationContracts(
  c: Context,
  lang: Language,
  s: Scope,
  metadata: ReadonlySet<string>,
  u: Unit,
  application: string,
  unit: string,
  edges: Map<Registration, Set<Registration>>,
  find: (unit: Unit, key: string) => Registration | undefined,
) {
  const candidates: (() => void)[] = [];
  function queue(
    kind: string,
    index: string | number,
    rules: Rule[],
    check: (scoped: Context) => void,
  ) {
    const key = JSON.stringify([
      "registration",
      application,
      unit,
      kind,
      index,
    ]);
    c.plan.expect(key, rules);
    candidates.push(() => check(c.candidate(key)));
  }
  const r = s.registration;
  const members = u.lists.get(s.members) ?? [];
  const exports = u.lists.get(s.exports) ?? [];
  const inputs = [
    ...members.map((_, i) => "member:" + i),
    ...exports.map((_, i) => "export:" + i),
  ];
  const domain = "registration slots " + JSON.stringify([application, unit]);
  c.plan.domain(domain, inputs);
  if (u.open) c.plan.partial(domain);

  for (const [index, item] of members.entries()) {
    lang.tick();
    c.plan.scanned(domain, "member:" + index);
    const site = lang.sites.get(members)?.[index] ?? u.node;
    if (!(item instanceof Fields) && !(item instanceof Failure)) continue;
    const token = item instanceof Fields ? item.read(r.key) : item;
    let sharedName =
      item instanceof Fields
        ? s.lookup.multiTokens?.find((t) => isShared(lang, item, r.key, t))
            ?.name
        : undefined;
    for (const spec of s.sharedBindings ?? []) {
      const rules = [spec.valueRule, spec.factoryRule, spec.lifetimeRule];
      if (item instanceof Fields && isShared(lang, item, r.key, spec.token)) {
        sharedName = spec.token.name;
        queue("shared", index, rules, (scoped) =>
          checkShared(
            scoped,
            lang,
            s,
            metadata,
            u,
            edges,
            find,
            spec,
            item,
            site,
            index,
          ),
        );
      } else if (token instanceof Failure && !sharedName)
        queue("shared", index, rules, (scoped) =>
          unresolvedRegistration(
            scoped,
            rules,
            place(site),
            u.group,
            "Unresolved shared token",
          ),
        );
    }
    const binding = s.bindingRule;
    if (!binding) continue;
    const boundToken = token instanceof Failure ? (sharedName ?? token) : token;
    queue("binding", index, [binding], (scoped) => {
      const at = place(site);
      if (boundToken instanceof Failure) {
        unresolvedRegistration(
          scoped,
          [binding],
          at,
          u.group,
          "Unresolved registration token",
        );
        return;
      }
      const key = identity(boundToken);
      if (!(item instanceof Fields) || !key) {
        scoped.inapplicable(binding, at);
        return;
      }
      const choiceKeys = [r.implementation, r.alias, r.factory];
      const choices = choiceKeys.map((k) => item.read(k));
      const valid =
        item.has(r.value) ||
        choices.some((x) => x != null && !(x instanceof Failure)) ||
        choiceKeys.some((k, i) => {
          if (!(choices[i] instanceof Failure)) return false;
          const expr = item.expressions.get(k);
          return !!expr && guaranteedPresent(lang, expr);
        });
      const unknown =
        !valid && (item.opaque || choices.some((x) => x instanceof Failure));
      if (unknown)
        scoped.gap("Unresolved registration strategy", at, [binding.id]);
      scoped.check(
        binding,
        JSON.stringify([u.group, key]),
        at,
        !valid && !unknown,
        "No binding for " + key,
      );
    });
  }

  const exp = s.exportRule;
  const unsure =
    u.openMembers ||
    (!!exp && [...u.entries.keys()].some((key) => key.startsWith("choice:")));
  for (const [index, item] of exports.entries()) {
    lang.tick();
    c.plan.scanned(domain, "export:" + index);
    if (
      !exp ||
      (!(item instanceof Failure) &&
        (typeof item !== "string" ||
          !item ||
          s.lookup.implicitKeys.includes(item)))
    )
      continue;
    const site = lang.sites.get(exports)?.[index] ?? u.node;
    queue("export", index, [exp], (scoped) => {
      const at = place(site);
      if (item instanceof Failure) {
        unresolvedRegistration(
          scoped,
          [exp],
          at,
          u.group,
          "Unresolved local export token",
        );
        return;
      }
      const key = identity(item)!;
      const available = u.entries.has(key);
      if (!available && unsure)
        scoped.gap("Unresolved local export", at, [exp.id]);
      scoped.check(
        exp,
        JSON.stringify([u.group, key]),
        at,
        !available && !unsure,
        "No local registration for export " + key,
        [place(u.node)],
      );
    });
  }

  const rings = s.factoryCycles;
  if (rings)
    for (const start of u.entries.values()) {
      if (!start.inputs) continue;
      for (const { size, rule } of rings.sizes)
        queue("cycle", start.key, [rule], (scoped) =>
          checkFactoryCycle(scoped, lang, s, u, rings, start, size, rule),
        );
    }
  return candidates;
}

function unresolvedRegistration(
  c: Context,
  rules: Rule[],
  at: ReturnType<typeof place>,
  subject: string,
  reason: string,
) {
  c.gap(
    reason,
    at,
    rules.map((rule) => rule.id),
  );
  for (const rule of rules) c.check(rule, subject, at, false, reason);
}

function checkShared(
  c: Context,
  lang: Language,
  s: Scope,
  metadata: ReadonlySet<string>,
  u: Unit,
  edges: Map<Registration, Set<Registration>>,
  find: (unit: Unit, key: string) => Registration | undefined,
  spec: NonNullable<Scope["sharedBindings"]>[number],
  item: Fields,
  site: ts.Node,
  index: number,
) {
  const r = s.registration;
  const origin = spec.token.from + "#" + spec.token.name;
  const at = place(site);
  const all = [spec.valueRule, spec.factoryRule, spec.lifetimeRule];
  function inapplicableExcept(selected?: Rule) {
    for (const rule of all) if (rule !== selected) c.inapplicable(rule, at);
  }
  const subject = JSON.stringify([u.group, origin]);
  const kind = r.priority.find((k) =>
    k === "value" ? item.has(r.value) : item.read(r[k]) != null,
  );
  const inputs = s.factoryInputs && item.read(s.factoryInputs.list);

  const access = s.access!;
  const scopeOf = (data: Fields | undefined) => {
    if (!data || data.read(spec.lifetime) == null) return "";
    const expr = data.expressions.get(spec.lifetime);
    return expr &&
      ts.isPropertyAccessExpression(expr) &&
      lang.origin(expr.expression) === access.enum.from + "#" + access.enum.name
      ? expr.name.text
      : undefined;
  };
  const explicit = scopeOf(item);
  const candidate = kind && item.read(r[kind]);
  const inherited =
    explicit === "" &&
    (kind === "alias" || kind === "implementation") &&
    spec.inherit.includes(kind) &&
    cls(candidate);
  const effective = inherited
    ? declaredLifetime(lang, candidate, access)
    : explicit;
  c.observe(place(site), "sharedBinding", origin, kind ?? "unknown", u.id, [], {
    inherited,
    lifetime: effective ?? "unknown",
  });
  if (
    item.opaque ||
    !kind ||
    item.read(r[kind]) instanceof Failure ||
    effective === undefined
  ) {
    unresolvedRegistration(
      c,
      all,
      at,
      subject,
      "Unresolved shared registration",
    );
    return;
  }
  if (effective !== "" && effective !== spec.static) {
    inapplicableExcept();
    return;
  }
  const factory = kind === "factory";
  if (
    kind === "alias" ||
    kind === "implementation" ||
    (factory &&
      inputs !== undefined &&
      (!Array.isArray(inputs) || inputs.length))
  ) {
    inapplicableExcept(spec.lifetimeRule);
    const root = u.entries.get(sharedKey(spec.token.name, index));
    if (!root) {
      unresolvedRegistration(
        c,
        [spec.lifetimeRule],
        at,
        subject,
        "Unresolved shared binding",
      );
      return;
    }
    const previous = new Map<Registration, Registration | undefined>([
      [root, undefined],
    ]);
    let conflict: Registration | undefined,
      unknown = false;
    for (const [reg] of previous) {
      lang.tick();
      if (reg !== root) {
        // A literal value is already constructed and has no injectable dependencies.
        if (reg.metadata?.has(r.value) && !reg.owner && !reg.alias) continue;
        const declared = scopeOf(reg.metadata);
        const lifetime =
          declared === "" && reg.owner
            ? declaredLifetime(lang, reg.owner, access)
            : declared === "" && reg.metadata?.has(r.implementation)
              ? undefined
              : declared;
        if (lifetime === spec.request) {
          conflict = reg;
          break;
        }
        if (lifetime === undefined) unknown = true;
      }
      if (reg.alias) {
        const target = find(reg.unit, reg.alias);
        if (!target) unknown = true;
        else if (!previous.has(target)) previous.set(target, reg);
      }
      const deps = edges.get(reg);
      if (reg.inputs?.length && !deps?.size) unknown = true;
      for (const dep of deps ?? []) {
        lang.tick();
        if (!previous.has(dep)) previous.set(dep, reg);
      }
    }
    if (!conflict && unknown)
      c.gap("Unresolved shared dependency lifetime", place(site), [
        spec.lifetimeRule.id,
      ]);
    const chain = [];
    for (
      let node = conflict;
      node && node !== root;
      node = previous.get(node)
    ) {
      lang.tick();
      chain.push(place(node.site));
    }
    c.check(
      spec.lifetimeRule,
      subject,
      place(site),
      !!conflict,
      "Static " + spec.token.name + " has a request-scoped dependency",
      [...(root.owner ? [place(root.owner)] : []), ...chain.reverse()],
    );
    return;
  }
  const value = item.read(r.value);
  if (!factory && (kind !== "value" || !cls(value))) {
    inapplicableExcept();
    return;
  }
  const rule = factory ? spec.factoryRule : spec.valueRule;
  inapplicableExcept(rule);
  const v = factory ? lang.project(item.read(r.factory)) : value;
  const ok = accepts(
    lang,
    v,
    { member: spec.member, acceptFunction: false, skipNullish: true },
    metadata,
  );
  if (ok === undefined)
    c.gap("Unresolved shared member", place(site), [rule.id]);
  c.check(
    rule,
    subject,
    place(site),
    ok === false,
    "Invalid " + spec.token.name + " " + r[kind],
  );
}

function checkFactoryCycle(
  c: Context,
  lang: Language,
  s: Scope,
  u: Unit,
  rings: NonNullable<Scope["factoryCycles"]>,
  start: Registration,
  size: number,
  rule: Rule,
) {
  const r = s.registration;
  const site = place(start.site);
  if (u.openMembers) {
    unresolvedRegistration(
      c,
      [rule],
      site,
      u.group,
      "Unresolved factory cycle in open module",
    );
    return;
  }
  function next(reg: Registration) {
    const data = reg.metadata;
    if (
      !data ||
      data.has(rings!.lifetime) ||
      data.has(r.implementation) ||
      data.has(r.value) ||
      data.has(r.alias)
    )
      return;
    if (data.opaque) return new Failure("Unresolved factory metadata");
    const raw = data.read(r.factory);
    if (raw instanceof Failure) return raw;
    const fn = functionValue(raw);
    if (
      !fn ||
      typeof fn !== "object" ||
      !("kind" in fn) ||
      !(
        ts.isFunctionDeclaration(fn) ||
        ts.isFunctionExpression(fn) ||
        ts.isArrowFunction(fn) ||
        ts.isMethodDeclaration(fn)
      ) ||
      !fn.body ||
      fn.asteriskToken
    )
      return;
    const arg = reg.inputs?.[0];
    if (reg.inputs?.length !== 1) return;
    if (arg instanceof Failure) return arg;
    if (typeof arg !== "string" || !arg) return;
    return u.entries.get(identity(arg)!);
  }
  const chain = [start];
  let target = next(start);
  while (
    target &&
    !(target instanceof Failure) &&
    chain.length < size &&
    target.key > start.key &&
    !chain.includes(target)
  ) {
    lang.tick();
    chain.push(target);
    target = next(target);
  }
  if (target instanceof Failure)
    c.gap("Unresolved factory cycle", site, [rule.id]);
  c.check(
    rule,
    JSON.stringify([u.group, chain.map((x) => x.key)]),
    site,
    chain.length === size && target === start,
    "Required factory cycle " + chain.map((x) => x.key).join(" -> "),
    chain.slice(1).map((x) => place(x.site)),
  );
}
