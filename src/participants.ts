import { inert } from "./http";
import ts from "typescript";
import {
  Failure,
  settled,
  Fields,
  Language,
  Value,
  place,
  relative,
  unbox,
  identity,
  type Place,
} from "./language";
import { receiverCalls, reachedEntry } from "./receivers";
import { Context } from "./model";
import { Pack, Selector } from "./pack";
import { evaluateCandidates } from "./coverage";

type Spec = NonNullable<Pack["participants"]>;
type Contract = Spec["contracts"][number];
type OrdinaryContract = Extract<
  Contract,
  { kind: "integerArgument" | "extends" | "instanceMethod" }
>;
const ordinaryContract = (check: Contract): check is OrdinaryContract =>
  check.kind === "integerArgument" ||
  check.kind === "extends" ||
  check.kind === "instanceMethod";
const isClass = (v: Value): v is ts.ClassDeclaration =>
  !!v && typeof v === "object" && "kind" in v && ts.isClassDeclaration(v);

// Absence is evidence only after a closed, inspectable ancestry chain.
function conforms(
  lang: Language,
  owner: ts.ClassDeclaration,
  s: Contract,
): boolean | undefined {
  let current = owner;
  const seen = new Set<ts.ClassDeclaration>();
  while (!seen.has(current)) {
    lang.tick();
    seen.add(current);
    if (
      lang.modified(current) ||
      (ts.getDecorators(current)?.length ?? 0) > (current === owner ? 1 : 0)
    )
      return;
    for (const m of current.members) {
      lang.tick();
      if (
        ts.isClassStaticBlockDeclaration(m) ||
        ts.isConstructorDeclaration(m) ||
        (ts.canHaveDecorators(m) && ts.getDecorators(m)?.length)
      )
        return;
      if (s.kind !== "instanceMethod") continue;
      if (
        ts.canHaveModifiers(m) &&
        ts.getModifiers(m)?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword)
      )
        continue;
      if (!m.name || ts.isComputedPropertyName(m.name)) return;
      if (
        (ts.isIdentifier(m.name) || ts.isStringLiteralLike(m.name)) &&
        m.name.text === s.method
      )
        return ts.isMethodDeclaration(m) && m.body ? true : undefined;
    }
    const parent = current.heritageClauses?.find(
      (x) => x.token === ts.SyntaxKind.ExtendsKeyword,
    )?.types[0]?.expression;
    if (!parent) return false;
    if (
      s.kind === "extends" &&
      lang.origin(parent) === s.base.from + "#" + s.base.name
    )
      return true;
    const next = lang.value(parent);
    if (!isClass(next)) return;
    current = next;
  }
}

type Named = Extract<Contract, { kind: "uniqueName" }>;
type RecordSite = { owner: ts.ClassDeclaration; site: ts.Node; unit: string };
type Activation = { origin: string; call: ts.CallExpression };
const origin = (v: { from: string; name: string }) => v.from + "#" + v.name;

