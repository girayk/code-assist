import path from "node:path";
import { writeAtomicJson, readRegularJson } from "./panel-files";

export type PanelFindingItem = {
  rule: string;
  file: string;
  line: number;
  message: string;
  enforce?: "ask" | "deny";
  advisory?: boolean;
};

export type PanelUnknownItem = {
  rule?: string;
  file?: string;
  line?: number;
  reason: string;
};

export type AnalyzeSnapshot = {
  at: string;
  blocking: PanelFindingItem[];
  advisory: PanelFindingItem[];
  policy: PanelFindingItem[];
  unknown: PanelUnknownItem[];
  totals: {
    blocking: number;
    advisory: number;
    policy: number;
    unknown: number;
  };
  map: {
    mode: "single" | "sharded";
    files: number;
    records: number;
  };
};
const MAX_SNAPSHOT_ITEMS = 50;

export function lastAnalyzePath(root: string): string {
  return path.join(root, ".code-assist", "state", "last-analyze.json");
}

const MAX_SNAPSHOT_MESSAGE_CHARS = 2000;

function clipSnapshotText(text: string, max = MAX_SNAPSHOT_MESSAGE_CHARS): string {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const ws = cut.lastIndexOf(" ");
  return (ws > max * 0.6 ? cut.slice(0, ws) : cut) + "…";
}

export function buildAnalyzeSnapshot(input: {
  findings: readonly {
    rule: string;
    file: string;
    line: number;
    message: string;
    advisory?: boolean;
  }[];
  policyFindings: readonly {
    rule: string;
    file: string;
    line: number;
    message: string;
    enforce: "ask" | "deny";
  }[];
  unknown: readonly {
    rules?: string[];
    file?: string;
    line?: number;
    reason: string;
  }[];
  map: {
    mode: "single" | "sharded";
    files: number;
    records: number;
  };
}): AnalyzeSnapshot {
  const blockingAll = input.findings
    .filter((f) => !f.advisory)
    .map((f) => ({
      rule: f.rule,
      file: f.file,
      line: f.line,
      message: clipSnapshotText(f.message),
    }));
  const advisoryAll = input.findings
    .filter((f) => Boolean(f.advisory))
    .map((f) => ({
      rule: f.rule,
      file: f.file,
      line: f.line,
      message: clipSnapshotText(f.message),
      advisory: true as const,
    }));
  const policyAll = input.policyFindings.map((f) => ({
    rule: f.rule,
    file: f.file,
    line: f.line,
    message: clipSnapshotText(f.message),
    enforce: f.enforce,
  }));
  const unknownAll = input.unknown.map((u) => ({
    ...(u.rules?.[0] ? { rule: u.rules[0] } : {}),
    ...(u.file ? { file: u.file } : {}),
    ...(u.line !== undefined ? { line: u.line } : {}),
    reason: clipSnapshotText(u.reason),
  }));
  return {
    at: new Date().toISOString(),
    blocking: blockingAll.slice(0, MAX_SNAPSHOT_ITEMS),
    advisory: advisoryAll.slice(0, MAX_SNAPSHOT_ITEMS),
    policy: policyAll.slice(0, MAX_SNAPSHOT_ITEMS),
    unknown: unknownAll.slice(0, MAX_SNAPSHOT_ITEMS),
    totals: {
      blocking: blockingAll.length,
      advisory: advisoryAll.length,
      policy: policyAll.length,
      unknown: unknownAll.length,
    },
    map: input.map,
  };
}

export function writeLastAnalyze(root: string, snap: AnalyzeSnapshot): void {
  try {
    writeAtomicJson(lastAnalyzePath(root), snap, 0o600);
  } catch {
    // Non-fatal cache write
  }
}

export function readLastAnalyze(root: string): AnalyzeSnapshot | null {
  try {
    const raw = readRegularJson(lastAnalyzePath(root));
    if (!raw || typeof raw !== "object") return null;
    const obj = raw as Partial<AnalyzeSnapshot>;
    if (typeof obj.at !== "string" || !obj.totals || !Array.isArray(obj.blocking))
      return null;
    return obj as AnalyzeSnapshot;
  } catch {
    return null;
  }
}
