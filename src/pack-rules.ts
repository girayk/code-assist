import type { Pack } from "./pack-schema";

export function scopeRules(s: NonNullable<Pack["scope"]>) {
  return [
    s.lookup.missing,
    s.lookup.self,
    ...s.prohibited.map((x) => x.rule),
    ...(s.applicationCalls ?? []).map((x) => x.rule),
    ...(s.access?.forbidden.map((x) => x.rule) ?? []),
    ...(s.http
      ? [
          s.http.secretRule,
          s.http.lateRule,
          s.http.repeatRule,
          s.http.conflictRule,
          s.http.shadowRule,
          s.http.responseRule,
          s.http.streamRule,
        ]
      : []),
    ...(s.handlerChecks
      ? [
          s.handlerChecks.required,
          s.handlerChecks.hostRule,
          s.handlerChecks.builder.rule,
        ]
      : []),
    ...(s.inline ? [s.inline.rule] : []),
    ...(s.sharedBindings ?? []).flatMap((x) => [
      x.valueRule,
      x.factoryRule,
      x.lifetimeRule,
    ]),
    ...(s.bindingRule ? [s.bindingRule] : []),
    ...(s.exportRule ? [s.exportRule] : []),
    ...(s.factoryCycles?.sizes.map((x) => x.rule) ?? []),
    ...(s.entries ?? []).map((x) => x.rule),
    ...(s.factoryInputs ? [s.factoryInputs.invalid] : []),
  ];
}
export function rules(p: Pack) {
  return [
    ...(p.scope ? scopeRules(p.scope) : []),
    ...(p.selectors ?? []).flatMap((s) =>
      s.compiled ? [s.compiled.rule] : [],
    ),
    ...(p.manifest?.declarations ?? []).flatMap((x) =>
      x.compatibility ? [x.compatibility.rule] : [],
    ),
    ...(p.manifest?.document?.jsonRule ? [p.manifest.document.jsonRule] : []),
    ...(p.manifest?.commands ?? []).flatMap((x) =>
      x.rejectRule ? [x.rejectRule] : [],
    ),
    ...(p.manifest?.packages ?? []).flatMap((x) =>
      x.minimum ? [x.minimum.rule] : [],
    ),
    ...(p.manifest?.commands ?? []).flatMap((x) =>
      x.conflict ? [x.conflict.rule] : [],
    ),
    ...(p.participants?.contracts.map((x) => x.rule) ?? []),
    ...(p.selectors ?? []).flatMap((s) =>
      s.payloadOptions ? [s.payloadOptions.rule] : [],
    ),
    ...(p.selectors ?? []).flatMap((s) =>
      s.project?.unitRule ? [s.project.unitRule] : [],
    ),
    ...(p.selectors ?? []).flatMap((s) => (s.items ? [s.items.rule] : [])),
    ...(p.selectors ?? []).flatMap((s) =>
      s.argumentContract ? [s.argumentContract.rule] : [],
    ),
    ...(p.selectors ?? []).flatMap((s) => (s.checks ?? []).map((x) => x.rule)),
    ...(p.selectors ?? []).flatMap((s) => (s.prohibit ? [s.prohibit] : [])),
    ...(p.selectors ?? []).flatMap((s) =>
      s.requireAwait ? [s.requireAwait] : [],
    ),
    ...(p.selectors ?? []).flatMap((s) =>
      s.requireChain ? [s.requireChain.rule] : [],
    ),
    ...(p.selectors ?? []).flatMap((s) => [
      ...(s.lifecycle?.forbidDuplicate ? [s.lifecycle.forbidDuplicate] : []),
      ...(s.lifecycle?.forbidAfter ? [s.lifecycle.forbidAfter.rule] : []),
    ]),
    ...(p.files?.trees ?? []).flatMap(({ constraints: x }) =>
      x ? [x.terminal, x.unique, x.consistent] : [],
    ),
    ...(p.files?.trees ?? []).flatMap((t) => [
      ...(t.branches ? [t.branches.groupRule, t.branches.slotRule] : []),
      ...(t.traversal ? [t.traversal.rule] : []),
    ]),
    ...(p.files?.entryContracts ?? []).map((x) => x.rule),
    ...(p.files?.settingContracts ?? []).map((x) => x.rule),
    ...(p.files?.collections ?? []).map((x) => x.rule),
    ...[
      p.files?.views?.document,
      p.files?.views?.markup,
      p.files?.views?.placement,
      p.files?.views?.excludeCall,
      p.files?.views?.conflict,
    ].flatMap((v) => (v ? [v.rule] : [])),
    ...(p.files?.flows ?? []).map((x) => x.rule),
    ...(p.files?.boundaries ?? []).map((x) => x.rule),
    ...(p.files?.graph?.contracts ?? []).map((x) => x.rule),
    ...(p.files?.checks ?? []).map((x) => x.rule),
    ...(p.ownership ? [p.ownership.rule] : []),
    ...(p.features ?? []).map((f) => f.rule),
    ...(p.dtsContracts ? [p.dtsContracts.rule] : []),
    ...(p.composition ? p.composition.checks.map((c) => c.rule) : []),
    ...(p.ignoredChecks ? p.ignoredChecks.map((x) => x.rule) : []),
    ...(p.declarations ? p.declarations.map((x) => x.rule) : []),
  ];
}
