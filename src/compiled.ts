import ts from "typescript";
import type { Files } from "./language";
import { largeText, longLines, sourceFile } from "./model";
// Written code rarely goes below 60 levels. A large bundle that is not minified
// goes into the hundreds and can overflow the stack of the compiler.
// Any result up to `enough` means the same to the caller.
function nesting(text: string, enough: number) {
  // An old type assertion looks like an open tag in one mode, and a tag like an
  // assertion in the other.
  const depth = (kind: ts.ScriptKind) => {
    let deepest = 0;
    let file: ts.SourceFile;
    try {
      file = ts.createSourceFile("x.tsx", text, 99, false, kind);
    } catch (e) {
      if (e instanceof RangeError) return Infinity;
      throw e;
    }
    const open: [ts.Node, number][] = [[file, 0]];
    for (let next = open.pop(); next; next = open.pop()) {
      const [node, depth] = next;
      deepest = Math.max(deepest, depth);
      ts.forEachChild(node, (child) => void open.push([child, depth + 1]));
    }
    return deepest;
  };
  const first = depth(ts.ScriptKind.TS);
  return first <= enough ? first : Math.min(first, depth(ts.ScriptKind.TSX));
}
export function deepest(files: Files, names: readonly string[]) {
  let found: string | undefined;
  let most = 100;
  for (const file of names) {
    if (!sourceFile(file) || (files[file]?.length ?? 0) < 1000) continue;
    const depth = nesting(files[file], most);
    if (depth > most) [found, most] = [file, depth];
  }
  return found;
}
const opening = new Set([
  ts.SyntaxKind.OpenBraceToken,
  ts.SyntaxKind.OpenParenToken,
  ts.SyntaxKind.OpenBracketToken,
]);
const closing = new Set([
  ts.SyntaxKind.CloseBraceToken,
  ts.SyntaxKind.CloseParenToken,
  ts.SyntaxKind.CloseBracketToken,
]);
// Bundler output and binary data (an MPEG segment is also `.ts`). Nobody edits
// them, and one bundle can cost more than the rest of the project together.
// Text that does not run must not decide this: a long comment, a long string or
// a NUL character is possible in a written file, which is always checked.
export const compiledText = (text: string) => {
  // The bytes are no text. The compiler stops at the same place and rejects the
  // file, so nothing of it can run.
  if (text.includes("\uFFFD")) {
    const kind = ts.ScriptKind.TSX;
    const sf = ts.createSourceFile("x.tsx", text, 99, false, kind);
    const errors = (sf as unknown as { parseDiagnostics: ts.Diagnostic[] })
      .parseDiagnostics;
    if (errors.some((x) => x.code === 1490)) return true;
  }
  if (!longLines(text) && !largeText(text)) return false;
  const lines = text.split("\n");
  // Count the code on long lines and on lines that a person writes.
  const scanner = ts.createScanner(99, true, ts.LanguageVariant.JSX, text);
  let line = 0,
    end = lines[0].length,
    depth = 0,
    long = 0,
    short = 0;
  while (scanner.scan() !== ts.SyntaxKind.EndOfFileToken) {
    while (scanner.getTokenStart() > end) end += lines[++line].length + 1;
    const token = scanner.getToken();
    if (opening.has(token)) depth++;
    else if (closing.has(token)) depth--;
    if (lines[line].length > 1000) long++;
    else {
      short++;
      // Bundles have no module statements on their own line. A wrapper function
      // of a bundle can name them.
      if (
        token === ts.SyntaxKind.ImportKeyword ||
        token === ts.SyntaxKind.ExportKeyword ||
        (depth === 0 &&
          (token === ts.SyntaxKind.RequireKeyword ||
            token === ts.SyntaxKind.ModuleKeyword))
      )
        return false;
    }
  }
  return long > short || (largeText(text) && nesting(text, 299) >= 300);
};
