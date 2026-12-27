import ts from "typescript";
import { evaluateCandidates } from "./coverage";
import { Language, place, relative, unbox, walk } from "./language";
import type { Context } from "./model";
import type { Pack } from "./pack";
import type { Policy } from "./policy";
import type { DtsSource } from "./dts-package";
import { memberName, DtsCatalog } from "./dts-catalog";
export type { DtsSource } from "./dts-package";
export { DtsCatalog } from "./dts-catalog";
export type { InterfaceContract } from "./dts-catalog";

export type DtsFinding = {
  rule: "POLICY-DTS-001";
  enforce: "deny" | "ask";
  consumer: string;
  file: string;
  line: number;
  container: string;
  iface: string;
  pkg: string;
  missing: string[];
  message: string;
};

function collectImplementedMembers(
  lang: Language,
  cls: ts.ClassDeclaration,
  seen = new Set<ts.ClassDeclaration>(),
): { members: Set<string>; hasExternalBase: boolean } {
  const members = new Set<string>();
  let hasExternalBase = false;
  if (seen.has(cls)) return { members, hasExternalBase };
  seen.add(cls);
  for (const m of cls.members) {
    if (
      ts.isMethodDeclaration(m) ||
      ts.isPropertyDeclaration(m) ||
      ts.isGetAccessorDeclaration(m)
    ) {
      const n = memberName(m.name);
      if (n) members.add(n);
    }
  }
  for (const clause of cls.heritageClauses ?? []) {
    if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue;
    for (const expr of clause.types) {
      const decl = lang.declaration(unbox(expr.expression));
      if (decl && ts.isClassDeclaration(decl)) {
        const sub = collectImplementedMembers(lang, decl, seen);
        for (const n of sub.members) members.add(n);
        if (sub.hasExternalBase) hasExternalBase = true;
      } else {
        hasExternalBase = true;
      }
    }
  }
  return { members, hasExternalBase };
}

function isAbstractClass(cls: ts.ClassDeclaration): boolean {
  return Boolean(
    ts
      .getModifiers(cls)
      ?.some((m) => m.kind === ts.SyntaxKind.AbstractKeyword),
  );
}

export function checkPackDtsContracts(
  c: Context,
  lang: Language,
  spec: NonNullable<Pack["dtsContracts"]>,
  source: DtsSource,
) {
  const catalog = new DtsCatalog(source, c.consumer);
  const allowed = new Set(spec.packages);
  type Candidate = {
    key: string;
    cls: ts.ClassDeclaration;
    typeExpr: ts.ExpressionWithTypeArguments;
    origin: string;
  };
  const candidates: Candidate[] = [];
  for (const sf of lang.sources) {
    walk(sf, (node) => {
      lang.tick();
      if (!ts.isClassDeclaration(node)) return;
      for (const clause of node.heritageClauses ?? []) {
        if (clause.token !== ts.SyntaxKind.ImplementsKeyword) continue;
        for (const expr of clause.types) {
          const orig = lang.origin(unbox(expr.expression), true);
          if (!orig) continue;
          const pkg = orig.slice(0, orig.indexOf("#"));
          if (!allowed.has(pkg)) continue;
          const key = JSON.stringify([
            "dtsContract",
            relative(expr),
            expr.getStart(),
            orig,
          ]);
          c.plan.expect(key, [spec.rule]);
          candidates.push({ key, cls: node, typeExpr: expr, origin: orig });
        }
      }
    });
  }

  c.plan.declare([spec.rule]);
  const domainName = "dts contracts";
  c.plan.domain(
    domainName,
    candidates.map((x) => x.key),
  );

  const planned = candidates.map(({ key, cls, typeExpr, origin }) => () => {
    c.plan.scanned(domainName, key);
    const p = place(typeExpr);
    const scoped = c.candidate(key).partition(p.file, spec.rule.id);
    if (isAbstractClass(cls)) {
      scoped.inapplicable(spec.rule, p);
      return;
    }
    const contract = catalog.getInterface(origin);
    if (!contract) {
      scoped.gap(`No installed .d.ts contract found for ${origin}`, p, [
        spec.rule.id,
      ]);
      scoped.check(spec.rule, key, p, false, spec.rule.requirement ?? "");
      return;
    }
    if (!contract.requiredMethods.length) {
      scoped.inapplicable(spec.rule, p);
      return;
    }
    const { members, hasExternalBase } = collectImplementedMembers(lang, cls);
    const missing = contract.requiredMethods.filter((m) => !members.has(m));
    const subject = JSON.stringify([cls.name?.text ?? relative(cls), origin]);
    if (missing.length && hasExternalBase) {
      scoped.gap(
        `Cannot verify ${origin} on ${cls.name?.text ?? relative(cls)} with external base class`,
        p,
        [spec.rule.id],
      );
      scoped.check(spec.rule, subject, p, false, spec.rule.requirement ?? "");
      return;
    }
    if (missing.length) {
      scoped.check(
        spec.rule,
        subject,
        p,
        true,
        `${cls.name?.text ?? "Class"} implements ${contract.name} (${origin}) but is missing required method(s): ${missing.join(", ")}`,
      );
    } else {
      scoped.check(spec.rule, subject, p, false, spec.rule.requirement ?? "");
    }
  });

  evaluateCandidates(planned);
}