function collect(
  lang: Language,
  s: Spec,
  boot: ts.CallExpression,
  gap: (node: ts.Node) => void,
) {
  const pending = new Set<Fields | ts.ClassDeclaration>();
  const entries: RecordSite[] = [];
  const handlers = new Set<ts.ClassDeclaration>();
  const activations: Activation[] = [];
  let open = false;
  const unresolved = (node: ts.Node) => {
    open = true;
    gap(node);
  };
  function enqueue(value: Value, site: ts.Node, root = false) {
    const v = s.dynamic?.await ? settled(value) : value;
    if (isClass(v) || v instanceof Fields) {
      pending.add(v);
      return;
    }
    if (
      !root &&
      v instanceof Failure &&
      v.call &&
      ts.isPropertyAccessExpression(v.call.expression)
    ) {
      const fn = v.call.expression;
      const name = lang.origin(fn.expression) + "." + fn.name.text;
      if (
        s.contracts.some(
          (x) =>
            (x.kind === "uniqueName" || x.kind === "numericOptions") &&
            origin(x.activate) === name,
        )
      ) {
        activations.push({ origin: name, call: v.call });
        return;
      }
    }
    unresolved(site);
  }
  const first = boot.arguments[0];
  if (first) enqueue(lang.value(first), first, true);
  const root = pending.values().next().value;
  for (const ref of pending) {
    lang.tick();
    const layers: Fields[] = [];
    const target =
      ref instanceof Fields && s.dynamic ? ref.read(s.dynamic.target) : ref;
    let site: ts.Node = boot;
    if (isClass(target)) {
      site = target;
      const arg = lang.decorator(target, s.decorator)?.arguments[0];
      const data = arg && lang.value(arg);
      if (
        !(data instanceof Fields) ||
        data.opaque ||
        lang.modified(target) ||
        ts.getDecorators(target)?.length !== 1
      ) {
        unresolved(site);
        continue;
      }
      layers.push(data);
    } else if (!(
      s.dynamic?.inline &&
      ref === root &&
      ref instanceof Fields &&
      !ref.has(s.dynamic.target) &&
      !s.dynamic.exclude.some((k) => ref.has(k))
    )) {
      unresolved(site);
      continue;
    }
    if (ref instanceof Fields) layers.push(ref);
    const owners = new Set<ts.ClassDeclaration>();
    let closed = true;
    for (const layer of layers) {
      if (layer.opaque) {
        closed = false;
        continue;
      }
      const imports = layer.read(s.imports);
      if (Array.isArray(imports))
        for (const child of imports) {
          lang.tick();
          enqueue(child, site);
        }
      else if (imports !== undefined) unresolved(site);
      const list = s.handlers && layer.read(s.handlers);
      if (Array.isArray(list))
        for (const item of list) {
          lang.tick();
          if (isClass(item)) handlers.add(item);
          else unresolved(site);
        }
      else if (list !== undefined) unresolved(site);
      const members = layer.read(s.members);
      if (members === undefined) continue;
      if (!Array.isArray(members)) {
        closed = false;
        continue;
      }
      for (const v of members) {
        lang.tick();
        if (!isClass(v) || owners.has(v)) {
          closed = false;
          continue;
        }
        owners.add(v);
      }
    }
    if (!closed) {
      unresolved(site);
      continue;
    }
    const unit = identity(target) ?? relative(site);
    for (const owner of owners) entries.push({ owner, site, unit });
  }
  return { entries, activations, open, handlers };
}

