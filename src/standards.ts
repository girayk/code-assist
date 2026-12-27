import type {
  EntityRecord,
  MapRecord,
  MethodRecord,
  RepositoryRecord,
} from "./map-store";
import {
  DEFAULT_CANONICAL_VERBS,
  DEFAULT_FORBIDDEN_VERBS,
  DEFAULT_PREPOSITIONS,
  type Policy,
} from "./policy";
import {
  splitCamelCase,
  singularize,
  pluralize,
  UNSURE_PLURAL,
  capitalize,
  entityStem,
  normalizeEntityKey,
  startsWithWords,
} from "./standards/words";
export { splitCamelCase } from "./standards/words";
export { standardsBlindSpot, draftPolicy } from "./standards/policy";

export type StandardRuleId =
  | "POLICY-OWNER-001"
  | "POLICY-VOCAB-001"
  | "POLICY-VOCAB-002"
  | "POLICY-NAMING-001"
  | "POLICY-NAMING-002"
  | "POLICY-NAMING-003"
  | "POLICY-NAMING-004"
  | "POLICY-REUSE-001";

export type StandardFinding = {
  rule: StandardRuleId;
  enforce: "deny" | "ask";
  consumer: string;
  file: string;
  line: number;
  container?: string;
  name: string;
  message: string;
  suggestion?: string;
};

// Names that the language gives a meaning. A pack names those of its framework.
const LANGUAGE_METHODS = new Set(["constructor", "toString", "toJSON", "valueOf"]);

const TECH_TOKENS = new Set([
  "id",
  "ids",
  "key",
  "keys",
  "code",
  "slug",
  "name",
  "email",
  "token",
  "all",
  "one",
  "many",
  "batch",
  "bulk",
  "or",
  "and",
  "not",
  "fail",
  "throw",
  "null",
  "default",
  "status",
  "state",
  "type",
  "kind",
  "range",
  "date",
  "page",
  "count",
  "total",
]);

function inScope(
  method: MethodRecord,
  repoNames: ReadonlySet<string>,
  scope: ReadonlySet<string>,
): boolean {
  if (!method.container)
    // A hook of the function form is named by its library.
    return scope.has("function") && splitCamelCase(method.name)[0] !== "use";
  return (
    scope.has(splitCamelCase(method.container).at(-1) ?? "") ||
    (scope.has("repository") && repoNames.has(method.container))
  );
}

function methodLocation(m: MethodRecord): string {
  return `${m.container ? m.container + "." : ""}${m.name} (${m.file}:${m.line})`;
}

