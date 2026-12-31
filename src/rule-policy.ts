import { managed } from "./managed-rules";
import { isDeepStrictEqual } from "node:util";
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
  if (
    row.outcome === "violation" &&
    !row.advisory &&
    row.rulePolicy?.effective === "ask"
  )
    return "pending";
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
const record = z
  .object({
    project: z.string(),
    epoch: z.number().int().positive(),
    policy: policySchema,
  })
  .strict();
function ownerState(root: string, dir: string) {
  const state = record.parse(readRegularJson(path.join(dir, "current.json")));
  if (
    state.project !== root ||
    !isDeepStrictEqual(
      state.policy,
      policySchema.parse(readRegularJson(policyPath(root))),
    )
  )
    throw Error("Managed rule policy mismatch. Restore the owner mirror.");
  return state;
}
export function readRulePolicy(root: string): RulePolicy | undefined {
  const dir = managed(root);
  if (dir) return ownerState(root, dir).policy;
  if (fs.lstatSync(policyPath(root), { throwIfNoEntry: false }))
    throw Error("Unverified rule policy. Owner enrollment required.");
}
export function policyEpoch(root: string) {
  const dir = managed(root);
  return dir ? ownerState(root, dir).epoch : 0;
}
export function ownerUpdate(root: string, key?: string, action?: string) {
  const dir = managed(root);
  if (!dir) throw Error("Rule changes require an enrolled owner terminal");
  const lock = path.join(dir, "writing");
  fs.mkdirSync(lock);
  try {
    const current = path.join(dir, "current.json");
    const mirror = policyPath(root);
    const old = key ? ownerState(root, dir) : undefined;
    if (!old && (fs.existsSync(current) || fs.existsSync(mirror)))
      throw Error("Already enrolled or untrusted policy present");
    const policy: RulePolicy = old?.policy ?? { version: 1, overrides: {} };
    if (key) {
      keySchema.parse(key);
      if (action === "default") delete policy.overrides[key];
      else policy.overrides[key] = actionSchema.parse(action);
    }
    policy.overrides = Object.fromEntries(
      Object.entries(policy.overrides).sort(([a], [b]) => (a < b ? -1 : 1)),
    );
    const next = { project: root, epoch: (old?.epoch ?? 0) + 1, policy };
    if (Buffer.byteLength(JSON.stringify(next, null, 2)) > 2000000)
      throw Error("Oversized policy");
    writeAtomicJson(current, next, 0o600);
    writeAtomicJson(mirror, policy);
    return next;
  } finally {
    fs.rmdirSync(lock);
  }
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