function named(
  c: Context,
  lang: Language,
  graph: ReturnType<typeof collect>,
  s: Named,
  key: string,
  boot: ts.CallExpression,
) {
  type Candidate = {
    id: string;
    owner: ts.ClassDeclaration;
    method: ts.MethodDeclaration;
    marker: ts.CallExpression;
    site: ts.Node;
  };
  const candidates: Candidate[] = [];
  const inputs: string[] = [];
  c.plan.declare([s.rule]);
  for (const { owner, unit, site } of graph.entries) {
    for (const m of owner.members) {
      if (
        !ts.isMethodDeclaration(m) ||
        m.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.StaticKeyword)
      )
        continue;
      const marker = lang.decorator(m, s.marker);
      if (!marker) continue;
      const id = JSON.stringify([
        "participant-name",
        key,
        boot.getStart(),
        s.rule.id,
        unit,
        identity(owner),
        relative(m),
        m.getStart(),
      ]);
      candidates.push({ id, owner, method: m, marker, site });
      inputs.push(id);
      c.plan.expect(id, [s.rule]);
    }
  }
  const domain =
    "participant names " + key + " " + boot.getStart() + " " + s.rule.id;
  c.plan.domain(domain, inputs, !graph.open);
  const sources = graph.activations.filter(
    (a) => a.origin === origin(s.activate),
  );
  const seen = new Map<string, ts.MethodDeclaration>();
  const ownerShape = new Map<ts.ClassDeclaration, boolean>();
  for (const { owner } of candidates) {
    if (ownerShape.has(owner)) continue;
    const decorators = ts.getDecorators(owner) ?? [];
    const injectable = lang.decorator(owner, s.participant);
    let simple =
      !lang.modified(owner) &&
      !owner.heritageClauses?.some(
        (h) => h.token === ts.SyntaxKind.ExtendsKeyword,
      ) &&
      (!decorators.length ||
        (decorators.length === 1 && injectable?.arguments.length === 0));
    const names = new Set<string>();
    for (const m of owner.members) {
      lang.tick();
      if (!ts.isMethodDeclaration(m) || !ts.isIdentifier(m.name) || !m.body) {
        simple = false;
        continue;
      }
      if (m.modifiers?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword))
        continue;
      if (names.has(m.name.text)) simple = false;
      names.add(m.name.text);
    }
    ownerShape.set(owner, simple);
  }
  evaluateCandidates(
    candidates.map(({ id, owner, method, marker, site }) => () => {
      lang.tick();
      const scoped = c.candidate(id);
      const unresolved = (
        node: ts.Node,
        reason = "Unresolved named registration",
      ) => {
        scoped.gap(reason, place(node), [s.rule.id]);
        scoped.check(s.rule, id, place(node), false, reason);
        c.plan.scanned(domain, id);
      };
      if (graph.open || sources.length > 1) return unresolved(boot);
      if (!sources.length) {
        scoped.inapplicable(s.rule, place(marker));
        c.plan.scanned(domain, id);
        return;
      }
      const call = sources[0].call;
      const arg = call.arguments[0];
      const config = arg && lang.value(arg);
      if (config !== undefined && !(config instanceof Fields))
        return unresolved(call);
      if (config instanceof Fields) {
        const enabled = config.read(s.option);
        if (enabled === false) {
          scoped.inapplicable(s.rule, place(marker));
          c.plan.scanned(domain, id);
          return;
        }
        if (enabled !== true && (config.has(s.option) || config.opaque))
          return unresolved(call);
      }
      if (
        !ownerShape.get(owner) ||
        ts.getDecorators(method)?.length !== 1 ||
        lang.modified(method)
      )
        return unresolved(method);
      if (marker.arguments.some(ts.isSpreadElement)) return unresolved(marker);
      const expr = marker.arguments[s.argument];
      const value = expr && lang.value(expr);
      const name =
        s.field && value instanceof Fields ? value.read(s.field) : value;
      if (name instanceof Failure) return unresolved(marker);
      if (
        typeof name !== "string" ||
        (!name && !s.allowEmptyName) ||
        (s.field && !(value instanceof Fields))
      ) {
        scoped.inapplicable(s.rule, place(marker));
        c.plan.scanned(domain, id);
        return;
      }
      const prior = seen.get(name);
      if (!prior) seen.set(name, method);
      scoped.check(
        s.rule,
        JSON.stringify([key, name]),
        place(marker),
        !!prior,
        "Duplicate " + s.marker.name + " registration",
        prior ? [place(prior), place(call)] : [],
      );
      c.plan.scanned(domain, id);
    }),
  );
}

