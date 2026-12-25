import type { Cause, Evaluation, Outcome } from "./model";
import type { Place } from "./language";
import type { Rule } from "./pack";

export function verify(expected: string[], received: string[]) {
  const want = new Set(expected);
  if (want.size !== expected.length) throw Error("Duplicate coverage identity");
  for (const id of received)
    if (!want.delete(id))
      throw Error("Unexpected or duplicate check result " + id);
  if (want.size)
    throw Error("Missing check result " + want.values().next().value);
}

// Scoped to one consumer and pack in one immutable analysis view. Candidate
// identities can use source offsets here without affecting finding comparison.
export class CheckPlan {
  private readonly witnesses = new Set<string>();
  private readonly expected = new Set<string>();
  private readonly results = new Map<string, Evaluation>();
  // The first cause per candidate: for all rules, and for single rules.
  private readonly uncertain = new Map<
    string,
    { all?: Cause; rules: Map<string, Cause> }
  >();
  private readonly domains = new Map<
    string,
    { inputs: string[]; visited: string[]; complete: boolean }
  >();
  readonly counts = new Map<string, number>();

  constructor(private readonly sourcesComplete = true) {}

  domain(name: string, inputs: string[], complete = this.sourcesComplete) {
    if (this.domains.has(name)) throw Error("Duplicate scan domain " + name);
    this.domains.set(name, { inputs: [...inputs], visited: [], complete });
  }

  partial(name: string) {
    const domain = this.domains.get(name);
    if (!domain) throw Error("Unexpected scan domain " + name);
    domain.complete = false;
  }

  scanned(name: string, input: string) {
    const domain = this.domains.get(name);
    if (!domain) throw Error("Unexpected scan domain " + name);
    domain.visited.push(input);
  }

  declare(rules: Rule[]) {
    for (const rule of rules)
      if (!this.counts.has(rule.id)) this.counts.set(rule.id, 0);
  }

  gap(candidate: string, cause: Cause, rules?: string[]) {
    let known = this.uncertain.get(candidate);
    if (!known) this.uncertain.set(candidate, (known = { rules: new Map() }));
    if (!rules) known.all ??= cause;
    else
      for (const rule of rules)
        if (!known.rules.has(rule)) known.rules.set(rule, cause);
  }

  expect(candidate: string, rules: Rule[]) {
    for (const rule of rules) {
      const id = JSON.stringify([rule.id, candidate]);
      if (this.expected.has(id))
        throw Error("Duplicate planned candidate " + id);
      this.expected.add(id);
      this.counts.set(rule.id, (this.counts.get(rule.id) ?? 0) + 1);
    }
  }

  // Several concrete sites may witness a single predicate on one candidate.
  witness(candidate: string, rule: Rule) {
    const id = JSON.stringify([rule.id, candidate]);
    if (!this.expected.has(id)) throw Error("Unexpected finding " + id);
    this.witnesses.add(id);
  }

  // An open result needs its cause. Later evidence can still open a pass.
  result(
    candidate: string,
    rule: Rule,
    site: Place,
    outcome: Exclude<Outcome, "unknown"> | Cause,
  ) {
    const id = JSON.stringify([rule.id, candidate]);
    if (!this.expected.has(id) || this.results.has(id))
      throw Error("Unexpected or duplicate check result " + id);
    this.results.set(id, {
      ...site,
      candidate,
      rule: rule.id,
      ...(typeof outcome === "string"
        ? { outcome }
        : { outcome: "unknown", cause: outcome }),
    });
  }

  finish(counts: Map<string, number>) {
    verify([...this.expected.keys()], [...this.results.keys()]);
    const scans = Array.from(
      this.domains,
      ([domain, { inputs, visited, complete }]) => {
        verify(inputs, visited);
        return { domain, inputs, complete };
      },
    );
    for (const rule of counts.keys())
      if (!this.counts.has(rule)) throw Error("Missing check plan for " + rule);
    for (const [rule, count] of this.counts)
      if (counts.get(rule) !== count)
        throw Error("Unplanned check result for " + rule);
    const evaluations = Array.from(this.results.values(), (result) => {
      if (this.witnesses.has(JSON.stringify([result.rule, result.candidate]))) {
        if (result.outcome === "inapplicable")
          throw Error("Finding for inapplicable candidate");
        const { cause: _, ...rest } = result;
        return { ...rest, outcome: "violation" as const };
      }
      const uncertain = this.uncertain.get(result.candidate);
      const cause = uncertain?.rules.get(result.rule) ?? uncertain?.all;
      if (result.outcome === "pass" && cause)
        return { ...result, outcome: "unknown" as const, cause };
      return result;
    });
    return { scans, evaluations };
  }
}

// Enumerators populate this list before dependency resolution. The evaluator
// must emit a terminal check for every rule declared for its candidate.
export function evaluateCandidates(
  candidates: (() => void)[],
  _domain?: string,
) {
  for (const evaluate of candidates) evaluate();
}
