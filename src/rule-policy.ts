import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Binding, Evaluation, Finding } from "./model";
import { readRegularJson, writeAtomicJson } from "./panel/files";

const actionSchema = z.enum(["ignore", "accept", "ask"]);
export type RuleAction = z.infer<typeof actionSchema>;
const keySchema = z
  .string()
  .max(300)
  .regex(/^npm\/(?:@[\w.-]+\/)?[\w.-]+\/v(?:0|[1-9]\d*)#[A-Za-z0-9_.:-]+$/);
export type RuleKey = z.infer<typeof keySchema>;
const policySchema = z
  .object({
    version: z.literal(1),
    overrides: z.record(keySchema, actionSchema),
  })
  .strict();
export type RulePolicy = z.infer<typeof policySchema>;

export function resolveRuleAction(
  publisher?: RuleAction,
  override?: RuleAction,
): RuleAction {
  return override ?? publisher ?? "accept";
}

export function decideRuleFinding(f: Finding, effective: RuleAction) {
  if (effective === "ignore") return "ignored";
  if (f.unverified || f.assumed || f.advisory) return "advisory";
  if (effective === "ask") return "ask";
  return "deny";
}

// Keep raw evidence for reconciliation and leave open checks visible.
export function reportedOutcome(row: Evaluation) {
  if (row.outcome === "unknown" || row.outcome === "inapplicable")
    return row.outcome;
  return row.rulePolicy?.effective === "ignore" ? "ignored" : row.outcome;
}

export function ruleDecision(f: Finding) {
  return decideRuleFinding(f, f.rulePolicy?.effective ?? "accept");
}

function policyPath(root: string) {
  const dir = path.join(root, ".code-assist");
  const st = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (st && !st.isDirectory()) throw Error("Invalid rule policy directory");
  return path.join(dir, "rule-policy.json");
}
export function readRulePolicy(root: string): RulePolicy | undefined {
  const file = policyPath(root);
  if (!fs.lstatSync(file, { throwIfNoEntry: false })) return;
  throw Error("Unverified rule policy. Owner enrollment required.");
}
export function ruleList(bindings: Binding[], policy?: RulePolicy) {
  const active = bindings.flatMap((b) =>
    b.ruleLine
      ? b.rules.map((id) => {
          const key = b.ruleLine!.line + "#" + id;
          const publisher = resolveRuleAction(b.ruleLine!.defaults?.[id]);
          const override = policy?.overrides[key];
          return {
            key,
            consumer: b.consumer,
            installed: b.version,
            packVersion: b.packVersion,
            active: true,
            publisher,
            override,
            effective: resolveRuleAction(publisher, override),
            evidence: b.inapplicableRules?.includes(id)
              ? "inapplicable"
              : b.unverifiedRules.includes(id)
                ? "unverified"
                : b.ruleLine!.advisory.includes(id)
                  ? "advisory"
                  : "verified",
            evidenceVersion: b.ruleEvidence[id],
          };
        })
      : [],
  );
  const seen = new Set(active.map((r) => r.key));
  const inactive = Object.entries(policy?.overrides ?? {})
    .filter(([key]) => !seen.has(key))
    .map(([key, override]) => ({ key, override, active: false }));
  return [...active, ...inactive].sort((a, b) =>
    a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
  );
}

export function ruleAudit({ findings }: { findings: Finding[] }) {
  const pending = findings.filter((f) => ruleDecision(f) === "ask");
  const ignored = findings.filter((f) => ruleDecision(f) === "ignored");
  return {
    ...(pending.length ? { pending } : {}),
    ...(ignored.length ? { ignored } : {}),
  };
}
