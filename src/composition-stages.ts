import ts from "typescript";
import { Language, Place, place, unbox } from "./language";
import type {
  CompositionDecoratorMatcher,
  CompositionOrigin,
  CompositionStageMatcher,
} from "./composition-schema";

type CompiledStageMatcher = {
  tag: string;
  origins: { from: string; name: string }[];
  names: Set<string>;
  regex?: RegExp;
  decorators: CompositionDecoratorMatcher[];
};

function compileStages(
  matchers: readonly CompositionStageMatcher[],
): CompiledStageMatcher[] {
  return matchers.map((m) => {
    let regex: RegExp | undefined;
    if (m.namePattern) {
      try {
        regex = new RegExp(m.namePattern);
      } catch {
        throw Error("Invalid stage namePattern regex: " + m.namePattern);
      }
    }
    return {
      tag: m.tag,
      origins: m.origins ?? [],
      names: new Set(m.names ?? []),
      regex,
      decorators: m.decorators ?? [],
    };
  });
}

function matchesOrigin(
  lang: Language,
  expr: ts.Expression,
  target: CompositionOrigin,
): boolean {
  const cur = unbox(expr);
  const dot = target.name.indexOf(".");
  if (dot === -1) {
    return lang.origin(cur) === `${target.from}#${target.name}`;
  }
  const base = target.name.slice(0, dot);
  const member = target.name.slice(dot + 1);
  return (
    ts.isPropertyAccessExpression(cur) &&
    cur.name.text === member &&
    lang.origin(unbox(cur.expression)) === `${target.from}#${base}`
  );
}

function exprLabel(expr: ts.Expression): string {
  const cur = unbox(expr);
  if (ts.isIdentifier(cur)) return cur.text;
  if (ts.isPropertyAccessExpression(cur)) return cur.name.text;
  if (ts.isCallExpression(cur)) return exprLabel(cur.expression);
  if (ts.isNewExpression(cur)) return exprLabel(cur.expression);
  return cur.getText().slice(0, 60);
}

function unwrapConstInit(
  lang: Language,
  expr: ts.Expression,
): ts.Expression {
  let cur = unbox(expr);
  for (let i = 0; i < 8 && ts.isIdentifier(cur); i++) {
    const decl = lang.declaration(cur);
    if (
      !decl ||
      !ts.isVariableDeclaration(decl) ||
      !decl.initializer ||
      !(decl.parent.flags & ts.NodeFlags.Const) ||
      lang.modified(decl)
    ) {
      break;
    }
    cur = unbox(decl.initializer);
  }
  return cur;
}

function classifySingleExpr(
  lang: Language,
  expr: ts.Expression,
  stages: readonly CompiledStageMatcher[],
): { tags: string[]; label: string } {
  const candidates: ts.Expression[] = [];
  const names = new Set<string>();
  const addNode = (node: ts.Expression) => {
    const u = unbox(node);
    candidates.push(u);
    if (ts.isIdentifier(u)) names.add(u.text);
    else if (ts.isPropertyAccessExpression(u)) {
      names.add(u.name.text);
      if (ts.isIdentifier(u.expression)) {
        names.add(`${u.expression.text}.${u.name.text}`);
      }
    }
  };

  let cur = unbox(expr);
  const label = exprLabel(cur);
  for (let hop = 0; hop < 6; hop++) {
    addNode(cur);
    if (ts.isNewExpression(cur) || ts.isCallExpression(cur)) {
      cur = unbox(cur.expression);
      continue;
    }
    if (ts.isIdentifier(cur)) {
      const next = unwrapConstInit(lang, cur);
      if (next !== cur) {
        cur = next;
        continue;
      }
    }
    break;
  }

  const tags: string[] = [];
  for (const matcher of stages) {
    let matched = false;
    if (
      matcher.origins.some((orig) =>
        candidates.some((c) => matchesOrigin(lang, c, orig)),
      )
    ) {
      matched = true;
    }
    if (!matched && matcher.names.size) {
      for (const n of names) {
        if (matcher.names.has(n)) {
          matched = true;
          break;
        }
      }
    }
    if (!matched && matcher.regex) {
      for (const n of names) {
        if (matcher.regex.test(n)) {
          matched = true;
          break;
        }
      }
    }
    if (matched) tags.push(matcher.tag);
  }
  return { tags, label };
}

function expandStageExpressions(
  lang: Language,
  exprs: readonly ts.Expression[],
): { items: ts.Expression[]; unresolved: { site: Place; reason: string }[] } {
  const items: ts.Expression[] = [];
  const unresolved: { site: Place; reason: string }[] = [];
  const visit = (raw: ts.Expression, depth: number) => {
    if (depth > 6) {
      unresolved.push({
        site: place(raw),
        reason: "Stage expression nesting depth exceeded",
      });
      return;
    }
    const cur = unbox(raw);
    if (ts.isSpreadElement(cur)) {
      const target = unwrapConstInit(lang, cur.expression);
      if (ts.isArrayLiteralExpression(target)) {
        for (const el of target.elements) visit(el, depth + 1);
      } else {
        unresolved.push({
          site: place(cur),
          reason: "Dynamic spread in stage registration cannot be statically resolved",
        });
      }
      return;
    }
    if (ts.isArrayLiteralExpression(cur)) {
      for (const el of cur.elements) visit(el, depth + 1);
      return;
    }
    if (ts.isIdentifier(cur)) {
      const init = unwrapConstInit(lang, cur);
      if (ts.isArrayLiteralExpression(init)) {
        for (const el of init.elements) visit(el, depth + 1);
        return;
      }
    }
    items.push(cur);
  };
  for (const e of exprs) visit(e, 0);
  return { items, unresolved };
}

export {
  type CompiledStageMatcher,
  compileStages,
  matchesOrigin,
  exprLabel,
  classifySingleExpr,
  expandStageExpressions,
};
