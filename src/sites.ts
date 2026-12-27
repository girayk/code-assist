import ts from "typescript";
import { Language, place, relative, Fields, Failure } from "./language";
import { links } from "./links";
import { describe, surroundings, describeOptions } from "./shape";
import { checkCompiled } from "./application";
import { evaluateCandidates } from "./coverage";
import { checkItems } from "./items";
import { checkFields, checkArgument, receiverModified } from "./fields";
import {
  compatibilityGuarded,
  redirectedImport,
  typeOnlyImport,
} from "./guards";
import { checkPayload, construction } from "./participants";
import {
  LifecycleCalls,
  State,
  functionScope,
  instanceDeclaration,
  lifecycleStates,
} from "./lifecycle";
import { Pack, Selector, matchMemberPattern } from "./pack";
import { Context, Facts } from "./model";
import { type Site, type Sites, sitesOf } from "./sites/collect";
import { type Selection, selectorMatchesContext } from "./sites/selection";
import {
  isUnhandledCallStatement,
  continuesStoredChain,
  readsPromise,
  setsField,
  isLastArgCallback,
} from "./sites/require-await";
import { evaluateRequireChain } from "./sites/require-chain";
export { prologue, collectSites } from "./sites/collect";

function owner(node: ts.Node) {
  for (let n: ts.Node | undefined = node; n; n = n.parent) {
    if (
      (ts.isClassDeclaration(n) ||
        ts.isMethodDeclaration(n) ||
        ts.isFunctionDeclaration(n) ||
        ts.isVariableDeclaration(n) ||
        ts.isPropertyDeclaration(n)) &&
      n.name &&
      ts.isIdentifier(n.name)
    )
      return n.name.text;
  }
  return "";
}
export function planParticipantSites(
  c: Context,
  s: NonNullable<Pack["participants"]>,
  sites: Sites,
) {
  const calls = s.methods.flatMap(
    (m) =>
      sitesOf(sites, "call", s.entry.from + "#" + s.entry.name + "." + m),
  );
  const inputs = calls.map(({ node }, index) => {
    if (!ts.isCallExpression(node))
      throw Error("Invalid participant boot site");
    return {
      boot: node,
      key: JSON.stringify([
        "participant boot",
        relative(node),
        node.getStart(),
        index,
      ]),
    };
  });
  c.plan.declare(s.contracts.map((x) => x.rule));
  c.plan.domain(
    "participant boots",
    inputs.map((x) => x.key),
  );
  return inputs;
}
export function planSelectorSites(
  c: Context,
  selectors: Selector[],
  sites: Sites,
  consumerDeps?: ReadonlySet<string>,
  resolveDepVersion?: (dep: string) => string | undefined,
) {
  const groups: Selection[] = [];
  const inputs: string[] = [];
  for (const [index, selector] of selectors.entries()) {
    const rules = [
      ...(selector.checks ?? []).map((check) => check.rule),
      ...(selector.argumentContract ? [selector.argumentContract.rule] : []),
      ...(selector.project?.unitRule ? [selector.project.unitRule] : []),
      ...(selector.payloadOptions ? [selector.payloadOptions.rule] : []),
      ...(selector.items ? [selector.items.rule] : []),
      ...(selector.prohibit ? [selector.prohibit] : []),
      ...(selector.requireAwait ? [selector.requireAwait] : []),
      ...(selector.requireChain ? [selector.requireChain.rule] : []),
      ...(selector.lifecycle?.forbidDuplicate
        ? [selector.lifecycle.forbidDuplicate]
        : []),
      ...(selector.lifecycle?.forbidAfter
        ? [selector.lifecycle.forbidAfter.rule]
        : []),
    ];
    c.plan.declare(rules);
    if (selector.compiled) c.plan.declare([selector.compiled.rule]);
    const seenNodes = new Set<ts.Node>();
    const froms = !selector.from
      ? [undefined]
      : Array.isArray(selector.from)
        ? selector.from
        : [selector.from];
    for (const [fromIndex, from] of froms.entries()) {
      const names = [...selector.names, ...(selector.fixtures?.names ?? [])];
      for (const [nameIndex, name] of names.entries()) {
        const origin = from ? from + "#" + name : name;
        const field =
          nameIndex < selector.names.length
            ? undefined
            : selector.fixtures!.field + ".";
        const group: Selection = { selector, origin, matches: [] };
        groups.push(group);
        const candidates = field
          ? sitesOf(sites, "instance-callback", origin)
              .filter(
                (site) =>
                  site.callbackParam === 0 &&
                  !site.callbackMethod &&
                  !site.steps?.length &&
                  site.member?.startsWith(field),
              )
              .map((site) => ({
                ...site,
                member: site.member!.slice(field.length),
              }))
          : selector.callback
          ? sitesOf(sites, "instance-callback", origin).filter(
              (site) => {
                const cb = selector.callback!;
                if (site.callbackParam !== cb.param) return false;
                if (
                  cb.methods &&
                  (!site.callbackMethod ||
                    !cb.methods.includes(site.callbackMethod))
                )
                  return false;
                if (
                  cb.minParams !== undefined &&
                  (site.callbackArity === undefined ||
                    site.callbackArity < cb.minParams)
                )
                  return false;
                if (
                  cb.maxParams !== undefined &&
                  (site.callbackArity === undefined ||
                    site.callbackArity > cb.maxParams)
                )
                  return false;
                if (site.steps?.length) {
                  if (
                    !selector.fluent ||
                    !site.steps.every((step) =>
                      selector.fluent!.some((p) => matchMemberPattern(p, step)),
                    )
                  )
                    return false;
                }
                return true;
              },
            )
          : [
              ...sitesOf(sites, selector.kind, origin),
              ...(selector.kind === "instance" && selector.fluent
                ? sitesOf(sites, "instance-chain", origin).filter(
                    (site) =>
                      site.steps?.every((step) =>
                        selector.fluent!.some((p) =>
                          matchMemberPattern(p, step),
                        ),
                      ),
                  )
                : []),
            ];
        for (const site of candidates) {
          if (
            selector.fluentIncludes &&
            !site.steps?.some((step) => selector.fluentIncludes!.includes(step))
          )
            continue;
          if (seenNodes.has(site.node)) continue;
          seenNodes.add(site.node);
          if (
            selector.targets &&
            (!site.target || !selector.targets.includes(site.target))
          )
            continue;
          if (
            selector.members &&
            (!site.member ||
              !selector.members.some((p) =>
                matchMemberPattern(p, site.member!),
              ))
          )
            continue;
          if (
            !selectorMatchesContext(
              selector,
              relative(site.node),
              consumerDeps,
              resolveDepVersion,
            )
          )
            continue;
          const key = JSON.stringify([
            "selector",
            index,
            fromIndex,
            nameIndex,
            relative(site.node),
            site.node.getStart(),
            group.matches.length,
          ]);
          group.matches.push({ site, key });
          inputs.push(key);
          const contract = selector.argumentContract;
          const skippedRules = new Set([
            ...(contract?.member &&
            (!site.member || !matchMemberPattern(contract.member, site.member))
              ? [contract.rule]
              : []),
            ...(selector.checks ?? [])
              .filter(
                (chk) =>
                  chk.member &&
                  (!site.member || !matchMemberPattern(chk.member, site.member)),
              )
              .map((chk) => chk.rule),
            ...(selector.requireChain &&
            (!site.member ||
              !selector.requireChain.after.some((p) =>
                matchMemberPattern(p, site.member!),
              ))
              ? [selector.requireChain.rule]
              : []),
            ...(selector.lifecycle?.forbidDuplicate &&
            (!site.member ||
              !selector.lifecycle.terminal.some((p) =>
                matchMemberPattern(p, site.member!),
              ))
              ? [selector.lifecycle.forbidDuplicate]
              : []),
            ...(selector.lifecycle?.forbidAfter &&
            (!site.member ||
              !selector.lifecycle.forbidAfter.members.some((p) =>
                matchMemberPattern(p, site.member!),
              ))
              ? [selector.lifecycle.forbidAfter.rule]
              : []),
          ]);
          c.plan.expect(
            key,
            skippedRules.size
              ? rules.filter((rule) => !skippedRules.has(rule))
              : rules,
          );
        }
      }
    }
  }
  c.plan.domain("selector sites", inputs);
  return groups;
}

