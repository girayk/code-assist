import path from "node:path";
import ts from "typescript";
import { Language, place, relative, unbox, walk } from "./language";
import type { MapRecord } from "./map-store";
import type { Pack } from "./pack";
import { isAllowedByGlobs, type Policy } from "./policy";
import { isEligibleMapSource } from "./project-map";
import {
  compileSpecs,
  access,
  isMethod,
  matchesOriginName,
} from "./raw-sql/match";
import { type RawSqlSuggestion, suggestMethods } from "./raw-sql/suggest";
export type { RawSqlSuggestion } from "./raw-sql/suggest";

export type RawSqlFinding = {
  rule: "POLICY-RAW-SQL-001";
  enforce: "deny" | "ask";
  consumer: string;
  file: string;
  line: number;
  call: string;
  source: string;
  message: string;
  suggestions: RawSqlSuggestion[];
};

// Says when the guard is on but knows no SQL call of this project.
export function rawSqlBlindSpot(
  files: Record<string, string>,
  packs: readonly Pack[],
  policy: Policy | undefined,
): string | undefined {
  const cfg = policy?.rawSql;
  if (!cfg || cfg.enforce === "off" || cfg.methods.length || cfg.calls.length)
    return;
  const described = new Set(
    packs.flatMap((p) => (p.rawSql ?? []).map((r) => r.from)),
  );
  for (const [file, text] of Object.entries(files)) {
    if (path.posix.basename(file) !== "package.json") continue;
    try {
      const pkg = JSON.parse(text) as Record<string, object | undefined>;
      for (const field of [
        "dependencies",
        "devDependencies",
        "peerDependencies",
        "optionalDependencies",
      ])
        if (Object.keys(pkg[field] ?? {}).some((dep) => described.has(dep)))
          return;
    } catch {
      // The analysis reports a broken manifest.
    }
  }
  return (
    'POLICY-RAW-SQL-001 is set to "' +
    cfg.enforce +
    '" but checks nothing: no pack of this project describes a raw SQL call. Run init, or name the calls in rawSql.methods or rawSql.calls of .code-assist/policy.json.'
  );
}

export function scanConsumerRawSql(
  lang: Language,
  consumer: string,
  paths: readonly string[],
  packs: readonly Pack[],
  policy: Policy,
  mapRecords?: readonly MapRecord[],
): RawSqlFinding[] {
  const cfg = policy.rawSql;
  if (!cfg || cfg.enforce === "off") return [];
  const specs = compileSpecs(packs);
  const customMethods = new Set(cfg.methods);
  const customCalls = new Set(cfg.calls);
  if (!specs.length && !customMethods.size && !customCalls.size) return [];

  const enforce = cfg.enforce;
  const eligible = new Set(
    paths.filter(
      (f) => isEligibleMapSource(f) && !isAllowedByGlobs(f, cfg.allowIn),
    ),
  );
  const findings: RawSqlFinding[] = [];

  const exemptMethods = new Set(policy.exemptions?.methods ?? []);
  const exemptRepos = new Set(policy.exemptions?.repositories ?? []);
  const isExemptSite = (node: ts.Node): boolean => {
    if (!exemptMethods.size && !exemptRepos.size) return false;
    let cur: ts.Node | undefined = node.parent;
    let methodName: string | undefined;
    let className: string | undefined;
    while (cur) {
      if (!methodName) {
        if (ts.isMethodDeclaration(cur) && ts.isIdentifier(cur.name)) {
          methodName = cur.name.text;
        } else if (ts.isFunctionDeclaration(cur) && cur.name) {
          methodName = cur.name.text;
        } else if (
          (ts.isArrowFunction(cur) || ts.isFunctionExpression(cur)) &&
          ts.isVariableDeclaration(cur.parent) &&
          ts.isIdentifier(cur.parent.name)
        ) {
          methodName = cur.parent.name.text;
        }
      }
      if (!className && ts.isClassDeclaration(cur) && cur.name) {
        className = cur.name.text;
      }
      if (methodName && className) break;
      cur = cur.parent;
    }
    if (className && exemptRepos.has(className)) return true;
    if (methodName && exemptMethods.has(methodName)) return true;
    if (
      className &&
      methodName &&
      exemptMethods.has(`${className}.${methodName}`)
    )
      return true;
    return false;
  };

  const push = (node: ts.Node, callLabel: string, source: string) => {
    if (isExemptSite(node)) return;
    const p = place(node);
    const suggestions = suggestMethods(consumer, p.file, mapRecords);
    const hint = suggestions.length
      ? " Existing methods to reuse: " +
        suggestions
          .map(
            (s) =>
              `${s.container ? s.container + "." : ""}${s.name} (${s.file}:${s.line})`,
          )
          .join(", ") +
        "."
      : " Prefer reusing or extending an existing repository or service method.";
    findings.push({
      rule: "POLICY-RAW-SQL-001",
      enforce,
      consumer,
      file: p.file,
      line: p.line,
      call: callLabel,
      source,
      message:
        `Direct raw SQL call ${callLabel} is disallowed by .code-assist/policy.json.` +
        hint,
      suggestions,
    });
  };

  for (const sf of lang.sources) {
    const file = relative(sf);
    if (!eligible.has(file)) continue;
    walk(sf, (node) => {
      lang.tick();
      const template = ts.isTaggedTemplateExpression(node);
      if (!template && !ts.isCallExpression(node)) return;
      const callee = unbox(template ? node.tag : node.expression);
      const label = (name: string) =>
        name.replace(/\s+/g, " ") + (template ? "`...`" : "()");
      for (const spec of specs) {
        const named = matchesOriginName(
          lang,
          callee,
          spec,
          template ? spec.templates : spec.calls,
        );
        const method =
          named ??
          (isMethod(
            lang,
            callee,
            spec,
            template ? spec.templates : spec.methods,
          )
            ? callee.getText()
            : undefined);
        if (method) {
          push(node, label(method), spec.source);
          return;
        }
      }
      if (template) return;
      const method = access(lang, callee)?.name;
      if (
        method
          ? customMethods.has(method)
          : ts.isIdentifier(callee) && customCalls.has(callee.text)
      )
        push(node, label(callee.getText()), "policy");
    });
  }
  return findings;
}

export function diffRawSqlFindings(
  before: readonly RawSqlFinding[],
  after: readonly RawSqlFinding[],
): RawSqlFinding[] {
  const counts = new Map<string, number>();
  const key = (f: RawSqlFinding) =>
    JSON.stringify([f.consumer, f.file, f.call]);
  for (const f of before) counts.set(key(f), (counts.get(key(f)) ?? 0) + 1);
  const added: RawSqlFinding[] = [];
  for (const f of after) {
    const k = key(f);
    const n = counts.get(k) ?? 0;
    if (n > 0) counts.set(k, n - 1);
    else added.push(f);
  }
  return added;
}