export function participants(
  c: Context,
  lang: Language,
  s: Spec,
  boots: { boot: ts.CallExpression; key: string }[],
) {
  const ids = s.contracts.map((x) => x.rule.id);
  for (const { boot, key: input } of boots) {
    lang.tick();
    c.plan.scanned("participant boots", input);
    if (!ts.isPropertyAccessExpression(boot.expression)) {
      c.plan.partial("participant boots");
      c.gap("Unresolved participant entry", place(boot), ids);
      continue;
    }
    const entry = boot.expression.name.text;
    const parent = ts.isAwaitExpression(boot.parent)
      ? boot.parent.parent
      : boot.parent;
    const label =
      ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)
        ? parent.name.text
        : "";
    // Offsets distinguish repeated calls within one view only. Findings and
    // uncertainty must survive unrelated edits before the application entry.
    const key = JSON.stringify([relative(boot), entry, label]);
    const planKey = JSON.stringify([key, boot.getStart()]);
    const domain = "participant contracts " + planKey;
    const scoped = c.partition(key);
    const gap = (site: ts.Node) =>
      scoped.gap("Unresolved participant scope", place(site), ids);
    if (!reachedEntry(lang, boot)) {
      gap(boot);
      c.plan.domain(domain, [], false);
      continue;
    }
    const activation = s.activation;
    if (activation?.skipOption) {
      let defer = false;
      for (const arg of boot.arguments.slice(1)) {
        const opts = lang.value(arg);
        if (opts === undefined) continue;
        if (!(opts instanceof Fields)) {
          defer = true;
          break;
        }
        const value = opts.read(activation.skipOption);
        if (value !== undefined && value !== false) {
          defer = true;
          break;
        }
      }
      if (defer) {
        gap(boot);
        c.plan.domain(domain, [], false);
        continue;
      }
    }
    if (
      activation &&
      !activation.automatic.includes(entry) &&
      !receiverCalls(lang, boot, () => gap(boot)).some((x) =>
        activation.calls.includes(x.method),
      )
    )
      continue;
    const graph = collect(lang, s, boot, gap);
    if (s.handlers) inspectMethods(scoped, lang, boot, graph, s);
    // Enumerate ordinary provider contract sites before reading their
    // arguments or ancestry. Special aggregate checks have their own domains.
    const plannedInputs: string[] = [];
    const plannedCandidates: {
      candidate: string;
      check: OrdinaryContract;
      owner: ts.ClassDeclaration;
      unit: string;
      site: ts.Node;
      marker: ts.CallExpression;
    }[] = [];
    const plannedRules = s.contracts
      .filter(ordinaryContract)
      .map((check) => check.rule);
    c.plan.declare(plannedRules);
    for (const [checkIndex, check] of s.contracts.entries()) {
      if (!ordinaryContract(check)) continue;
      for (const { owner, unit, site } of graph.entries) {
        const marker = lang.decorator(owner, check.marker);
        if (!marker) continue;
        const candidate = JSON.stringify([
          "participant",
          planKey,
          checkIndex,
          unit,
          identity(owner),
        ]);
        plannedInputs.push(candidate);
        plannedCandidates.push({ candidate, check, owner, unit, site, marker });
        c.plan.expect(candidate, [check.rule]);
      }
    }
    c.plan.domain(domain, plannedInputs, !graph.open);
    for (const check of s.contracts) {
      if (ordinaryContract(check)) continue;
      if (
        check.kind === "handlerOnly" ||
        check.kind === "filterResult" ||
        check.kind === "nativeConflict"
      )
        continue;
      if (check.kind === "numericOptions") {
        numericOptions(scoped, lang, graph, check, planKey);
        continue;
      }
      if (check.kind === "uniqueName") {
        named(scoped, lang, graph, check, key, boot);
        continue;
      }
    }
    evaluateCandidates(
      plannedCandidates.map(
        ({ candidate, check, owner, unit, site, marker }) =>
          () => {
            lang.tick();
            let ok: boolean | undefined;
            if (check.kind === "integerArgument") {
              const expr = marker.arguments[check.argument];
              const value = expr && lang.value(expr);
              if (
                !lang.modified(owner) &&
                ts.getDecorators(owner)?.length === 1 &&
                !marker.arguments.some(ts.isSpreadElement) &&
                !(value instanceof Failure)
              ) {
                if (
                  value == null ||
                  value instanceof Fields ||
                  Array.isArray(value)
                )
                  ok = true;
                else if (typeof value !== "object")
                  ok = Number.isInteger(value);
              }
            } else ok = conforms(lang, owner, check);
            const subject = JSON.stringify([key, unit, identity(owner)]);
            const local = c.candidate(candidate).partition(key, subject);
            if (ok === undefined)
              local.gap("Unresolved participant shape", place(marker), [
                check.rule.id,
              ]);
            local.check(
              check.rule,
              subject,
              place(marker),
              ok === false,
              "Invalid " + check.marker.name + " provider",
              [place(site), place(boot)],
            );
            c.plan.scanned(domain, candidate);
          },
      ),
    );
  }
}

// Keep only option names in diagnostics. A type annotation does not prove
// that a receiver runs the referenced package implementation.
export function checkPayload(
  c: Context,
  lang: Language,
  node: ts.Node,
  s: NonNullable<Selector["payloadOptions"]>,
  origin: string,
  member?: string,
  injected?: boolean,
) {
  if (
    !ts.isCallExpression(node) ||
    !ts.isPropertyAccessExpression(node.expression)
  ) {
    c.inapplicable(s.rule, place(node));
    return;
  }
  const file = relative(node);
  const key = JSON.stringify([file, origin, member]);
  const scoped = c.partition(file, key);
  const unknown = () => {
    scoped.gap("Unresolved payload or options", place(node), [s.rule.id]);
    scoped.check(
      s.rule,
      key,
      place(node),
      false,
      "Unresolved payload or options",
    );
  };
  const receiver = construction(lang, node, origin);
  if (!receiver && !injected) return unknown();
  const arg = node.arguments[s.payload];
  const payload = arg && lang.value(arg);
  if (payload instanceof Failure) return unknown();
  if (typeof payload !== "string") {
    scoped.inapplicable(s.rule, place(node));
    return;
  }
  const option = node.arguments[s.options];
  const init = receiver?.arguments?.[0];
  // The defaults of an injected object are set where it is registered.
  const config = receiver
    ? init && lang.value(init)
    : new Failure("registered elsewhere");
  const defaults = config instanceof Fields ? config.read(s.defaults) : config;
  const sources = [defaults, option && lang.value(option)];
  const invalid = sources.some(
    (x) => x instanceof Fields && s.objectOnly.some((k) => x.has(k)),
  );
  if (
    !invalid &&
    sources.some((x) => x != null && (!(x instanceof Fields) || x.opaque))
  )
    return unknown();
  scoped.check(
    s.rule,
    key,
    place(node),
    invalid,
    "Object-only options with a string payload",
    receiver && [place(receiver)],
  );
}