export function evaluateStandards(
  records: readonly MapRecord[],
  policy: Policy | undefined,
  dtsExcludedMethods?: Readonly<Record<string, readonly string[]>>,
): StandardFinding[] {
  const std = policy?.standards;
  if (!policy || !std) return [];
  const ownerLevel = std.ownerReturn ?? "off";
  const vocabLevel = std.vocabulary ?? "off";
  const namingLevel = std.naming ?? "off";
  if (ownerLevel === "off" && vocabLevel === "off" && namingLevel === "off") {
    return [];
  }

  const irregular = policy.vocabulary?.irregularPlurals ?? {};
  const reverseIrregular = new Map<string, string>();
  for (const [sing, plur] of Object.entries(irregular)) {
    reverseIrregular.set(plur.toLowerCase(), sing.toLowerCase());
  }

  const exemptRepos = new Set(policy.exemptions?.repositories ?? []);
  const exemptMethods = new Set(policy.exemptions?.methods ?? []);
  const words = (list: readonly string[] | undefined) =>
    new Set((list ?? []).map((x) => x.toLowerCase()));
  const namingScope = words(policy.scope?.naming);
  const vocabScope = words(policy.scope?.vocabulary);

  const approvedNouns = new Set(
    (policy.vocabulary?.nouns ?? []).map((n) =>
      singularize(n, reverseIrregular),
    ),
  );
  for (const sing of Object.keys(irregular)) {
    approvedNouns.add(sing.toLowerCase());
  }
  const aliases = new Map<string, string>();
  for (const [alias, target] of Object.entries(
    policy.vocabulary?.aliases ?? {},
  )) {
    aliases.set(
      singularize(alias, reverseIrregular),
      singularize(target, reverseIrregular),
    );
  }
  const qualifiers = new Set([
    ...TECH_TOKENS,
    ...(policy.vocabulary?.qualifiers ?? []).map((q) => q.toLowerCase()),
  ]);

  const canonicalVerbs = new Set(
    (policy.verbs?.canonical ?? DEFAULT_CANONICAL_VERBS).map((v) =>
      v.toLowerCase(),
    ),
  );
  const customVerbs = new Set(
    (policy.verbs?.custom ?? []).map((v) => v.toLowerCase()),
  );
  const forbiddenVerbs = new Map<string, string>(
    Object.entries(policy.verbs?.forbidden ?? DEFAULT_FORBIDDEN_VERBS).map(
      ([k, v]) => [k.toLowerCase(), v.toLowerCase()],
    ),
  );
  const prepositions = new Set(
    (policy.verbs?.prepositions ?? DEFAULT_PREPOSITIONS).map((p) =>
      p.toLowerCase(),
    ),
  );

  // Group records per consumer so monorepo packages stay isolated.
  const byConsumer = new Map<
    string,
    {
      entities: EntityRecord[];
      repos: RepositoryRecord[];
      methods: MethodRecord[];
    }
  >();
  for (const r of records) {
    if (r.kind === "file") continue;
    let bucket = byConsumer.get(r.consumer);
    if (!bucket) {
      bucket = { entities: [], repos: [], methods: [] };
      byConsumer.set(r.consumer, bucket);
    }
    if (r.kind === "entity") bucket.entities.push(r);
    else if (r.kind === "repository") bucket.repos.push(r);
    else if (r.kind === "method") bucket.methods.push(r);
  }

  const findings: StandardFinding[] = [];
  const approvedListPreview = [...approvedNouns].sort().slice(0, 30).join(", ");

  for (const [consumer, bucket] of [...byConsumer.entries()].sort((a, b) =>
    a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0,
  )) {
    const repoNames = new Set(bucket.repos.map((r) => r.name));
    const repoByOwner = new Map<string, RepositoryRecord>();
    const knownEntities = new Set<string>(approvedNouns);
    const declaredEntities = new Set(bucket.entities.map((e) => e.name));
    const entityWords = bucket.entities.map((e) => splitCamelCase(e.name));
    for (const e of bucket.entities) {
      knownEntities.add(normalizeEntityKey(e.name, reverseIrregular, policy));
    }
    for (const r of bucket.repos) {
      if (r.owner) {
        const key = normalizeEntityKey(r.owner, reverseIrregular, policy);
        knownEntities.add(key);
        if (!repoByOwner.has(key)) repoByOwner.set(key, r);
      }
    }

    const methodsByReturnEntity = new Map<string, MethodRecord[]>();
    for (const m of bucket.methods) {
      if (!m.returns.entity || m.returns.unknown) continue;
      const key = normalizeEntityKey(m.returns.entity, reverseIrregular, policy);
      const list = methodsByReturnEntity.get(key) ?? [];
      list.push(m);
      methodsByReturnEntity.set(key, list);
    }

    for (const m of bucket.methods) {
      const dtsExcluded =
        m.container && dtsExcludedMethods?.[`${m.file}#${m.container}`]
          ? new Set(dtsExcludedMethods[`${m.file}#${m.container}`])
          : undefined;
      if (
        LANGUAGE_METHODS.has(m.name) ||
        m.framework ||
        dtsExcluded?.has(m.name) ||
        m.name.startsWith("_") ||
        exemptMethods.has(m.name) ||
        (m.container && exemptMethods.has(`${m.container}.${m.name}`)) ||
        (m.container && exemptRepos.has(m.container))
      ) {
        continue;
      }
      const tokens = splitCamelCase(m.name);
      if (!tokens.length) continue;
      const [verb, ...rest] = tokens;

      // 1. Repository ownership boundary
      if (
        ownerLevel !== "off" &&
        m.container &&
        repoNames.has(m.container) &&
        m.owner &&
        !m.returns.unknown &&
        m.returns.entity &&
        (m.returns.kind === "object" || m.returns.kind === "array")
      ) {
        const ownerKey = normalizeEntityKey(m.owner, reverseIrregular, policy);
        const retKey = normalizeEntityKey(m.returns.entity, reverseIrregular, policy);
        const [ownerWords, retWords] = [m.owner, m.returns.entity].map(splitCamelCase);
        // UserEntity can be the storage form of User. They are two entities
        // only when the project declares both.
        const oneEntity =
          (startsWithWords(ownerWords, retWords) ||
            startsWithWords(retWords, ownerWords)) &&
          !(declaredEntities.has(m.owner) && declaredEntities.has(m.returns.entity));
        if (retKey !== ownerKey && !oneEntity && knownEntities.has(retKey)) {
          const targetRepo = repoByOwner.get(retKey);
          const noun =
            m.returns.kind === "array"
              ? capitalize(pluralize(retKey, irregular))
              : capitalize(retKey);
          const suggestedVerb = canonicalVerbs.has(verb)
            ? verb
            : m.returns.kind === "array"
              ? "list"
              : "get";
          const suggestedName = `${suggestedVerb}${noun}By${capitalize(ownerKey)}`;
          const targetHint = targetRepo
            ? `Move or delegate to ${targetRepo.name} (${targetRepo.file}:${targetRepo.line}), e.g. ${suggestedName}().`
            : `Move or delegate to the repository owning ${capitalize(retKey)}, e.g. ${suggestedName}().`;
          findings.push({
            rule: "POLICY-OWNER-001",
            enforce: ownerLevel,
            consumer,
            file: m.file,
            line: m.line,
            container: m.container,
            name: m.name,
            message: `${m.container}.${m.name} owns ${m.owner} but returns ${m.returns.kind === "array" ? m.returns.entity + "[]" : m.returns.entity}. ${targetHint}`,
            suggestion: targetRepo
              ? `${targetRepo.name}.${suggestedName}`
              : suggestedName,
          });
        }
      }

      // 2. Project vocabulary
      if (
        vocabLevel !== "off" &&
        inScope(m, repoNames, vocabScope)
      ) {
        const seenUnknown = new Set<string>();
        const sameReturnMatches =
          m.returns.entity && !m.returns.unknown
            ? (
                methodsByReturnEntity.get(
                  normalizeEntityKey(m.returns.entity, reverseIrregular, policy),
                ) ?? []
              )
                .filter((other) => other !== m)
                .slice(0, 3)
            : [];
        for (const rawTok of rest) {
          if (prepositions.has(rawTok) || qualifiers.has(rawTok)) continue;
          const sing = singularize(rawTok, reverseIrregular);
          if (qualifiers.has(sing)) continue;
          const canonical = aliases.get(sing);
          if (canonical) {
            const matchHint = sameReturnMatches.length
              ? " Existing methods returning the same entity: " +
                sameReturnMatches.map(methodLocation).join(", ") +
                "."
              : "";
            findings.push({
              rule: "POLICY-VOCAB-001",
              enforce: vocabLevel === "deny" ? "deny" : "ask",
              consumer,
              file: m.file,
              line: m.line,
              container: m.container,
              name: m.name,
              message: `Disallowed vocabulary alias "${rawTok}" in ${m.name}; use "${canonical}" instead.${matchHint}`,
              suggestion: canonical,
            });
            continue;
          }
          if (
            approvedNouns.size > 0 &&
            !approvedNouns.has(sing) &&
            !canonicalVerbs.has(rawTok) &&
            !customVerbs.has(rawTok) &&
            !seenUnknown.has(sing)
          ) {
            seenUnknown.add(sing);
            const matchHint = sameReturnMatches.length
              ? " Existing methods returning the same entity: " +
                sameReturnMatches.map(methodLocation).join(", ") +
                "."
              : "";
            findings.push({
              rule: "POLICY-VOCAB-002",
              enforce: "ask",
              consumer,
              file: m.file,
              line: m.line,
              container: m.container,
              name: m.name,
              message: `Unknown vocabulary noun "${rawTok}" in ${m.name}. Approved nouns: ${approvedListPreview || "(none)"}.${matchHint} Approve with: cli.cjs policy add-noun ${sing}`,
              suggestion: `policy add-noun ${sing}`,
            });
          }
        }
      }

      // 3. Google AIP-style naming
      if (
        namingLevel !== "off" &&
        inScope(m, repoNames, namingScope)
      ) {
        const replacement = forbiddenVerbs.get(verb);
        if (replacement) {
          const renamed = replacement + rest.map(capitalize).join("");
          findings.push({
            rule: "POLICY-NAMING-001",
            enforce: namingLevel,
            consumer,
            file: m.file,
            line: m.line,
            container: m.container,
            name: m.name,
            message: `Forbidden verb "${verb}" in ${m.name}; use "${replacement}" instead (e.g. ${renamed}).`,
            suggestion: renamed,
          });
        } else if (!canonicalVerbs.has(verb) && !customVerbs.has(verb)) {
          findings.push({
            rule: "POLICY-NAMING-002",
            enforce: "ask",
            consumer,
            file: m.file,
            line: m.line,
            container: m.container,
            name: m.name,
            message: `Unapproved verb "${verb}" in ${m.name}. Allowed canonical verbs: ${[...canonicalVerbs].join(", ")}. Approve with: cli.cjs policy add-verb ${verb}`,
            suggestion: `policy add-verb ${verb}`,
          });
        }

        // Grammar: detect long runs of nouns without a preposition (e.g. listUsersMyBestFriends)
        if (rest.length >= 2) {
          let run: string[] = [];
          let badRun: string[] | undefined;
          let endsWithPrep = prepositions.has(rest[rest.length - 1]);
          for (const tok of rest) {
            if (prepositions.has(tok)) {
              if (run.length >= 2 && !badRun) badRun = [...run];
              run = [];
            } else if (!qualifiers.has(tok)) {
              run.push(tok);
            }
          }
          if (run.length >= 2 && !badRun) badRun = [...run];
          if (endsWithPrep) {
            findings.push({
              rule: "POLICY-NAMING-003",
              enforce: namingLevel,
              consumer,
              file: m.file,
              line: m.line,
              container: m.container,
              name: m.name,
              message: `Method ${m.name} ends with a trailing preposition "${rest[rest.length - 1]}". Use <verb><Noun>[<Preposition><Noun>]*.`,
            });
          } else if (badRun) {
            const joined = badRun.join("");
            const isKnownCompound =
              approvedNouns.has(joined) ||
              approvedNouns.has(singularize(joined, reverseIrregular)) ||
              knownEntities.has(joined) ||
              knownEntities.has(singularize(joined, reverseIrregular)) ||
              entityWords.some((name) => startsWithWords(name, badRun!));
            if (!isKnownCompound) {
              findings.push({
                rule: "POLICY-NAMING-003",
                enforce: namingLevel,
                consumer,
                file: m.file,
                line: m.line,
                container: m.container,
                name: m.name,
                message: `Method ${m.name} stacks multiple nouns (${badRun.join(", ")}) without an allowed preposition (${[...prepositions].join(", ")}).`,
              });
            }
          }
        }

        // Singular/plural alignment with return cardinality. Only the noun of
        // the returned entity is certain. Another word can be an adjective.
        const end = rest.findIndex((word) => prepositions.has(word));
        const at = (end < 0 ? rest.length : end) - 1;
        const noun = rest[at];
        const entity = splitCamelCase(
          entityStem(m.returns.entity ?? "", policy),
        ).at(-1);
        if (noun && entity && !m.returns.unknown && !qualifiers.has(noun)) {
          const sing = singularize(noun, reverseIrregular);
          const plur = pluralize(sing, irregular);
          const many = verb === "list" && m.returns.kind === "array";
          const single = verb === "get" && m.returns.kind === "object";
          if (
            sing !== plur &&
            entity === sing &&
            noun === (many ? sing : single ? plur : undefined) &&
            (irregular[sing] || !UNSURE_PLURAL.test(sing))
          ) {
            const renamed =
              verb +
              rest
                .map((word, i) => capitalize(i === at ? (many ? plur : sing) : word))
                .join("");
            findings.push({
              rule: "POLICY-NAMING-004",
              enforce: "ask",
              consumer,
              file: m.file,
              line: m.line,
              container: m.container,
              name: m.name,
              message: `Method ${m.name} uses "${verb}" and returns ${many ? "an array" : "a single object"}, but "${noun}" is ${many ? "singular" : "plural"}. Consider ${renamed}.`,
              suggestion: renamed,
            });
          }
        }
      }
    }
  }

  return findings;
}