export function observeSites(
  c: Context,
  lang: Language,
  selections: Selection[],
  releases: Record<string, string>,
  metadata: ReadonlySet<string>,
) {
  const evidence = links(c, lang);
  for (const { selector, origin, matches: selected } of selections) {
    const name = origin.slice(origin.lastIndexOf("#") + 1);
    const matches = new Map<ts.NewExpression, Map<string, ts.Node>>();
    const lifecycles = new Map<ts.Declaration, LifecycleCalls>();
    const flows = new Map<ts.Node, Map<ts.Node, Map<ts.Node, State>>>();
    const lifecycleDeclaration = (site: Site) =>
      site.facts.via !== "annotation" &&
      ts.isCallExpression(site.node) &&
      ts.isPropertyAccessExpression(site.node.expression)
        ? instanceDeclaration(lang, site.node.expression.expression)
        : undefined;
    for (const { site } of selector.lifecycle ? selected : []) {
      const { terminal, reset } = selector.lifecycle!;
      const decl = lifecycleDeclaration(site);
      if (!decl) continue;
      const call = site.node as ts.CallExpression;
      const calls: LifecycleCalls = lifecycles.get(decl) ?? {
        terminals: new Set(),
        resets: new Set(),
        tracked: new Set(),
      };
      lifecycles.set(decl, calls);
      calls.tracked.add(call);
      if (terminal.some((p) => matchMemberPattern(p, site.member!)))
        calls.terminals.add(call);
      if (reset?.some((p) => matchMemberPattern(p, site.member!)))
        calls.resets.add(call);
    }
    for (const { site, key } of selected) {
      lang.tick();
      let unitPlanned = false;
      const facts: Facts = { ...site.facts, owner: owner(site.node), origin };
      if (site.target) facts.target = site.target;
      if (site.member) facts.member = site.member;
      const callee =
        ts.isCallExpression(site.node) || ts.isNewExpression(site.node)
          ? site.node.expression
          : undefined;
      // All classes share the injected object, so a write in any of them counts.
      if (
        facts.via === "injection" &&
        callee &&
        ts.isPropertyAccessExpression(callee) &&
        (site.member?.split(".").some((m) => lang.memberWrites.has(m)) ||
          lang.memberNames.has(callee.name.text) ||
          compatibilityGuarded(lang, site.node, callee, callee.expression))
      ) {
        facts.via = "annotation";
        facts.doubt = "The project tests or changes the injected object";
      }
      const injected = facts.via === "injection";
      // Its doubts are settled, so it counts like the result of a factory.
      const via =
        injected && selector.allowDeferred !== false ? "result" : facts.via;
      const related = surroundings(
        lang,
        site.node,
        selector,
        site.member,
        facts,
      );
      const corr = selector.correlation;
      if (corr && ts.isCallExpression(site.node)) {
        const init = construction(lang, site.node, origin);
        const arg = site.node.arguments[corr.argument],
          value = arg && lang.value(arg);
        if (init && typeof value === "string") {
          if (!matches.has(init)) matches.set(init, new Map());
          const prior = matches.get(init)!;
          if (site.member === corr.before) prior.set(value, site.node);
          if (site.member === corr.after) {
            const hit = prior.get(value);
            c.observe(
              place(site.node),
              "correlation",
              selector.feature,
              hit ? "earlier" : "unproven",
              corr.before,
              hit ? [place(hit), place(init)] : [place(init)],
            );
          }
        }
      }
      if (selector.link)
        evidence.add(selector.feature, selector.link, site.node);
      const projection = selector.project;
      const call = ts.isDecorator(site.node) ? site.node.expression : site.node;
      if (
        projection &&
        (ts.isCallExpression(call) || ts.isNewExpression(call))
      ) {
        const args = call.arguments ?? [];
        const positions = projection.positions;
        const index =
          positions && site.member && Object.hasOwn(positions, site.member)
            ? positions[site.member]
            : projection.argument;
        const arg = args[index];
        let value = args.slice(0, index + 1).some(ts.isSpreadElement)
          ? new Failure("spread")
          : arg
            ? lang.value(arg)
            : undefined;
        if (projection.field && value !== undefined)
          value =
            value instanceof Fields
              ? value.read(projection.field)
              : new Failure("unknown object");
        if (projection.result) {
          const projected = lang.project(value);
          facts.callbackResult = describe(projected);
          if (
            projected &&
            typeof projected === "object" &&
            "kind" in projected &&
            ts.isClassDeclaration(projected)
          )
            related.push(place(projected));
        }
        describeOptions(lang, projection, args, value, facts, related);
        facts.argument = index;
        if (projection.fields && value instanceof Fields) {
          facts.fields = projection.fields.filter((k) => value.has(k));
          facts.enabled = projection.fields.filter(
            (k) => value.read(k) === true,
          );
          facts.disabled = projection.fields.filter(
            (k) => value.read(k) === false,
          );
          facts.complete = !value.opaque;
        }
        facts.shape =
          value instanceof Failure
            ? "unknown"
            : value === undefined
              ? "absent"
              : value === null
                ? "null"
                : value instanceof Fields
                  ? "object"
                  : typeof value === "boolean"
                    ? String(value)
                    : typeof value;
        if (projection.units && typeof value === "string") {
          const match = /^\d+(?:\.\d+)?([a-z]+)$/.exec(value);
          facts.unit =
            match && projection.units.includes(match[1])
              ? match[1]
              : "unrecognized";
          if (projection.unitRule && ts.isCallExpression(call)) {
            unitPlanned = true;
            const unitContext = c.candidate(key);
            evaluateCandidates([
              () => {
                const init = construction(lang, call, origin);
                const subject = JSON.stringify([
                  place(call).file,
                  origin,
                  site.member,
                ]);
                if (!init && !injected) {
                  unitContext.gap("Unresolved unit construction", place(call), [
                    projection.unitRule!.id,
                  ]);
                  unitContext.check(
                    projection.unitRule!,
                    subject,
                    place(call),
                    false,
                    "Unresolved unit construction",
                  );
                  return;
                }
                unitContext.check(
                  projection.unitRule!,
                  subject,
                  place(call),
                  facts.unit === "unrecognized",
                  "Unsupported unit in " + site.member,
                  init && [place(init)],
                );
              },
            ]);
          }
        }
        if (projection.unitRule && !unitPlanned) {
          unitPlanned = true;
          const unitContext = c.candidate(key);
          evaluateCandidates([
            () => {
              if (value instanceof Failure) {
                unitContext.gap("Unresolved unit value", place(call), [
                  projection.unitRule!.id,
                ]);
                unitContext.check(
                  projection.unitRule!,
                  JSON.stringify([place(call).file, origin, site.member]),
                  place(call),
                  false,
                  "Unresolved unit value",
                );
              } else
                unitContext.inapplicable(projection.unitRule!, place(call));
            },
          ]);
        }
      }
      if (selector.compiled && ts.isCallExpression(site.node)) {
        const pin = selector.compiled.retainFactoryScope;
        checkCompiled(
          c,
          lang,
          site.node,
          selector.compiled,
          !!pin && releases[pin.dependency] === pin.version,
        );
      }
      if (selector.payloadOptions)
        checkPayload(
          c.candidate(key),
          lang,
          site.node,
          selector.payloadOptions,
          origin,
          site.member,
          injected,
        );
      if (selector.items)
        checkItems(
          c.candidate(key),
          lang,
          site.node,
          selector.items,
          origin,
          metadata,
          site.member,
        );
      if (
        selector.argumentContract &&
        (!selector.argumentContract.member ||
          (site.member !== undefined &&
            matchMemberPattern(selector.argumentContract.member, site.member)))
      )
        checkArgument(
          c.candidate(key),
          lang,
          site.node,
          selector.argumentContract,
          origin,
          String(facts.owner),
          site.target,
          selector.kind === "instance",
          typeof via === "string" ? via : undefined,
          Boolean(site.steps?.length),
          selector.allowDeferred !== false,
        );
      // Only a type describes the object, or the call may not happen.
      const untracked =
        selector.kind === "instance" &&
        ((facts.via === "annotation" && !facts.doubt) ||
          (ts.isCallExpression(site.node) && ts.isOptionalChain(site.node)));
      const uncertain = (api: string) => {
        if (facts.doubt) return String(facts.doubt);
        if (
          compatibilityGuarded(
            lang,
            site.node,
            callee,
            undefined,
            selector.kind === "instance"
              ? site.member!.split(".").length - 1
              : 0,
          ) ||
          (selector.kind === "instance" &&
            (lang.prototypeWrites.has(site.member!.split(".").at(-1)!) ||
              (!!callee && !injected && receiverModified(lang, callee))))
        )
          return api + " is guarded or defined by the project";
        if (
          selector.kind === "call" &&
          lang.importWrites.has(origin.slice(origin.search(/[^#.]*$/)))
        )
          return api + " is defined by the project";
        if (selector.kind === "import" && redirectedImport(lang, site.node))
          return api + " can lead to a file of the project";
      };
      if (selector.prohibit) {
        const p = place(site.node);
        const targetOrigin =
          selector.kind === "instance" && site.member
            ? origin + "." + site.member
            : origin;
        const scoped = c
          .candidate(key)
          .partition(
            p.file,
            JSON.stringify([String(facts.owner), targetOrigin]),
          );
        const erased =
          selector.kind === "import" && typeOnlyImport(lang, site.node);
        if (
          erased ||
          untracked ||
          // helmet.expectCt?.() does nothing when the member is missing.
          (ts.isCallExpression(site.node) && ts.isOptionalChain(site.node))
        )
          scoped.inapplicable(selector.prohibit, p);
        else {
          const unproven =
            erased === undefined
              ? targetOrigin + " is imported only for types"
              : uncertain(targetOrigin);
          if (unproven) scoped.gap(unproven, p, [selector.prohibit.id]);
          scoped.check(
            selector.prohibit,
            JSON.stringify([p.file, String(facts.owner), targetOrigin]),
            p,
            !unproven,
            selector.prohibit.requirement ??
              targetOrigin + " is not supported in this release",
          );
        }
      }
      if (selector.requireAwait) {
        const p = place(site.node);
        const targetOrigin =
          selector.kind === "instance" && site.member
            ? origin + "." + site.member
            : origin;
        const scoped = c
          .candidate(key)
          .partition(p.file, JSON.stringify([String(facts.owner), targetOrigin]));
        if (untracked) scoped.inapplicable(selector.requireAwait, p);
        else {
          let unhandled =
            isUnhandledCallStatement(site.node) ||
            (!!selector.plainPromise && readsPromise(site.node));
          if (
            unhandled &&
            selector.mutable &&
            ts.isCallExpression(site.node) &&
            continuesStoredChain(lang, site.node, (step) =>
              selector.fluent!.some((p) => matchMemberPattern(p, step)),
            )
          )
            unhandled = false;
          if (
            unhandled &&
            selector.requireAwaitUnlessCallback &&
            ts.isCallExpression(site.node)
          ) {
            const cb = isLastArgCallback(lang, site.node);
            if (cb === true) unhandled = false;
            else if (cb === undefined) {
              unhandled = false;
              scoped.gap("Unresolved callback argument of " + targetOrigin, p, [
                selector.requireAwait.id,
              ]);
            }
          }
          if (
            unhandled &&
            selector.requireAwaitUnlessFields &&
            ts.isCallExpression(site.node)
          ) {
            const set = setsField(
              lang,
              site.node.arguments[0],
              selector.requireAwaitUnlessFields,
            );
            if (set !== false) unhandled = false;
            if (set === undefined)
              scoped.gap("Unresolved options of " + targetOrigin, p, [
                selector.requireAwait.id,
              ]);
          }
          const unproven = unhandled && uncertain(targetOrigin);
          if (unproven) scoped.gap(unproven, p, [selector.requireAwait.id]);
          scoped.check(
            selector.requireAwait,
            JSON.stringify([p.file, String(facts.owner), targetOrigin]),
            p,
            unhandled && !unproven,
            selector.requireAwait.requirement ??
              targetOrigin +
                " returns a Promise that must be awaited or handled",
          );
        }
      }
      if (
        selector.requireChain &&
        site.member &&
        selector.requireChain.after.some((p) =>
          matchMemberPattern(p, site.member!),
        ) &&
        ts.isCallExpression(site.node)
      ) {
        const p = place(site.node);
        const targetOrigin = origin + "." + site.member;
        const scoped = c
          .candidate(key)
          .partition(p.file, JSON.stringify([String(facts.owner), targetOrigin]));
        if (untracked) scoped.inapplicable(selector.requireChain.rule, p);
        else {
          const res = evaluateRequireChain(
            lang,
            site.node,
            selector.requireChain.mustCall,
            Boolean(selector.requireChain.awaitedResult),
          );
          const unproven =
            res === undefined
              ? "Unresolved chain completion for " + targetOrigin
              : !res && uncertain(targetOrigin);
          if (unproven) scoped.gap(unproven, p, [selector.requireChain.rule.id]);
          scoped.check(
            selector.requireChain.rule,
            JSON.stringify([p.file, String(facts.owner), targetOrigin]),
            p,
            !unproven && !res,
            selector.requireChain.rule.requirement ??
              targetOrigin +
                " must call " +
                selector.requireChain.mustCall.join(" or "),
          );
        }
      }
      if (selector.lifecycle && site.member) {
        const lc = selector.lifecycle;
        const p = place(site.node);
        const targetOrigin = origin + "." + site.member;
        const scoped = c
          .candidate(key)
          .partition(p.file, JSON.stringify([String(facts.owner), targetOrigin]));
        const decl = ts.isOptionalChain(site.node)
          ? undefined
          : lifecycleDeclaration(site);
        const calls = decl && lifecycles.get(decl);
        let state: State = new Set();
        if (decl && calls?.terminals.size) {
          const scope = functionScope(site.node);
          let byScope = flows.get(decl);
          if (!byScope) flows.set(decl, (byScope = new Map()));
          let flow = byScope.get(scope);
          if (!flow) {
            flow = lifecycleStates(lang, decl, scope, calls, Boolean(lc.reset));
            byScope.set(scope, flow);
          }
          state = flow.get(site.node) ?? state;
        }
        const enders = [...state]
          .filter((call) => call !== undefined)
          .sort((a, b) => a.pos - b.pos);
        for (const { rule, members, message } of [
          {
            rule: lc.forbidDuplicate,
            members: lc.terminal,
            message: " cannot be called more than once on the same instance",
          },
          {
            rule: lc.forbidAfter?.rule,
            members: lc.forbidAfter?.members,
            message: " cannot be called after a terminal lifecycle call",
          },
        ]) {
          if (
            !rule ||
            !members?.some((m) => matchMemberPattern(m, site.member!))
          )
            continue;
          if (!decl) {
            scoped.inapplicable(rule, p);
            continue;
          }
          if (enders.length && state.has(undefined))
            scoped.gap(
              targetOrigin + " may run after the instance was ended",
              p,
              [rule.id],
            );
          scoped.check(
            rule,
            JSON.stringify([p.file, String(facts.owner), targetOrigin]),
            p,
            enders.length > 0 && !state.has(undefined),
            rule.requirement ?? targetOrigin + message,
            enders.length ? enders.map(place) : undefined,
          );
        }
      }
      if (selector.checks)
        checkFields(
          c.candidate(key),
          lang,
          site.node,
          selector.checks,
          origin,
          String(facts.owner),
          selector.kind === "instance",
          typeof via === "string" ? via : undefined,
          Boolean(site.steps?.length),
          site.member,
          selector.allowDeferred !== false,
          Boolean(selector.sequential),
        );
      c.observe(
        place(site.node),
        "feature",
        selector.feature,
        selector.kind,
        site.member ?? name,
        related.length ? related : undefined,
        facts,
      );
      c.plan.scanned("selector sites", key);
    }
  }
  evidence.emit();
}