function inspectMethods(
  c: Context,
  lang: Language,
  boot: ts.CallExpression,
  graph: ReturnType<typeof collect>,
  s: Spec,
) {
  const { handlers } = graph;
  const owners = new Set([...graph.entries.map((x) => x.owner), ...handlers]);
  const inherited = Array.from(handlers).some((h) => {
    lang.tick();
    return h.heritageClauses?.some(
      (x) => x.token === ts.SyntaxKind.ExtendsKeyword,
    );
  });
  const transport = s.transport;
  const opts = boot.arguments[1] && lang.value(boot.arguments[1]);
  const expr =
    transport &&
    opts instanceof Fields &&
    opts.expressions.get(transport.field);
  const mode =
    expr &&
    ts.isPropertyAccessExpression(expr) &&
    lang.origin(expr.expression) === origin(transport!.enum)
      ? expr.name.text
      : "unknown";
  type MethodContract = Extract<
    Contract,
    { kind: "handlerOnly" | "filterResult" | "nativeConflict" }
  >;
  const candidates: {
    id: string;
    check: MethodContract;
    owner: ts.ClassDeclaration;
    method: ts.MethodDeclaration;
    marker: ts.CallExpression;
  }[] = [];
  const inputs: string[] = [];
  const checks = s.contracts.filter(
    (check): check is MethodContract =>
      check.kind === "handlerOnly" ||
      check.kind === "filterResult" ||
      check.kind === "nativeConflict",
  );
  c.plan.declare(checks.map((check) => check.rule));
  for (const owner of owners) {
    lang.tick();
    for (const m of owner.members) {
      lang.tick();
      if (
        !ts.isMethodDeclaration(m) ||
        !m.body ||
        !ts.isIdentifier(m.name) ||
        m.modifiers?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword)
      )
        continue;
      if (!lang.modified(owner))
        for (const marker of transport?.markers ?? []) {
          const d = lang.decorator(m, marker);
          if (d)
            c.observe(
              place(d),
              "listener",
              marker.name,
              handlers.has(owner)
                ? "controller"
                : graph.open
                  ? "unknown"
                  : "provider",
              undefined,
              [place(boot)],
              { transport: mode, method: m.name.text },
            );
        }
      for (const [index, check] of checks.entries()) {
        const mark = lang.decorator(m, check.marker);
        if (!mark) continue;
        const id = JSON.stringify([
          "participant-method",
          relative(boot),
          boot.getStart(),
          index,
          identity(owner),
          relative(m),
          m.getStart(),
        ]);
        candidates.push({ id, check, owner, method: m, marker: mark });
        inputs.push(id);
        c.plan.expect(id, [check.rule]);
      }
    }
  }
  const domain =
    "participant methods " + relative(boot) + " " + boot.getStart();
  c.plan.domain(domain, inputs, !graph.open);
  evaluateCandidates(
    candidates.map(({ id, check, owner, method, marker }) => () => {
      const scoped = c.candidate(id);
      const subject = identity(owner) + "#" + method.name.getText();
      const unknown = (site: ts.Node, reason: string) => {
        scoped.gap(reason, place(site), [check.rule.id]);
        scoped.check(check.rule, subject, place(marker), false, reason);
      };
      const inactive = () => {
        scoped.inapplicable(check.rule, place(marker));
        c.plan.scanned(domain, id);
      };
      const violation = (site: ts.Node, message: string, related: Place[]) =>
        scoped.finding(check.rule, subject, place(site), message, related);
      if (lang.modified(owner)) {
        unknown(marker, "Modified participant method owner");
        c.plan.scanned(domain, id);
        return;
      }
      const active = handlers.has(owner);
      if (check.kind === "handlerOnly") {
        const invalid =
          !active &&
          !graph.open &&
          !owner.heritageClauses?.length &&
          !inherited;
        if (invalid)
          violation(marker, "Handler registered only as a provider", [
            place(boot),
          ]);
        else if (graph.open)
          scoped.gap(
            "Unresolved participant handler ownership",
            place(marker),
            [check.rule.id],
          );
        scoped.check(
          check.rule,
          subject,
          place(marker),
          false,
          "Handler ownership",
        );
        c.plan.scanned(domain, id);
        return;
      }
      if (!active) {
        inactive();
        return;
      }
      const binding = lang.decorator(method, check.binding);
      if (!binding) {
        inactive();
        return;
      }
      if (
        ts.getDecorators(method)?.length !== 2 ||
        binding.arguments.length !== 1
      ) {
        unknown(marker, "Unresolved participant binding");
        c.plan.scanned(domain, id);
        return;
      }
      const arg = binding.arguments[0];
      if (check.kind === "nativeConflict") {
        const name = lang.origin(arg);
        if (name !== origin(check.interceptor)) {
          if (!name) unknown(binding, "Unresolved response interceptor");
          else inactive();
          c.plan.scanned(domain, id);
          return;
        }
        // Native mode is method-wide. Multiple parameter decorators can
        // overwrite the same metadata, so never judge them independently.
        const responses: ts.CallExpression[] = [];
        const origins = new Set(check.parameters.map(origin));
        for (const parameter of method.parameters) {
          for (const decorator of ts.getDecorators(parameter) ?? []) {
            lang.tick();
            const call = decorator.expression;
            if (
              ts.isCallExpression(call) &&
              origins.has(lang.origin(call.expression) ?? "")
            )
              responses.push(call);
          }
        }
        if (!responses.length) {
          inactive();
          return;
        }
        const [response] = responses;
        const options = response.arguments[0];
        const fields = options && lang.value(options);
        const mode =
          fields instanceof Fields ? fields.read(check.passthrough) : undefined;
        const uncertain =
          responses.length !== 1 ||
          response.arguments.length > 1 ||
          (options && !(fields instanceof Fields)) ||
          (mode !== undefined && typeof mode !== "boolean");
        if (uncertain) unknown(marker, "Unresolved native response options");
        else {
          if (!mode)
            violation(
              response,
              "Native response conflicts with the interceptor",
              [place(binding), place(boot)],
            );
          scoped.check(
            check.rule,
            subject,
            place(marker),
            false,
            "Native response conflict",
          );
        }
        c.plan.scanned(domain, id);
        return;
      }
      const filter = lang.value(arg);
      if (filter instanceof Failure) {
        unknown(binding, "Unresolved attached filter");
        c.plan.scanned(domain, id);
        return;
      }
      if (!isClass(filter)) {
        inactive();
        return;
      }
      if (lang.modified(filter)) {
        unknown(binding, "Modified attached filter");
        c.plan.scanned(domain, id);
        return;
      }
      if (
        !filter.heritageClauses?.some(
          (h) =>
            h.token === ts.SyntaxKind.ImplementsKeyword &&
            h.types.some(
              (t) => lang.origin(t.expression, true) === origin(check.contract),
            ),
        )
      ) {
        inactive();
        return;
      }
      const fn = filter.members.find(
        (item) =>
          ts.isMethodDeclaration(item) &&
          ts.isIdentifier(item.name) &&
          item.name.text === check.member &&
          !item.modifiers?.some(
            (x) => x.kind === ts.SyntaxKind.StaticKeyword,
          ) &&
          !ts.getDecorators(item)?.length,
      );
      if (fn && ts.isMethodDeclaration(fn) && inert(lang, fn))
        violation(fn, "Attached filter returns a plain result or no value", [
          place(binding),
          place(boot),
        ]);
      scoped.check(
        check.rule,
        subject,
        place(marker),
        false,
        "Attached filter result",
      );
      c.plan.scanned(domain, id);
    }),
  );
}

