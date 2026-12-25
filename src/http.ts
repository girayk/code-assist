import ts from "typescript";
import { Context } from "./model";
import { Pack } from "./pack";
import {
  Language,
  Fields,
  Failure,
  Place,
  Value,
  place,
  relative,
  unbox,
  identity,
} from "./language";
import { receiverCalls } from "./receivers";
import { evaluateCandidates } from "./coverage";
type Scope = NonNullable<Pack["scope"]>;
type Options = NonNullable<Scope["http"]>;

// A direct inert result cannot send a response or construct a stream.
export function inert(lang: Language, m: ts.MethodDeclaration) {
  if (
    !m.body ||
    m.asteriskToken ||
    m.parameters.some((p) => p.initializer || !ts.isIdentifier(p.name))
  )
    return false;
  const [st, ...rest] = m.body.statements;
  if (!st) return true;
  if (rest.length || !ts.isReturnStatement(st)) return false;
  function literal(e: ts.Expression): boolean {
    lang.tick();
    const v = unbox(e);
    if (ts.isObjectLiteralExpression(v))
      return v.properties.every(
        (p) =>
          ts.isPropertyAssignment(p) &&
          !ts.isComputedPropertyName(p.name) &&
          p.name.getText().replace(/['"]/g, "") !== "__proto__" &&
          literal(p.initializer),
      );
    if (ts.isArrayLiteralExpression(v)) return v.elements.every(literal);
    return (
      ts.isStringLiteralLike(v) ||
      ts.isNumericLiteral(v) ||
      [
        ts.SyntaxKind.NullKeyword,
        ts.SyntaxKind.TrueKeyword,
        ts.SyntaxKind.FalseKeyword,
      ].includes(v.kind)
    );
  }
  return !st.expression || literal(st.expression);
}
function badKey(v: Value) {
  return (
    v === null || v === "" || typeof v === "number" || typeof v === "boolean"
  );
}
function path(v: Value) {
  if (
    typeof v !== "string" ||
    !/^[a-zA-Z0-9_/:.-]*$/.test(v) ||
    v.includes("//")
  )
    return;
  return v.replace(/^\/|\/$/g, "");
}
export function checkHttp(
  c: Context,
  lang: Language,
  h: Options,
  routes: NonNullable<Scope["routes"]>,
  host: string,
  boot: ts.CallExpression,
  owners: ts.ClassDeclaration[],
  open: boolean,
  intercepted: boolean,
  answered: boolean,
) {
  const dest = ts.isAwaitExpression(boot.parent)
    ? boot.parent.parent
    : undefined;
  const instance =
    dest && ts.isVariableDeclaration(dest) && ts.isIdentifier(dest.name)
      ? dest.name.text
      : "";
  const application = [place(boot).file, instance];
  const args = boot.arguments;
  const opts =
    args.length === 1
      ? new Fields()
      : args.length === 2
        ? lang.value(args[1])
        : undefined;
  if (!(opts instanceof Fields) || opts.read(h.adapterMarker) !== undefined)
    return;
  const cookies = opts.read(h.cookies);
  if (cookies instanceof Fields || cookies instanceof Failure) {
    const key = cookies instanceof Fields ? cookies.read(h.secret) : cookies;
    if (key !== undefined) {
      const candidate = JSON.stringify([
        "http-secret",
        place(boot).file,
        boot.getStart(),
      ]);
      c.plan.expect(candidate, [h.secretRule]);
      const scoped = c.candidate(candidate);
      if (cookies instanceof Failure)
        scoped.gap("Unresolved signing configuration", place(args[1]), [
          h.secretRule.id,
        ]);
      if (
        key instanceof Failure ||
        (Array.isArray(key) &&
          key.some((x) => x instanceof Failure) &&
          !key.some(badKey))
      )
        scoped.gap("Unresolved signing configuration", place(args[1]), [
          h.secretRule.id,
        ]);
      scoped.check(
        h.secretRule,
        h.secret,
        place(args[1]),
        Array.isArray(key) ? !key.length || key.some(badKey) : badKey(key),
        "Invalid signing key configuration",
      );
    }
  }
  const policy = opts.read(h.policy);
  const duplicatePolicyUnknown =
    policy instanceof Failure ||
    (policy instanceof Fields && policy.read(h.duplicate) instanceof Failure);
  const routeOrderingUnknown =
    policy instanceof Failure ||
    (policy instanceof Fields && policy.read(h.shadow) instanceof Failure) ||
    opts.read(h.strategy) instanceof Failure;
  if (duplicatePolicyUnknown)
    c.gap("Unknown duplicate policy", place(boot), [h.conflictRule.id]);
  if (routeOrderingUnknown)
    c.gap("Unknown route ordering", place(boot), [h.shadowRule.id]);
  const strict =
    policy instanceof Fields && policy.read(h.duplicate) === h.reject;
  const order = opts.read(h.strategy);
  const shadow =
    policy instanceof Fields &&
    policy.read(h.shadow) === h.reject &&
    (order === undefined || order === h.declaration);
  let interrupted = false;
  const calls = receiverCalls(lang, boot, () => {
    interrupted = true;
  });
  type HookCheck = {
    rule: typeof h.lateRule;
    candidate: string;
    subject: string;
    finding?: { message: string; related: Place[] };
    unknown?: Place;
    inapplicable?: boolean;
  };
  const hookChecks: HookCheck[] = [];
  const hookByCall = new Map<number, { late: HookCheck; repeat: HookCheck }>();
  for (const [index, { call, method }] of calls.entries()) {
    if (!h.once.includes(method)) continue;
    const make = (rule: typeof h.lateRule): HookCheck => {
      const candidate = JSON.stringify([
        "http-hook",
        place(boot).file,
        boot.getStart(),
        call.getStart(),
        index,
        rule.id,
      ]);
      c.plan.expect(candidate, [rule]);
      const check = { rule, candidate, subject: method };
      hookChecks.push(check);
      return check;
    };
    hookByCall.set(index, {
      late: make(h.lateRule),
      repeat: make(h.repeatRule),
    });
  }
  const registered = new Map<string, ts.Node>();
  let started: ts.CallExpression | undefined,
    prefix: string | undefined = "",
    version: Fields | undefined,
    uncertain = false;
  for (const [
    index,
    { call, method, arg, chain, ordered, joined },
  ] of calls.entries()) {
    lang.tick();
    if (!ordered) {
      c.gap("Unjoined asynchronous receiver helper", place(call), [
        h.lateRule.id,
        h.repeatRule.id,
      ]);
      if (!started) uncertain = true;
      const planned = hookByCall.get(index);
      if (planned) {
        planned.late.unknown = place(call);
        planned.repeat.unknown = place(call);
      }
      continue;
    }
    if (h.once.includes(method)) {
      const prior = registered.get(method);
      const planned = hookByCall.get(index);
      if (planned) {
        const chosen = started ? planned.late : planned.repeat;
        const skipped = started ? planned.repeat : planned.late;
        skipped.inapplicable = true;
        if (call.arguments.length) {
          planned.late.inapplicable = true;
          planned.repeat.inapplicable = true;
        } else if (started || prior) {
          chosen.finding = {
            message: started
              ? "Security hook registered after startup"
              : "Security hook registered twice",
            related: [place((started ?? prior)!), ...chain.slice(1)],
          };
        }
      }
      if (!call.arguments.length) registered.set(method, call);
    }
    if (started) continue;
    if (h.start.includes(method) && joined) started = call;
    if (method === h.prefix) prefix = path(arg);
    if (method === h.interceptors) intercepted = true;
    if (h.responders?.methods.includes(method)) answered = true;
    if (method === h.versioning) {
      if (arg instanceof Fields) version = arg;
      else uncertain = true;
    }
  }
  evaluateCandidates(
    hookChecks.map((item) => () => {
      const scoped = c.candidate(item.candidate);
      if (item.unknown) {
        scoped.gap("Unjoined asynchronous receiver helper", item.unknown, [
          item.rule.id,
        ]);
        scoped.check(
          item.rule,
          item.subject,
          item.unknown,
          false,
          "Unresolved security hook order",
        );
      } else if (item.inapplicable) scoped.inapplicable(item.rule, place(boot));
      else
        scoped.check(
          item.rule,
          item.subject,
          place(boot),
          !!item.finding,
          item.finding?.message ?? "Security hook order is valid",
          item.finding?.related,
        );
    }),
  );
  if (!started) return;
  type RouteWitness = {
    subject: string;
    site: ReturnType<typeof place>;
    message: string;
    related: ReturnType<typeof place>[];
  };
  type RouteEval = {
    rule: typeof h.conflictRule;
    candidate: string;
    site: ReturnType<typeof place>;
    applicable: boolean;
    unknown: boolean;
    witnesses: RouteWitness[];
  };
  const routeEvals = new Map<ts.MethodDeclaration, RouteEval[]>();
  for (const owner of new Set(owners)) {
    const ctrl = lang.decorator(owner, routes.owner);
    if (
      !ctrl ||
      lang.modified(owner) ||
      ctrl.arguments.length > 1 ||
      ts.getDecorators(owner)?.length !== 1
    )
      continue;
    const config = ctrl.arguments.length ? lang.value(ctrl.arguments[0]) : "";
    if (config instanceof Fields && config.read(host) !== undefined) continue;
    if (
      path(config instanceof Fields ? (config.read(h.path) ?? "") : config) ===
      undefined
    )
      continue;
    const memberNames = owner.members.flatMap((member) =>
      member.name ? [member.name.getText()] : [],
    );
    const repeatedNames = new Set(
      memberNames.filter((name, index) => memberNames.indexOf(name) !== index),
    );
    for (const method of owner.members) {
      if (
        !ts.isMethodDeclaration(method) ||
        !ts.isIdentifier(method.name) ||
        repeatedNames.has(method.name.text) ||
        !method.body ||
        method.modifiers?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword)
      )
        continue;
      const selector = lang.decorator(method, h.stream)
        ? h.stream
        : routes.methods.find((x) => lang.decorator(method, x));
      const route = selector && lang.decorator(method, selector);
      const override = lang.decorator(method, h.override);
      if (
        !route ||
        ts.getDecorators(method)?.length !== (override ? 2 : 1) ||
        route.arguments.length > 1
      )
        continue;
      const key = [
        place(boot).file,
        boot.getStart(),
        relative(owner),
        owner.getStart(),
        method.getStart(),
      ];
      const evals = [
        h.conflictRule,
        h.shadowRule,
        h.responseRule,
        h.streamRule,
      ].map((rule) => {
        const candidate = JSON.stringify(["http-route", ...key, rule.id]);
        c.plan.expect(candidate, [rule]);
        return {
          rule,
          candidate,
          site: place(route),
          applicable: false,
          unknown: false,
          witnesses: [] as RouteWitness[],
        };
      });
      routeEvals.set(method, evals);
    }
  }
  const markRouteUnknown = () => {
    for (const evals of routeEvals.values())
      for (const item of evals) {
        if (item.unknown) continue;
        item.unknown = true;
        c.candidate(item.candidate).gap(
          "Unresolved application route settings",
          item.site,
          [item.rule.id],
        );
      }
  };
  const markRuleUnknown = (rule: typeof h.conflictRule, reason: string) => {
    for (const evals of routeEvals.values()) {
      const item = evals.find((x) => x.rule.id === rule.id);
      if (!item || item.unknown) continue;
      item.unknown = true;
      c.candidate(item.candidate).gap(reason, item.site, [item.rule.id]);
    }
  };
  const finishRouteChecks = () => {
    for (const evals of routeEvals.values())
      for (const item of evals) {
        const scoped = c.candidate(item.candidate);
        const first = item.witnesses[0];
        if (item.unknown)
          scoped.check(
            item.rule,
            item.rule.id,
            item.site,
            false,
            "Unresolved application route check",
          );
        else if (item.applicable && first) {
          scoped.check(
            item.rule,
            first.subject,
            first.site,
            true,
            first.message,
            first.related,
          );
          for (const extra of item.witnesses.slice(1))
            scoped.finding(
              item.rule,
              extra.subject,
              extra.site,
              extra.message,
              extra.related,
            );
        } else if (item.applicable)
          scoped.check(
            item.rule,
            item.rule.id,
            item.site,
            false,
            "Route check passed",
          );
        else scoped.inapplicable(item.rule, item.site);
      }
  };
  const routeGap = () => {
    markRouteUnknown();
    c.gap("Unresolved application route settings", place(boot), [
      h.conflictRule.id,
      h.shadowRule.id,
      h.responseRule.id,
      h.streamRule.id,
    ]);
  };
  if (duplicatePolicyUnknown)
    markRuleUnknown(h.conflictRule, "Unknown duplicate policy");
  if (routeOrderingUnknown)
    markRuleUnknown(h.shadowRule, "Unknown route ordering");
  if (uncertain || prefix === undefined) {
    routeGap();
    finishRouteChecks();
    return;
  }
  if (open || interrupted) routeGap();
  let tag = h.defaultPrefix;
  if (version) {
    const type = version.expressions.get(h.type);
    if (
      !type ||
      !ts.isPropertyAccessExpression(type) ||
      lang.origin(type.expression) !== h.enum.from + "#" + h.enum.name ||
      type.name.text !== h.uri
    ) {
      routeGap();
      finishRouteChecks();
      return;
    }
    const v = version.read(h.versionPrefix);
    if (v === false) tag = "";
    else if (typeof v === "string" && /^\w*$/.test(v)) tag = v;
    else if (v !== undefined) {
      routeGap();
      finishRouteChecks();
      return;
    }
  }
  for (const owner of new Set(owners)) {
    lang.tick();
    const ctrl = lang.decorator(owner, routes.owner);
    if (
      !ctrl ||
      lang.modified(owner) ||
      ctrl.arguments.length > 1 ||
      ts.getDecorators(owner)?.length !== 1
    )
      continue;
    const config = ctrl.arguments.length ? lang.value(ctrl.arguments[0]) : "";
    if (config instanceof Fields && config.read(host) !== undefined) continue;
    const base = path(
      config instanceof Fields ? (config.read(h.path) ?? "") : config,
    );
    if (base === undefined) continue;
    const seen = new Map<string, ts.MethodDeclaration>(),
      parameters = new Map<string, ts.MethodDeclaration>();
    const names = new Set<string>(),
      repeated = new Set<string>();
    for (const member of owner.members) {
      lang.tick();
      if (member.name) {
        const name = member.name.getText();
        if (names.has(name)) repeated.add(name);
        names.add(name);
      }
    }
    for (const m of owner.members) {
      lang.tick();
      if (
        !ts.isMethodDeclaration(m) ||
        !ts.isIdentifier(m.name) ||
        repeated.has(m.name.text) ||
        !m.body ||
        m.modifiers?.some((x) => x.kind === ts.SyntaxKind.StaticKeyword)
      )
        continue;
      const stream = lang.decorator(m, h.stream);
      const selector = stream
        ? h.stream
        : routes.methods.find((x) => lang.decorator(m, x));
      if (!selector) continue;
      const route = lang.decorator(m, selector)!;
      const override = lang.decorator(m, h.override);
      if (
        ts.getDecorators(m)?.length !== (override ? 2 : 1) ||
        route.arguments.length > 1
      )
        continue;
      const tail = path(
        route.arguments.length ? lang.value(route.arguments[0]) : "",
      );
      const versionSource =
        config instanceof Fields && config.read(h.version) !== undefined
          ? config
          : version;
      const versionKey =
        versionSource === version ? h.defaultVersion : h.version;
      const selected = !version
        ? undefined
        : override
          ? override.arguments.length === 1
            ? lang.value(override.arguments[0])
            : null
          : versionSource?.read(versionKey);
      const expr = override
        ? override.arguments.length === 1
          ? override.arguments[0]
          : undefined
        : versionSource?.expressions.get(versionKey);
      const selectedExpression = expr && unbox(expr);
      const neutralVersion = Symbol();
      // A flattened spread changes source indexes. Never match a symbol to a different value.
      const elements =
        selectedExpression &&
        ts.isArrayLiteralExpression(selectedExpression) &&
        !selectedExpression.elements.some(ts.isSpreadElement)
          ? selectedExpression.elements
          : undefined;
      const values = (Array.isArray(selected) ? selected : [selected]).map(
        (value, index) => {
          const site = Array.isArray(selected)
            ? elements?.[index]
            : selectedExpression;
          return version &&
            h.neutral &&
            site &&
            lang.origin(unbox(site)) === h.neutral.from + "#" + h.neutral.name
            ? neutralVersion
            : value;
        },
      );
      if (
        tail === undefined ||
        !values.length ||
        values.some(
          (v) =>
            v !== neutralVersion &&
            !(v === undefined && !Array.isArray(selected)) &&
            (typeof v !== "string" || !/^[-.\w]+$/.test(v)),
        )
      ) {
        routeGap();
        continue;
      }
      const at = place(route),
        subject = JSON.stringify([
          ...application,
          identity(owner),
          m.name.text,
        ]);
      for (const v of new Set(values)) {
        lang.tick();
        const neutral = v === neutralVersion;
        const target =
          "/" +
          [prefix, v === undefined || neutral ? "" : tag + v, base, tail]
            .filter(Boolean)
            .join("/");
        const key = selector.name.toUpperCase() + " " + target;

        const params = m.parameters.flatMap((p) => {
          const d = lang.decorator(p, h.param);
          const k = d?.arguments[0] && lang.value(d.arguments[0]);
          return typeof k === "string" ? [k] : [];
        });
        c.observe(
          at,
          "effectiveRoute",
          key,
          open || interrupted ? "partial" : "resolved",
          undefined,
          [place(ctrl), place(started)],
          { params, version: typeof v === "string" ? v : "", prefix, instance },
        );
        if (open || interrupted) continue;
        if (
          !version &&
          (override ||
            (config instanceof Fields && config.read(h.version) !== undefined))
        )
          continue;
        const prior = seen.get(key);
        const conflictCheck = routeEvals
          .get(m)
          ?.find((x) => x.rule.id === h.conflictRule.id);
        if (strict && !stream && !target.includes(":"))
          conflictCheck && (conflictCheck.applicable = true);
        if (
          strict &&
          !stream &&
          !target.includes(":") &&
          prior &&
          prior.name.getText() !== m.name.text
        )
          conflictCheck?.witnesses.push({
            subject,
            site: at,
            message: "Duplicate route " + key,
            related: [place(prior), place(boot)],
          });
        seen.set(key, m);
        // Only a final, unconstrained parameter preceding a literal sibling
        // establishes this ordered overlap. Leave other pattern pairs open.
        if (shadow && !stream && !owner.heritageClauses?.length) {
          const boundary = key.lastIndexOf("/") + 1,
            head = key.slice(0, boundary),
            leaf = key.slice(boundary);
          if (!head.includes(":")) {
            const shadowCheck = routeEvals
              .get(m)
              ?.find((x) => x.rule.id === h.shadowRule.id);
            shadowCheck && (shadowCheck.applicable = true);
            if (/^:[A-Za-z_][A-Za-z0-9_]*$/.test(leaf) && !parameters.has(head))
              parameters.set(head, m);
            const earlier = parameters.get(head);
            if (earlier && /^[A-Za-z0-9_-]+$/.test(leaf))
              shadowCheck?.witnesses.push({
                subject,
                site: at,
                message: "Earlier parameter route shadows " + key,
                related: [place(earlier), place(boot)],
              });
          }
        }
      }
      const direct = inert(lang, m);
      if (stream && (intercepted || !direct || owner.heritageClauses?.length)) {
        const check = routeEvals
          .get(m)
          ?.find((x) => x.rule.id === h.streamRule.id);
        if (check && !check.unknown) {
          check.unknown = true;
          c.candidate(check.candidate).gap(
            "Unresolved effective stream result",
            check.site,
            [check.rule.id],
          );
        }
        continue;
      }
      if (
        open ||
        interrupted ||
        (!version &&
          (override ||
            (config instanceof Fields &&
              config.read(h.version) !== undefined))) ||
        intercepted ||
        !direct
      )
        continue;
      const native = m.parameters.flatMap((p) =>
        h.responses.flatMap((s) => lang.decorator(p, s) ?? []),
      );
      if (
        m.parameters.some((p) =>
          (ts.getDecorators(p) ?? []).some(
            (d) =>
              !native.includes(d.expression as ts.CallExpression) &&
              d.expression !== lang.decorator(p, h.param),
          ),
        )
      )
        continue;
      if (stream && !native.length) {
        const streamCheck = routeEvals
          .get(m)
          ?.find((x) => x.rule.id === h.streamRule.id);
        if (streamCheck) {
          streamCheck.applicable = true;
          streamCheck.witnesses.push({
            subject,
            site: at,
            message: "Stream handler returns no observable",
            related: [],
          });
        }
      } else if (!stream && native.length === 1) {
        const responseCheck = routeEvals
          .get(m)
          ?.find((x) => x.rule.id === h.responseRule.id);
        if (responseCheck) responseCheck.applicable = true;
        const d = native[0],
          opt =
            d.arguments.length === 1 ? lang.value(d.arguments[0]) : undefined;
        if (
          !d.arguments.length ||
          (opt instanceof Fields &&
            (opt.read(h.passthrough) === undefined ||
              opt.read(h.passthrough) === false))
        ) {
          if (!answered)
            responseCheck?.witnesses.push({
              subject,
              site: place(d),
              message: "Native response is never sent",
              related: [at],
            });
          else if (responseCheck && !responseCheck.unknown) {
            responseCheck.unknown = true;
            c.candidate(responseCheck.candidate).gap(
              "The response may be sent before the handler",
              responseCheck.site,
              [responseCheck.rule.id],
            );
          }
        }
      }
    }
  }
  finishRouteChecks();
}