export function scanConsumerDtsContracts(
  lang: Language,
  consumer: string,
  policy: Policy | undefined,
  source: DtsSource,
): { findings: DtsFinding[]; excludedMethods: Record<string, string[]> } {
  const enforce = policy?.standards?.dtsContracts ?? "off";
  const catalog = new DtsCatalog(source, consumer);
  const findings: DtsFinding[] = [];
  const excludedMethods: Record<string, string[]> = {};

  for (const sf of lang.sources) {
    walk(sf, (node) => {
      lang.tick();
      if (!ts.isClassDeclaration(node) || !node.name) return;
      const file = relative(node);
      const classKey = `${file}#${node.name.text}`;
      const excluded = new Set<string>();
      const abs = isAbstractClass(node);
      const implInfo =
        enforce !== "off" && !abs ? collectImplementedMembers(lang, node) : undefined;

      for (const clause of node.heritageClauses ?? []) {
        if (clause.token !== ts.SyntaxKind.ImplementsKeyword) continue;
        for (const expr of clause.types) {
          const origin = lang.origin(unbox(expr.expression), true);
          if (!origin) continue;
          const contract = catalog.getInterface(origin);
          if (!contract) continue;
          for (const m of contract.requiredMethods) excluded.add(m);
          for (const m of contract.optionalMethods) excluded.add(m);

          if (
            enforce !== "off" &&
            !abs &&
            implInfo &&
            !implInfo.hasExternalBase &&
            contract.requiredMethods.length
          ) {
            const missing = contract.requiredMethods.filter(
              (m) => !implInfo.members.has(m),
            );
            if (missing.length) {
              const p = place(expr);
              const pkg = origin.slice(0, origin.indexOf("#"));
              findings.push({
                rule: "POLICY-DTS-001",
                enforce,
                consumer,
                file: p.file,
                line: p.line,
                container: node.name.text,
                iface: contract.name,
                pkg,
                missing,
                message: `${node.name.text} implements ${contract.name} from ${pkg} (.d.ts) but is missing required method(s): ${missing.join(", ")}.`,
              });
            }
          }
        }
      }
      if (excluded.size) {
        excludedMethods[classKey] = [...excluded].sort();
      }
    });
  }

  return { findings, excludedMethods };
}

export function diffDtsFindings(
  before: readonly DtsFinding[],
  after: readonly DtsFinding[],
): DtsFinding[] {
  const counts = new Map<string, number>();
  const key = (f: DtsFinding) =>
    JSON.stringify([f.consumer, f.file, f.container, f.iface, f.missing]);
  for (const f of before) counts.set(key(f), (counts.get(key(f)) ?? 0) + 1);
  const added: DtsFinding[] = [];
  for (const f of after) {
    const k = key(f);
    const n = counts.get(k) ?? 0;
    if (n > 0) counts.set(k, n - 1);
    else added.push(f);
  }
  return added;
}