export function construction(
  lang: Language,
  node: ts.CallExpression,
  origin: string,
) {
  if (
    !ts.isPropertyAccessExpression(node.expression) ||
    ts.isOptionalChain(node)
  )
    return;
  let expr: ts.Expression = node;
  if (ts.isAwaitExpression(expr.parent)) expr = expr.parent;
  const st = expr.parent;
  if (
    !(ts.isExpressionStatement(st) && ts.isSourceFile(st.parent)) &&
    !(
      ts.isVariableDeclaration(st) &&
      ts.isVariableStatement(st.parent.parent) &&
      ts.isSourceFile(st.parent.parent.parent)
    )
  )
    return;
  let receiver = unbox(node.expression.expression);
  for (let i = 0; i < 8; i++) {
    if (ts.isPropertyAccessExpression(receiver) && !ts.isOptionalChain(receiver)) {
      receiver = unbox(receiver.expression);
      continue;
    }
    if (ts.isIdentifier(receiver)) {
      const d = lang.declaration(receiver);
      if (d && ts.isBindingElement(d)) {
        let cur: ts.BindingElement = d;
        let decl: ts.VariableDeclaration | undefined;
        for (let j = 0; j < 8; j++) {
          if (cur.dotDotDotToken || cur.initializer) return;
          if (!ts.isObjectBindingPattern(cur.parent)) return;
          const owner = cur.parent.parent;
          if (ts.isVariableDeclaration(owner)) {
            decl = owner;
            break;
          }
          if (ts.isBindingElement(owner)) {
            cur = owner;
            continue;
          }
          return;
        }
        if (
          !decl ||
          !decl.initializer ||
          !(decl.parent.flags & ts.NodeFlags.Const) ||
          !ts.isSourceFile(decl.parent.parent.parent) ||
          decl.getSourceFile() !== node.getSourceFile() ||
          decl.end >= node.pos ||
          lang.modified(decl)
        )
          return;
        receiver = unbox(decl.initializer);
        continue;
      }
      if (
        !d ||
        !ts.isVariableDeclaration(d) ||
        !d.initializer ||
        !(d.parent.flags & ts.NodeFlags.Const) ||
        !ts.isSourceFile(d.parent.parent.parent) ||
        d.getSourceFile() !== node.getSourceFile() ||
        d.end >= node.pos ||
        lang.modified(d)
      )
        return;
      receiver = unbox(d.initializer);
      continue;
    }
    break;
  }
  if (
    !ts.isNewExpression(receiver) ||
    lang.origin(receiver.expression) !== origin ||
    node.arguments.some(ts.isSpreadElement)
  )
    return;
  return receiver;
}

