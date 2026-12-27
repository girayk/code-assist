import ts from "typescript";
import { accepts } from "./items";
import { declaredLifetime } from "./application";
import { Context } from "./model";
import { Rule } from "./pack";
import {
  Language,
  functionValue,
  guaranteedPresent,
  Fields,
  Failure,
  identity,
  place,
} from "./language";
import {
  type Scope,
  cls,
  type Registration,
  type Unit,
  sharedKey,
  isShared,
} from "./scope-units";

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

export { planRegistrationContracts };
