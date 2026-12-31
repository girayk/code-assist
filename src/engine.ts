import { CheckPlan } from "./coverage";
import { inExpectedError, replacedInTest } from "./guards";
import { generatedClasses } from "./generated";
import { isBuiltin } from "node:module";
import path from "node:path";
import { compare as compareSemver, valid } from "semver";
import { Files, Language, relative } from "./language";
import { resolveRuleAction, type RulePolicy } from "./rule-policy";
import { Pack, packLocation, rules, scopeRules } from "./pack";
import {
  append,
  Cause,
  Context,
  Report,
  Finding,
  Gap,
  hash,
  sourceFile,
} from "./model";
import { implementations, methods } from "./indexer";
import { fileMatch } from "./reconcile";
export { compare, findingKey, openPasses, reconcile } from "./reconcile";
import { injection } from "./injection";
import {
  collectSites,
  observeSites,
  planSelectorSites,
  planParticipantSites,
} from "./sites";
import { participants } from "./participants";
import { scopes } from "./scope";
import { checkFeatures } from "./features";
import { manifest, Project } from "./manifest";
import { restore, store } from "./kept";
import { owners, options } from "./owners";
import { diffRawSqlFindings, RawSqlFinding } from "./raw-sql";
import { checkPackDtsContracts, diffDtsFindings, DtsFinding } from "./dts";
import {
  checkPackComposition,
  CompositionFinding,
  CompositionGap,
  diffCompositionFindings,
} from "./composition";
import { checkDeclarations, checkIgnoredFiles } from "./extra-checks";
import {
  byOwner,
  consumers,
  leaveOut,
  owner,
  readable,
  StopError,
  unchecked,
  withoutInner,
} from "./packages";
export { diffRawSqlFindings, diffDtsFindings, diffCompositionFindings };
export { rawSqlBlindSpot } from "./raw-sql";
export { compiledText } from "./compiled";
import { deepest } from "./compiled";
import {
  declarations,
  lockFiles,
  LockCache,
  version,
  selectPack,
  sameMajor,
  installed,
} from "./engine/releases";
import { syntaxDependencies, syntaxGaps } from "./engine/syntax";
import {
  defaultBudget,
  recorded,
  installedFile,
  canLoad,
  type Prior,
  unaffected,
} from "./engine/inputs";
export { inspectReleases } from "./engine/releases";
export type { ConsumerReleaseInfo } from "./engine/releases";
export type { Prior } from "./engine/inputs";
export { buildProjectMap, updateProjectMapIncremental } from "./engine/map";
export {
  scanPolicy,
  checkRawSql,
  checkDtsContracts,
  checkComposition,
} from "./engine/policy";

export type { RawSqlFinding, DtsFinding, CompositionFinding, CompositionGap };

export type Settings = {
  rulePolicy?: RulePolicy;
  listRules?: boolean;
  revisionFor?: (consumer: string, dependency: string) =>
    { pack: Pack; key: string } | undefined;
  required?: string[];
  budget?: number;
  // Report a package that cannot be analyzed instead of throwing.
  partial?: boolean;
  dtsRoot?: string;
  dtsFiles?: Record<string, string>;
};
export { verify } from "./coverage";
// Preserve byte ordering without re-serializing both rows for every comparison.
function order<T>(rows: T[]) {
  const keyed = rows.map((row) => ({ row, key: JSON.stringify(row) }));
  keyed.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (let i = 0; i < rows.length; i++) rows[i] = keyed[i].row;
}

// The module names that each rule of a pack reads from.
const moduleNames = new WeakMap<Pack, Map<string, Set<string>>>();
function ruleModules(p: Pack) {
  const known = moduleNames.get(p);
  if (known) return known;
  const result = new Map<string, Set<string>>();
  for (const part of (Object.values(p) as unknown[]).flat()) {
    const ids: string[] = [];
    const names: string[] = [];
    const visit = (x: unknown) => {
      if (!x || typeof x !== "object") return;
      const { id, fix, from } = x as Record<string, unknown>;
      if (typeof id === "string" && typeof fix === "string") ids.push(id);
      append(names, [from ?? []].flat().filter((n) => typeof n === "string"));
      Object.values(x).forEach(visit);
    };
    visit(part);
    for (const id of ids)
      result.set(id, new Set([...(result.get(id) ?? []), ...names]));
  }
  moduleNames.set(p, result);
  return result;
}

