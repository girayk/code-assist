import { z } from "zod";
import { word } from "./pack-vocabulary";

const memberPattern = word.refine(
  (s) =>
    !s.includes("*") ||
    s
      .split(".")
      .every((seg) => seg.length > 0 && (seg === "*" || !seg.includes("*"))) &&
      s.split(".").some((seg) => seg !== "*"),
  "Wildcard member patterns must use '*' as a full segment with at least one literal segment",
);
export function matchMemberPattern(pattern: string, actual: string): boolean {
  if (!pattern.includes("*")) return pattern === actual;
  const pSegs = pattern.split(".");
  const aSegs = actual.split(".");
  function go(pi: number, ai: number): boolean {
    if (pi === pSegs.length) return ai === aSegs.length;
    if (pSegs[pi] === "*") {
      for (let take = 1; ai + take <= aSegs.length; take++) {
        if (go(pi + 1, ai + take)) return true;
      }
      return false;
    }
    return ai < aSegs.length && pSegs[pi] === aSegs[ai] && go(pi + 1, ai + 1);
  }
  return go(0, 0);
}
// Without nesting, a match takes about length^unbounded * 2^optional steps.
// Bound that product instead of trusting a fixed length for every pattern.
export function regexInputLimit(pattern: string): number {
  const bare = pattern
    .replace(/\\.|\[(?:\\.|[^\]\\])*\]|\(\?:/g, "x")
    .replace(/([*+?}])\?/g, "$1");
  const unbounded = bare.match(/[*+]|\{\d+,\d*\}/g)?.length ?? 0;
  const optional = bare.match(/\?/g)?.length ?? 0;
  const anchored = bare.startsWith("^") && !bare.includes("|");
  const exponent = Math.max(1, unbounded + (anchored ? 0 : 1));
  return Math.min(4096, Math.floor((1e8 / 2 ** optional) ** (1 / exponent)));
}
export function isSafeRegexPattern(pattern: string): boolean {
  if (pattern.length === 0 || pattern.length > 256) return false;
  try {
    new RegExp(pattern);
  } catch {
    return false;
  }
  // Reject backreferences, lookarounds, and nested/alternating quantifiers (ReDoS guard).
  let inClass = false;
  let escaped = false;
  let lastWasQuantifier = false;
  let lastClosedGroupRisky = false;
  const groupStack: { risky: boolean }[] = [];
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (escaped) {
      if (!inClass && ((ch >= "1" && ch <= "9") || ch === "k")) return false;
      escaped = false;
      lastWasQuantifier = false;
      lastClosedGroupRisky = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (inClass) {
      if (ch === "]") inClass = false;
      continue;
    }
    if (ch === "[") {
      inClass = true;
      lastWasQuantifier = false;
      lastClosedGroupRisky = false;
      continue;
    }
    if (ch === "(") {
      if (pattern[i + 1] === "?") {
        if (pattern[i + 2] !== ":") return false;
        i += 2;
      }
      groupStack.push({ risky: false });
      lastWasQuantifier = false;
      lastClosedGroupRisky = false;
      continue;
    }
    if (ch === ")") {
      const closed = groupStack.pop();
      const risky = closed?.risky ?? false;
      if (risky && groupStack.length > 0)
        groupStack[groupStack.length - 1].risky = true;
      lastClosedGroupRisky = risky;
      lastWasQuantifier = false;
      continue;
    }
    if (ch === "|") {
      if (groupStack.length > 0) groupStack[groupStack.length - 1].risky = true;
      lastWasQuantifier = false;
      lastClosedGroupRisky = false;
      continue;
    }
    const isRepeatQuantifier = ch === "*" || ch === "+" || ch === "{";
    const isQuestion = ch === "?";
    if (isRepeatQuantifier || isQuestion) {
      if (groupStack.length > 0) groupStack[groupStack.length - 1].risky = true;
    }
    if (isRepeatQuantifier) {
      if (lastWasQuantifier || lastClosedGroupRisky) return false;
      if (ch === "{") {
        const close = pattern.indexOf("}", i + 1);
        if (close === -1) return false;
        i = close;
      }
      lastWasQuantifier = true;
      lastClosedGroupRisky = false;
      continue;
    }
    if (isQuestion) {
      if (lastWasQuantifier) {
        // Lazy modifier (*?, +?, {m,n}?) is safe; reject double-?
        lastWasQuantifier = false;
      } else {
        lastWasQuantifier = true;
      }
      lastClosedGroupRisky = false;
      continue;
    }
    lastWasQuantifier = false;
    lastClosedGroupRisky = false;
  }
  return regexInputLimit(pattern) >= 16;
}
const safeRegexPattern = z
  .string()
  .min(1)
  .max(256)
  .refine(
    isSafeRegexPattern,
    "Invalid or unsafe regex pattern (nested quantifiers, lookarounds, and backreferences are disallowed)",
  );

export { memberPattern, safeRegexPattern };