// Only a new method with the parameters and the result of an existing one, and
// with no word in its name that tells them apart. src/indexer.ts compares code.
export function findReuseHints(
  before: readonly MapRecord[],
  after: readonly MapRecord[],
  policy: Policy | undefined,
): StandardFinding[] {
  if (policy?.standards?.reuseHint !== "ask") return [];
  const irregular = policy.vocabulary?.irregularPlurals ?? {};
  const reverseIrregular = new Map<string, string>();
  for (const [sing, plur] of Object.entries(irregular)) {
    reverseIrregular.set(plur.toLowerCase(), sing.toLowerCase());
  }

  const oldMethods = before.filter((r): r is MethodRecord => r.kind === "method");
  const oldKeys = new Set(
    oldMethods.map((m) =>
      JSON.stringify([m.consumer, m.file, m.container ?? "", m.name]),
    ),
  );
  const newMethods = after.filter(
    (r): r is MethodRecord =>
      r.kind === "method" &&
      !oldKeys.has(JSON.stringify([r.consumer, r.file, r.container ?? "", r.name])),
  );
  if (!newMethods.length) return [];

  const prepositions = new Set(
    (policy.verbs?.prepositions ?? DEFAULT_PREPOSITIONS).map((p) =>
      p.toLowerCase(),
    ),
  );
  const nouns = (text: string) =>
    splitCamelCase(text).map((word) => singularize(word, reverseIrregular));
  const signature = (m: MethodRecord, entity: string) => {
    const known = new Set([
      "all",
      ...nouns(entity),
      ...m.params.flatMap((p) => nouns(p.name)),
    ]);
    return JSON.stringify([
      m.returns.kind,
      [...(m.returns.fields ?? [])].sort(),
      m.params.map((p) => [p.name, p.type, !!p.optional].join()).sort(),
      nouns(m.name)
        .slice(1)
        .filter((word) => !prepositions.has(word) && !known.has(word))
        .sort(),
    ]);
  };

  const hints: StandardFinding[] = [];
  for (const cand of newMethods) {
    if (!cand.verb || cand.returns.unknown || cand.returns.truncated) continue;
    const candEntityRaw = cand.returns.entity ?? cand.owner;
    if (!candEntityRaw) continue;
    const candEntity = normalizeEntityKey(candEntityRaw, reverseIrregular, policy);
    const candSignature = signature(cand, candEntityRaw);

    const matches = oldMethods.filter((existing) => {
      if (existing.consumer !== cand.consumer) return false;
      if (existing.verb !== cand.verb) return false;
      if (existing.returns.unknown || existing.returns.truncated) return false;
      if (existing.name === cand.name && existing.container === cand.container)
        return false;
      const exEntityRaw = existing.returns.entity ?? existing.owner;
      if (!exEntityRaw) return false;
      if (normalizeEntityKey(exEntityRaw, reverseIrregular, policy) !== candEntity)
        return false;
      return signature(existing, exEntityRaw) === candSignature;
    });
    if (!matches.length) continue;
    const best = matches[0];
    hints.push({
      rule: "POLICY-REUSE-001",
      enforce: "ask",
      consumer: cand.consumer,
      file: cand.file,
      line: cand.line,
      container: cand.container,
      name: cand.name,
      message: `${methodLocation(best)} already handles "${cand.verb}" for ${candEntityRaw} with the same parameters and result. Consider it instead of adding ${cand.name}.`,
      suggestion: best.container ? `${best.container}.${best.name}` : best.name,
    });
  }
  return hints;
}

export function diffStandardFindings(
  before: readonly StandardFinding[],
  after: readonly StandardFinding[],
): StandardFinding[] {
  const counts = new Map<string, number>();
  const key = (f: StandardFinding) =>
    JSON.stringify([f.rule, f.consumer, f.file, f.container ?? "", f.name]);
  for (const f of before) counts.set(key(f), (counts.get(key(f)) ?? 0) + 1);
  const added: StandardFinding[] = [];
  for (const f of after) {
    const k = key(f);
    const n = counts.get(k) ?? 0;
    if (n > 0) counts.set(k, n - 1);
    else added.push(f);
  }
  return added;
}