// The view for the other checks: without what the analysis could not read.
export function checkedFiles(files: Files, report: Report): Files {
  const stopped = report.unknown.filter((x) => x.stopped);
  if (!stopped.length) return files;
  const out: Files = Object.assign(Object.create(null), files);
  for (const gap of stopped)
    if (gap.stopped === "rules") continue;
    else if (gap.file) delete out[gap.file];
    else leaveOut(out, gap.consumer, gap.reason);
  return out;
}
function grouped<T>(rows: readonly T[] = [], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}
const scopeOwner = ({ scope }: { scope: string }) =>
  scope.slice(0, scope.lastIndexOf("#"));
export function analyze(
  files: Files,
  packs: Pack[],
  settings: Settings = {},
  prior?: Prior,
): Report {
  const report: Report = {
    bindings: [],
    findings: [],
    unknown: [],
    coverage: [],
    scans: [],
    evaluations: [],
    map: [],
    unsupported: [],
    inputs: [],
    methods: [],
    kept: [],
  };
  const names = Object.keys(files).sort();
  const manifests = withoutInner(
    files,
    consumers(files, names),
    packs.flatMap((p) =>
      (p.files?.trees ?? []).map((t) => ({
        dependency: p.dependency,
        selected: settings.revisionFor
          ? (consumer: string) => settings.revisionFor!(consumer,p.dependency)?.pack === p
          : undefined,
        roots: t.roots,
        rootOnly: t.rootOnly,
      })),
    ),
  );
  const roots = [...manifests.keys()].sort((a, b) => b.length - a.length);
  const own = byOwner(roots, names);
  const kept = unaffected(files, roots, manifests, packs, prior);
  // The earlier report has no rows for what it did not analyze.
  const stopped = new Set(
    prior?.report.unknown.filter((x) => x.stopped).map((x) => x.consumer),
  );
  const complete = prior?.report.inputs?.filter((x) => !stopped.has(x.consumer));
  // Packages whose files had the same owner in the earlier report.
  const analyzed = new Set(
    prior?.report.methods &&
    prior.changed.every((f) => path.posix.basename(f) !== "package.json")
      ? complete?.map((x) => x.consumer)
      : [],
  );
  // A large lock file is slow to read. Its answers stay the same as long as
  // only source files change.
  const answered = new Map(
    prior?.changed.every((f) => sourceFile(f) && !installedFile(f))
      ? complete?.map((x) => [x.consumer, x])
      : [],
  );
  if (!roots.length)
    report.unknown.push({ consumer: "", reason: "Missing package manifest" });
  const lockCache = new LockCache();
  for (const required of settings.required ?? [])
    if (!packs.some((p) => p.name === required))
      throw Error("Missing required pack " + required);
  const allFiles = files;
  function inspect(
    consumer: string,
    allFiles: Files,
    { view: files, used }: ReturnType<typeof recorded>,
  ) {
    // Meter deterministic analysis steps per consumer so one large package in a
    // monorepo cannot starve unrelated sibling packages.
    const paths = own
      .get(consumer)!
      .filter((f) => Object.hasOwn(allFiles, f));
    let remaining = settings.budget ?? defaultBudget(files, paths);
    const tick = () => {
      if (--remaining < 0) throw new StopError("Analysis budget exceeded");
    };
    tick();
    const pkg = manifests.get(consumer)!;
    if (!readable(pkg)) throw new StopError("package.json is not valid JSON");
    const deps = declarations(pkg);
    const old = answered.get(consumer);
    const previous =
      old && prior!.report.kept?.find((x) => x.consumer === consumer);
    const releases: Record<string, string | null> = {};
    const locked = (dep: string, required: string[] = []) => {
      const question = JSON.stringify([dep, deps[dep], ...required]);
      if (old?.releases && Object.hasOwn(old.releases, question)) {
        for (const f of old.files)
          if (lockFiles.includes(path.posix.basename(f))) used.add(f);
        releases[question] = old.releases[question];
      } else if (!Object.hasOwn(releases, question))
        releases[question] =
          version(
            files,
            consumer,
            dep,
            lockCache,
            manifests,
            deps[dep],
            required,
          ) ?? null;
      return releases[question] ?? undefined;
    };
    const active = new Map<Pack, Record<string, string>>();
    for (const dep of Object.keys(deps).sort()) {
      const selected = settings.revisionFor?.(consumer, dep);
      const candidates = settings.revisionFor
        ? selected && selected.pack.dependency === dep ? [selected.pack] : []
        : packs.filter((p) => p.dependency === dep);
      if (!candidates.length) {
        report.unsupported.push(
          path.posix.join(consumer, "package.json") + " " + dep,
        );
        continue;
      }
      const resolved: { pack: Pack; target: Record<string, string> }[] = [];
      const missing: Gap[] = [];
      for (const p of candidates) {
        const target: Record<string, string> = {};
        const companions = Object.keys(p.requires);
        for (const d of [dep, ...companions]) {
          const found = locked(d, d === dep ? companions : []);
          if (!found) {
            missing.push({
              consumer,
              pack: p.name,
              reason:
                "No verified release binding for " +
                dep +
                " (missing lock evidence for " +
                d +
                ")",
            });
            break;
          }
          target[d] = found;
        }
        if (Object.keys(target).length === 1 + companions.length)
          resolved.push({ pack: p, target });
      }
      const chosen = selectPack(dep, resolved);
      if (chosen) active.set(chosen.pack, chosen.target);
      else append(report.unknown, missing);
    }
    // Answers about a name also depend on the documents that packs read.
    const documents = new Set(
      [...active.keys()].flatMap((p) =>
        (p.generated ?? []).flatMap((x) => x.output?.document ?? []),
      ),
    );
    const brokenLock = lockCache.broken.get(consumer);
    if (brokenLock)
      report.unknown.push({
        consumer,
        reason: "Package not checked: " + brokenLock + " cannot be read",
        stopped: "rules",
      });
    const lang = new Language(
      files,
      consumer,
      paths,
      tick,
      active.size > 0,
      generatedClasses(allFiles, active.keys()),
      new Map(
        [...active.keys()].flatMap((p) =>
          (p.aliases ?? []).flatMap((a) =>
            Object.entries(a.names).map(
              ([name, as]) => [a.from + "#" + name, a.to + "#" + as] as const,
            ),
          ),
        ),
      ),
      previous &&
        !prior!.changed.some((f) => documents.has(path.posix.basename(f)))
        ? { files: restore(previous), changed: prior!.changed }
        : undefined,
    );
    const diagnostics = lang.program.getSyntacticDiagnostics();
    const broken = new Set(
      diagnostics.flatMap((d) => (d.file ? [relative(d.file)] : [])),
    );
    const affected = broken.size ? syntaxDependencies(lang, broken) : undefined;
    const globalError = diagnostics.some((d) => !d.file);
    for (const d of diagnostics)
      report.unknown.push({
        consumer,
        ...(d.file ? { rules: [] } : {}),
        file: d.file?.fileName.slice(3),
        line:
          d.file && d.start !== undefined
            ? d.file.getLineAndCharacterOfPosition(d.start).line + 1
            : undefined,
        reason: "Syntax error TS" + d.code,
      });
    const ownFiles = new Set(paths);
    append(
      report.map,
      implementations(
        lang,
        consumer,
        ownFiles,
        previous && prior!.report.map,
      ),
    );
    append(
      report.methods!,
      methods(
        lang,
        consumer,
        ownFiles,
        analyzed.has(consumer)
          ? {
              rows: prior!.report.methods!.filter((x) => x.consumer === consumer),
              changed: new Set(prior!.changed),
            }
          : undefined,
      ),
    );
    const needSites = [...active.keys()].some(
      (p) => p.selectors || p.participants,
    );
    const siteKinds = needSites
      ? new Set([
          ...[...active.keys()].flatMap((p) =>
            (p.selectors ?? []).map((s) => s.kind),
          ),
          ...([...active.keys()].some((p) => p.participants)
            ? (["call"] as const)
            : []),
        ])
      : undefined;
    const packages: Record<string, boolean> = {};
    // A package that cannot load files of the project.
    const dependency = (spec: string) =>
      isBuiltin(spec) ||
      Object.keys(deps).some(
        (dep) =>
          (spec + "/").startsWith(dep + "/") &&
          (![...manifests.values()].some((m) => m.name === dep) ||
            !(packages[dep] ??= canLoad(
              allFiles,
              roots,
              manifests,
              dep,
              consumer,
            ))),
      );
    // How a framework constructs classes is a fact of the reviewed release only.
    const [framework] =
      [...active].find(
        ([p, target]) =>
          p.scope?.lookup.constructs &&
          [p, ...(p.verifiedReleases ?? [])].some(
            (x) =>
              x.version === target[p.dependency] && installed(x.requires, target),
          ),
      ) ?? [];
    if (needSites && framework) {
      const { constructs } = framework.scope!.lookup;
      lang.injected = injection(
        lang,
        framework.scope!,
        new Set(
          [constructs!, ...[...active.keys()].map((p) => p.metadataDecorators)]
            .flatMap((x) => x?.names.map((name) => x.from + "#" + name) ?? []),
        ),
        [...active.keys()].flatMap(
          (p) => p.selectors?.filter((x) => x.compiled) ?? [],
        ),
        dependency,
        diagnostics.length > 0,
      );
    }
    lang.noting = true;
    const sites = needSites ? collectSites(lang, siteKinds) : undefined;
    for (const [p, target] of active) {
      const pack = p.name;
      const evidence = { [p.dependency]: p.version, ...p.requires };
      const checks = rules(p);
      // Never combine the main version of one review with another's companions.
      const release = p.verifiedReleases?.find(
        (entry) =>
          entry.version === target[p.dependency] &&
          installed(entry.requires, target),
      );
      const proofs = new Map(Object.entries(release?.rules ?? {}));
      // A new major release can change every contract. Report a rule only when
      // a release of the installed major was reviewed. A release file says
      // which rules its major does not have.
      const near = [...(p.verifiedReleases ?? [])]
        .filter((x) => sameMajor(x.version, target[p.dependency]))
        .sort((a, b) => compareSemver(b.version, a.version))[0];
      const own = sameMajor(p.version, target[p.dependency]);
      const other = checks.filter(
        (r) =>
          !own &&
          !near &&
          !(
            r.evidenceVersion &&
            sameMajor(r.evidenceVersion, target[p.dependency])
          ),
      );
      const inactive = new Set([
        ...Object.keys((release ?? (own ? undefined : near))?.inapplicable ?? {}),
        ...other.map((r) => r.id),
        ...checks
          .filter(
            (r) =>
              r.since &&
              valid(target[p.dependency]) &&
              compareSemver(target[p.dependency], r.since) < 0,
          )
          .map((r) => r.id),
      ]);
      // Only the type checker rejects the code of these rules.
      const typedOnly = new Set(
        checks
          .filter(
            (r) =>
              r.typesOnlySince &&
              valid(target[p.dependency]) &&
              compareSemver(target[p.dependency], r.typesOnlySince) >= 0,
          )
          .map((r) => r.id),
      );
      const peersMatch = installed(p.requires, target);
      const unverifiedRules = checks
        .filter(
          (r) =>
            !proofs.has(r.id) &&
            (!peersMatch ||
              target[p.dependency] !== (r.evidenceVersion ?? p.version)),
        )
        .map((r) => r.id);
      const advisory = new Set(
        checks
          .filter((r) => r.advisory || unverifiedRules.includes(r.id))
          .map((r) => r.id),
      );
      const line = packLocation(p);
      const decisions = new Map(checks.map(({ id }) => {
        const key = line + "#" + id;
        const publisher = resolveRuleAction(p.ruleDefaults?.[id]);
        const override = settings.rulePolicy?.overrides[key];
        return [id, { key, publisher, override, effective: resolveRuleAction(publisher, override) }];
      }));
      const revisionKey = settings.revisionFor?.(consumer, p.dependency)?.key;
      const binding = {
        ...(settings.listRules ? {ruleLine: {
          line, defaults: p.ruleDefaults,
          advisory: checks.filter(r=>r.advisory).map(r=>r.id),
        }} : {}),
        target,
        evidence: release ? target : evidence,
        ruleEvidence: Object.fromEntries(
          checks.map((r) => [
            r.id,
            release && proofs.has(r.id)
              ? release.version
              : (r.evidenceVersion ?? p.version),
          ]),
        ),
        unverifiedRules,
        ...(inactive.size ? { inapplicableRules: [...inactive] } : {}),
        ...(other.length && other.length === checks.length
          ? { otherMajor: true as const }
          : {}),
        consumer,
        pack,
        version: target[p.dependency],
        revision: hash(JSON.stringify([p, target])),
        ...(revisionKey && {
          revisionKey,
          packVersion: revisionKey.slice(revisionKey.lastIndexOf("@") + 1),
        }),
        rules: checks.map((r) => r.id),
      };
      report.bindings.push(binding);
      const syntax = affected ? syntaxGaps(p, consumer, affected) : [];
      append(report.unknown, syntax);
      const invalid = syntax.map((gap) => ({
        rules: new Set(gap.rules),
        matches: fileMatch(gap),
      }));
      const unreliableInput = (
        id: string,
        file: string,
        partition?: string,
        related: Finding["related"] = [],
      ) =>
        globalError ||
        invalid.some(
          (g) => g.rules.has(id) && g.matches(file, partition, related),
        );
      // The broken file is known when it is the checked one or the only one.
      const unparsed = (file: string): Cause => {
        const errors = diagnostics.flatMap((d) =>
          d.file ? [{ d, file: relative(d.file) }] : [],
        );
        const hit =
          errors.find((x) => x.file === file) ??
          (broken.size === 1 && !globalError ? errors[0] : undefined);
        return hit
          ? {
              reason: "Syntax error TS" + hit.d.code,
              file: hit.file,
              line:
                hit.d.file!.getLineAndCharacterOfPosition(hit.d.start ?? 0)
                  .line + 1,
            }
          : { reason: "Syntax error in a file that this check needs" };
      };
      const counts = new Map(binding.rules.map((id) => [id, 0]));
      // Parse recovery can hide a site before enumeration. Keep verified
      // results for independent inputs, but do not certify the source scan.
      const plan = new CheckPlan(diagnostics.length === 0);
      const pending: (() => void)[] = [];
      const modules = ruleModules(p);
      // A test can expect the failure or replace the code that fails.
      const doubted = (
        rule: Parameters<Context["check"]>[0],
        site: Parameters<Context["check"]>[2],
        c: Context,
      ) => {
        const reason = inExpectedError(lang, site)
          ? "The surrounding test expects an error"
          : replacedInTest(lang, site, [
              p.dependency,
              ...Object.keys(p.requires),
              ...(modules.get(rule.id) ?? []),
            ]) && "The surrounding test replaces the checked code";
        if (reason) c.gap(reason, site, [rule.id]);
        return !!reason;
      };
      const context = (
        partition?: string,
        slot?: string | number,
        group?: string,
        candidate?: string,
      ): Context => {
        const record: Context["finding"] = (
          rule,
          subject,
          site,
          message,
          related = [],
        ) => {
          const rulePolicy = decisions.get(rule.id);
          report.findings.push({
            ...(rulePolicy?.override || p.ruleDefaults?.[rule.id] ? { rulePolicy } : {}),
            ...(partition ? { partition } : {}),
            ...(slot !== undefined ? { slot } : {}),
            ...(group ? { group } : {}),
            ...site,
            consumer,
            pack,
            version: target[p.dependency],
            rule: rule.id,
            ...(unverifiedRules.includes(rule.id)
              ? {
                  unverified: {
                    target,
                    evidence: {
                      ...evidence,
                      [p.dependency]: rule.evidenceVersion ?? p.version,
                    },
                  },
                }
              : {}),
            ...(rule.advisory || advisory.has(rule.id)
              ? { advisory: true as const }
              : {}),
            ...(rule.assumed ? { assumed: true as const } : {}),
            subject,
            source: proofs.get(rule.id)?.source ?? rule.source,
            message: message + ". " + rule.fix,
            related,
          });
        };
        return {
          plan,
          finding: (rule, subject, site, message, related = []) => {
            tick();
            if (candidate === undefined || !counts.has(rule.id))
              throw Error("Unplanned finding");
            if (
              inactive.has(rule.id) ||
              (typedOnly.has(rule.id) && /\.[cm]?jsx?$/.test(site.file))
            )
              return;
            if (doubted(rule, site, context(partition, slot, group, candidate)))
              return;
            if (!unreliableInput(rule.id, site.file, partition, related)) {
              plan.witness(candidate, rule);
              record(rule, subject, site, message, related);
            }
          },
          candidate: (key) => context(partition, slot, group, key),
          partition: (p, s, g) => context(p, s, g, candidate),
          consumer,
          pack,
          observe: (site, kind, key, status, detail, related, facts) =>
            report.map.push({
              ...site,
              ...(facts ? { facts } : {}),
              consumer,
              pack,
              kind,
              key,
              status,
              detail,
              related,
            }),
          gap: (reason, site, rules, at = site) => {
            if (rules?.length && inactive.size) {
              rules = rules.filter((id) => !inactive.has(id));
              if (!rules.length) return;
            }
            if (candidate !== undefined)
              plan.gap(
                candidate,
                { reason, ...(at ? { file: at.file, line: at.line } : {}) },
                rules,
              );
            // Recovered nodes may produce an otherwise unscoped semantic gap.
            // Its affected source rules are already covered by syntaxGaps.
            const affectedRules =
              site && affected?.inputs.has(site.file)
                ? (rules ?? binding.rules).filter(
                    (id) => !unreliableInput(id, site.file, partition),
                  )
                : rules;
            report.unknown.push({
              ...(partition ? { partition } : {}),
              ...(slot !== undefined ? { slot } : {}),
              ...(group ? { group } : {}),
              consumer,
              pack,
              ...(candidate !== undefined ? { candidate } : {}),
              ...site,
              reason,
              ...(affectedRules ? { rules: affectedRules } : {}),
            });
          },
          inapplicable: (rule, site) => {
            if (candidate === undefined || !counts.has(rule.id))
              throw Error("Unplanned inapplicable result");
            plan.result(
              candidate,
              rule,
              site,
              unreliableInput(rule.id, site.file, partition)
                ? unparsed(site.file)
                : "inapplicable",
            );
            counts.set(rule.id, counts.get(rule.id)! + 1);
          },
          check: (rule, subject, site, violation, message, related = []) => {
            tick();
            const index = counts.get(rule.id);
            if (index === undefined) throw Error("Undeclared rule");
            if (candidate === undefined)
              throw Error("Unplanned check " + rule.id);
            counts.set(rule.id, index + 1);
            violation &&= !doubted(
              rule,
              site,
              context(partition, slot, group, candidate),
            );
            pending.push(() => {
              const unreliable = unreliableInput(
                rule.id,
                site.file,
                partition,
                related,
              );
              const skipped =
                inactive.has(rule.id) ||
                (typedOnly.has(rule.id) && /\.[cm]?jsx?$/.test(site.file));
              const proven = violation && !unreliable && !skipped;
              plan.result(
                candidate,
                rule,
                site,
                unreliable
                  ? unparsed(site.file)
                  : skipped
                    ? "inapplicable"
                    : proven
                      ? "violation"
                      : "pass",
              );
              if (proven) record(rule, subject, site, message, related);
            });
          },
        };
      };
      const ctx = context();
      plan.declare([
        ...(p.scope ? scopeRules(p.scope) : []),
        ...(p.files?.boundaries ?? []).map((x) => x.rule),
        ...(p.files?.graph?.contracts ?? []).map((x) => x.rule),
        ...(p.manifest?.declarations ?? []).flatMap((x) =>
          x.compatibility ? [x.compatibility.rule] : [],
        ),
        ...(p.manifest?.document?.jsonRule
          ? [p.manifest.document.jsonRule]
          : []),
        ...(p.manifest?.commands ?? []).flatMap((x) =>
          x.rejectRule ? [x.rejectRule] : [],
        ),
        ...(p.manifest?.packages ?? []).flatMap((x) =>
          x.minimum ? [x.minimum.rule] : [],
        ),
        ...(p.manifest?.commands ?? []).flatMap((x) =>
          x.conflict ? [x.conflict.rule] : [],
        ),
      ]);
      const project: Project = {
        entries: [],
        scripts: pkg.scripts,
        release: target[p.dependency],
      };
      if (p.ownership) {
        plan.declare([p.ownership.rule]);
        plan.domain(
          "ownership discovery",
          ["layout"],
          !unreliableInput(p.ownership.rule.id, consumer),
        );
      }
      const resolveDep = (dep: string) =>
        Object.hasOwn(deps, dep) ? locked(dep) : undefined;
      if (p.ownership || p.files)
        owners(
          ctx,
          lang,
          paths,
          p.ownership,
          p.files,
          project,
          binding.rules,
          pkg.type,
          release,
          resolveDep,
        );
      if (p.manifest)
        manifest(
          ctx,
          p.manifest,
          files,
          paths,
          pkg,
          resolveDep,
          tick,
          project,
        );
      if (p.selectors || p.participants) {
        if (!sites) throw Error("Missing selector source scan");
        plan.domain("selector sources", paths.filter(sourceFile));
        for (const file of sites.files) plan.scanned("selector sources", file);
      }
      const metadata = new Set(
        p.metadataDecorators?.names.map(
          (name) => p.metadataDecorators!.from + "#" + name,
        ),
      );
      if (sites && p.selectors) {
        const selected = planSelectorSites(
          ctx,
          p.selectors,
          sites.sites,
          new Set(Object.keys(deps)),
          (dep) => target[dep] ?? resolveDep(dep),
        );
        observeSites(ctx, lang, selected, target, metadata);
      }
      if (sites && p.participants) {
        const inputs = planParticipantSites(ctx, p.participants, sites.sites);
        participants(ctx, lang, p.participants, inputs);
      }
      if (p.scope) {
        plan.domain("scope discovery", ["sources"]);
        plan.domain("scope sources", paths.filter(sourceFile));
        scopes(
          ctx,
          lang,
          p.scope,
          metadata,
          dependency,
        );
      }
      if (p.features) {
        checkFeatures(ctx, lang, p.features);
      }
      if (p.dtsContracts) {
        checkPackDtsContracts(ctx, lang, p.dtsContracts, {
          rootDir: settings.dtsRoot,
          virtualFiles: settings.dtsFiles,
        });
      }
      if (p.composition) {
        checkPackComposition(ctx, lang, p.composition);
      }
      if (p.ignoredChecks) {
        checkIgnoredFiles(ctx, files, consumer, paths, p.ignoredChecks);
      }
      if (p.declarations) {
        checkDeclarations(ctx, lang, files, consumer, paths, p.declarations);
      }

      if (p.options) options(ctx, lang, p.options);
      const scope = consumer + "#" + pack;
      for (const finish of pending) finish();
      const audit = plan.finish(counts);
      for (const scan of audit.scans) report.scans.push({ scope, ...scan });
      for (const result of audit.evaluations)
        report.evaluations.push({
          scope,
          ...result,
          rulePolicy: decisions.get(result.rule),
          ...(advisory.has(result.rule) ? { advisory: true as const } : {}),
        });
      for (const [rule, count] of counts)
        report.coverage.push({
          scope,
          rule,
          count,
          ...(plan.counts.has(rule) ? { planned: plan.counts.get(rule) } : {}),
        });
    }
    lang.remember();
    report.kept!.push({ consumer, ...store(lang.kept) });
    // Installed declarations are read from disk and can change unseen.
    if (![...active.keys()].some((p) => p.dtsContracts))
      report.inputs!.push({
        consumer,
        files: [...used].sort(),
        ...(Object.keys(packages).length ? { packages } : {}),
        ...(Object.keys(releases).length ? { releases } : {}),
      });
  }
  // The earlier rows by package. A repository can have hundreds of packages, so
  // each list is read once and not again for every package.
  const old = kept.size ? prior!.report : undefined;
  const earlier = {
    bindings: grouped(old?.bindings, (x) => x.consumer),
    findings: grouped(old?.findings, (x) => x.consumer),
    unknown: grouped(old?.unknown, (x) => x.consumer),
    map: grouped(old?.map, (x) => x.consumer),
    inputs: grouped(old?.inputs, (x) => x.consumer),
    methods: grouped(old?.methods, (x) => x.consumer),
    kept: grouped(old?.kept, (x) => x.consumer),
    coverage: grouped(old?.coverage, scopeOwner),
    scans: grouped(old?.scans, scopeOwner),
    evaluations: grouped(old?.evaluations, scopeOwner),
  };
  for (const consumer of roots) {
    if (kept.has(consumer)) {
      append(report.bindings, earlier.bindings.get(consumer) ?? []);
      append(report.findings, earlier.findings.get(consumer) ?? []);
      append(report.unknown, earlier.unknown.get(consumer) ?? []);
      append(report.map, earlier.map.get(consumer) ?? []);
      append(report.inputs!, earlier.inputs.get(consumer) ?? []);
      append(report.methods!, earlier.methods.get(consumer) ?? []);
      append(report.kept!, earlier.kept.get(consumer) ?? []);
      append(report.coverage, earlier.coverage.get(consumer) ?? []);
      append(report.scans, earlier.scans.get(consumer) ?? []);
      append(report.evaluations, earlier.evaluations.get(consumer) ?? []);
      const manifest = path.posix.join(consumer, "package.json") + " ";
      append(
        report.unsupported,
        old!.unsupported.filter((row) => row.startsWith(manifest)),
      );
      continue;
    }
    const reason = unchecked(allFiles, consumer);
    if (reason) {
      report.unknown.push({ consumer, reason, stopped: true });
      report.inputs!.push({ consumer, files: [] });
      continue;
    }
    const rows = Object.values(report).map((list) => list.length);
    const undo = () =>
      Object.values(report).forEach((list, i) => (list.length = rows[i]));
    let source = allFiles;
    const deep: string[] = [];
    for (;;) {
      const read = recorded(source, (f) => owner(roots, f) === consumer);
      try {
        inspect(consumer, source, read);
        break;
      } catch (e) {
        if (!settings.partial) throw e;
        const stack = e instanceof RangeError;
        // The compiler can fail on valid code. That costs one package its check,
        // not every package.
        const compiler = /^Debug Failure\b/.test((e as Error)?.message);
        if (!stack && !compiler && !(e instanceof StopError)) throw e;
        undo();
        // One generated file can be too deep for the compiler. Leave it out.
        const file = stack
          ? deepest(
              source,
              own.get(consumer)!,
            )
          : undefined;
        if (file && deep.length < 5) {
          deep.push(file);
          source = { ...source };
          delete source[file];
          continue;
        }
        const reason =
          "Package not checked: " +
          (compiler ? "the TypeScript compiler failed" : (e as Error).message);
        report.unknown.push({ consumer, reason, stopped: true });
        report.inputs!.push({ consumer, files: [...read.used].sort() });
        break;
      }
    }
    for (const file of deep)
      report.unknown.push({
        consumer,
        file,
        rules: [],
        reason: "File not checked: too deeply nested",
        stopped: true,
      });
  }
  for (const required of settings.required ?? [])
    if (
      !report.bindings.some(
        (b) =>
          b.pack === required &&
          (b.rules.length
            ? b.unverifiedRules.length < b.rules.length
            : Object.entries(b.evidence).every(([d, v]) => b.target[d] === v)),
      )
    )
      throw Error("No verified binding for required pack " + required);
  // The packages in `kept` are in order already, and large.
  const { kept: _, ...sorted } = report;
  for (const rows of Object.values(sorted)) order<unknown>(rows);
  return report;
}