// Compare a single active named configuration with direct class and method
// overrides. A callback, another decorator or an unresolved skip can change it.
function numericOptions(
  c: Context,
  lang: Language,
  graph: ReturnType<typeof collect>,
  s: Extract<Contract, { kind: "numericOptions" }>,
  scopeKey: string,
) {
  type Candidate = {
    id: string;
    owner: ts.ClassDeclaration;
    method: ts.MethodDeclaration;
    field: string;
  };
  const candidates: Candidate[] = [];
  const inputs: string[] = [];
  c.plan.declare([s.rule]);
  for (const owner of graph.handlers) {
    for (const method of owner.members) {
      if (
        !ts.isMethodDeclaration(method) ||
        !ts.isIdentifier(method.name) ||
        !method.body ||
        method.modifiers?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword) ||
        !s.routes.some((route) => lang.decorator(method, route))
      )
        continue;
      for (const field of s.fields) {
        const id = JSON.stringify([
          "participant-numeric",
          scopeKey,
          identity(owner),
          relative(method),
          method.getStart(),
          field,
        ]);
        candidates.push({ id, owner, method, field });
        inputs.push(id);
        c.plan.expect(id, [s.rule]);
      }
    }
  }
  const domain = "participant numeric options " + scopeKey;
  c.plan.domain(domain, inputs, !graph.open);
  if (!candidates.length) return;
  let state:
    | { kind: "inactive" }
    | { kind: "unknown"; node: ts.Node; reason: string }
    | { kind: "active"; call: ts.CallExpression; base: Fields; name: string };
  if (graph.open || graph.activations.length > 1)
    state = {
      kind: "unknown",
      node: graph.activations[0]?.call ?? candidates[0].method,
      reason: "Unresolved numeric registration",
    };
  else {
    const activation = graph.activations[0];
    if (!activation || activation.origin !== origin(s.activate))
      state = { kind: "inactive" };
    else if (activation.call.arguments.length !== 1)
      state = {
        kind: "unknown",
        node: activation.call,
        reason: "Unresolved numeric registration options",
      };
    else {
      const list = lang.value(activation.call.arguments[0]);
      if (
        !Array.isArray(list) ||
        list.length !== 1 ||
        !(list[0] instanceof Fields)
      )
        state = {
          kind: "unknown",
          node: activation.call,
          reason: "Unresolved numeric registration options",
        };
      else {
        const base = list[0];
        const name = base.read(s.key) ?? s.fallback;
        if (typeof name !== "string" || base.read(s.conditional) != null)
          state = {
            kind: "unknown",
            node: activation.call,
            reason: "Unresolved conditional numeric registration",
          };
        else state = { kind: "active", call: activation.call, base, name };
      }
    }
  }
  function options(d: ts.CallExpression | undefined, key: string) {
    if (!d) return new Fields();
    const arg = d.arguments.length === 1 && lang.value(d.arguments[0]);
    if (!(arg instanceof Fields)) return;
    const selected = arg.read(key);
    return selected === undefined
      ? new Fields()
      : selected instanceof Fields
        ? selected
        : undefined;
  }
  evaluateCandidates(
    candidates.map(({ id, owner, method: m, field }) => () => {
      lang.tick();
      const scoped = c.candidate(id);
      const subject = identity(owner) + "#" + m.name.getText() + "#" + field;
      const unresolved = (node: ts.Node, reason: string) => {
        scoped.gap(reason, place(node), [s.rule.id]);
        scoped.check(s.rule, subject, place(node), false, reason);
        c.plan.scanned(domain, id);
      };
      const inactive = () => {
        scoped.inapplicable(s.rule, place(m));
        c.plan.scanned(domain, id);
      };
      if (state.kind === "inactive") return inactive();
      if (state.kind === "unknown") return unresolved(state.node, state.reason);
      const cls = lang.decorator(owner, s.marker);
      if (lang.modified(owner) || owner.heritageClauses?.length) {
        unresolved(m, "Unresolved numeric handler class");
        return;
      }
      if (!lang.decorator(owner, s.owner)) return inactive();
      if (ts.getDecorators(owner)?.length !== (cls ? 2 : 1)) {
        unresolved(m, "Unresolved numeric handler decorators");
        return;
      }
      const parent = options(cls, state.name);
      if (!parent) {
        unresolved(cls ?? m, "Unresolved class numeric options");
        return;
      }
      const guard = lang.decorator(m, s.binding);
      const local = lang.decorator(m, s.marker);
      if (!guard) return inactive();
      const guardOrigin =
        guard.arguments.length === 1
          ? lang.origin(guard.arguments[0])
          : undefined;
      if (guardOrigin !== origin(s.guard)) {
        if (!guardOrigin) unresolved(guard, "Unresolved route guard binding");
        else inactive();
        return;
      }
      if (ts.getDecorators(m)?.length !== (local ? 3 : 2)) {
        unresolved(guard, "Unresolved route option decorators");
        return;
      }
      const methodOptions = options(local, state.name);
      if (!methodOptions) {
        unresolved(local ?? guard, "Unresolved method numeric options");
        return;
      }
      const override = methodOptions.read(field);
      const inherited = override === undefined ? parent.read(field) : override;
      const value = inherited ?? state.base.read(field);
      if (value instanceof Failure) {
        unresolved(guard, "Unresolved guarded option");
        return;
      }
      const invalid =
        typeof value === "boolean" ||
        (typeof value === "string" &&
          (!value.trim() || Number.isNaN(Number(value))));
      const site =
        inherited == null ? state.call : override === undefined ? cls! : local!;
      if (invalid)
        scoped.finding(
          s.rule,
          subject,
          place(site),
          "Non-numeric " + field + " on a guarded route",
          [place(guard)],
        );
      scoped.check(
        s.rule,
        subject,
        place(site),
        false,
        "Numeric guarded option",
      );
      c.plan.scanned(domain, id);
    }),
  );
}
