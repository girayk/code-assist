import { type Place } from "./language";
import type { CheckPlan } from "./coverage";
import type { StoredFiles } from "./kept";
import { type Rule as PackRule } from "./pack";
import { createHash } from "node:crypto";
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
// A result that rests on default settings, because the real ones are unread.
export type Rule = PackRule & { assumed?: true };
// Spreading a long list into push() overflows the stack.
export function append<T>(list: T[], items: Iterable<T>) {
  for (const item of items) list.push(item);
}
export type Facts = Record<string, string | number | boolean | string[]>;
export type Observation = Place & {
  facts?: Facts;
  kind: string;
  key: string;
  status?: string;
  detail?: string;
  related?: Place[];
  pack?: string;
  consumer: string;
};
import type { RuleAction } from "./rule-policy";
export type Finding = Place & {
  rulePolicy?: {key: string; publisher: RuleAction; override?: RuleAction; effective: RuleAction};
  advisory?: true;
  assumed?: true;
  unverified?: {
    target: Record<string, string>;
    evidence: Record<string, string>;
  };
  partition?: string;
  slot?: string | number;
  group?: string;
  consumer: string;
  pack: string;
  version: string;
  rule: string;
  subject: string;
  source: string;
  message: string;
  related: Place[];
};
export type Gap = {
  candidate?: string;
  affectedFiles?: string[];
  partition?: string;
  slot?: string | number;
  group?: string;
  consumer: string;
  pack?: string;
  reason: string;
  rules?: string[];
  file?: string;
  line?: number;
  // The file or the whole package was not analyzed. With "rules" only the packs
  // could not run: the source itself can be read.
  stopped?: true | "rules";
};
export type Binding = {
  ruleLine?: {line: string; defaults?: Record<string, RuleAction>; advisory: string[]};
  packVersion?: string;
  revisionKey?: string;
  consumer: string;
  pack: string;
  version: string;
  target: Record<string, string>;
  evidence: Record<string, string>;
  ruleEvidence: Record<string, string>;
  unverifiedRules: string[];
  inapplicableRules?: string[];
  // No rule of the pack was reviewed for the installed major release.
  otherMajor?: true;
  revision: string;
  rules: string[];
};
export type Outcome = "pass" | "violation" | "unknown" | "inapplicable";
// Why a check stayed open, and the place that has to change to decide it.
export type Cause = { reason: string; file?: string; line?: number };
export type Evaluation = Place & {
  rulePolicy?: Finding["rulePolicy"];
  advisory?: true;
  // Every check with the outcome "unknown" has one.
  cause?: Cause;
  candidate: string;
  rule: string;
  outcome: Outcome;
};
export type Report = {
  evaluations: (Evaluation & { scope: string })[];
  bindings: Binding[];
  findings: Finding[];
  map: Observation[];
  unknown: Gap[];
  coverage: { scope: string; rule: string; count: number; planned?: number }[];
  scans: {
    scope: string;
    domain: string;
    inputs: string[];
    complete: boolean;
  }[];
  unsupported: string[];
  // Files outside a package that its result used or looked for.
  // For another package of the repository that it asked about: whether that
  // package can load its files.
  inputs?: {
    consumer: string;
    files: string[];
    packages?: Record<string, boolean>;
    // The installed release per question to the lock files, or null.
    releases?: Record<string, string | null>;
  }[];
  methods?: Method[];
  // What an analysis of the same package can use again, per file.
  kept?: ({ consumer: string } & StoredFiles)[];
};
// A method that other code could call, and what it works with.
export type Method = {
  consumer: string;
  file: string;
  line: number;
  key: string;
  words: string;
};
export type Context = {
  plan: CheckPlan;
  candidate: (key: string) => Context;
  partition: (id: string, slot?: string | number, group?: string) => Context;
  consumer: string;
  pack: string;
  inapplicable: (rule: Rule, site: Place) => void;
  observe: (
    site: Place,
    kind: string,
    key: string,
    status?: string,
    detail?: string,
    related?: Place[],
    facts?: Facts,
  ) => void;
  // `at`: where the cause is, when that is not the place of the check.
  gap: (reason: string, p?: Place, rules?: string[], at?: Place) => void;
  finding: (
    rule: Rule,
    subject: string,
    site: Place,
    message: string,
    related?: Place[],
  ) => void;
  check: (
    rule: Rule,
    subject: string,
    site: Place,
    violation: boolean,
    message: string,
    related?: Place[],
  ) => void;
};
export const sourceFile = (f: string) =>
  /\.([cm]?[jt]s|[jt]sx)$/.test(f) && !f.endsWith(".d.ts");
export const largeText = (text: string) => text.length >= 500_000;
export const longLines = (text: string) =>
  text.length >= 50_000 && text.length / text.split("\n").length > 1000;
