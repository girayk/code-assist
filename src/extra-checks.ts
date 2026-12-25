import path from "node:path";
import ignore from "ignore";
import ts from "typescript";
import { Files, Language, place, relative, unbox, walk } from "./language";
import type { Context } from "./model";
import type { Pack } from "./pack";

function stripConsumer(consumer: string, file: string): string {
  if (!consumer) return file;
  return file.startsWith(consumer + "/") ? file.slice(consumer.length + 1) : file;
}

function matchesGlobs(rel: string, globs: readonly string[]): boolean {
  const clean = rel.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!clean) return false;
  return ignore().add([...globs]).ignores(clean);
}

function collectGitignoreRules(files: Files, consumer: string): {
  lines: string[];
  siteFile: string;
} {
  const dirs: string[] = [""];
  if (consumer) {
    const parts = consumer.split("/");
    let cur = "";
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      dirs.push(cur);
    }
  }
  const lines: string[] = [];
  let siteFile = consumer ? `${consumer}/package.json` : "package.json";
  for (const dir of dirs) {
    const rel = dir ? `${dir}/.gitignore` : ".gitignore";
    if (Object.hasOwn(files, rel)) {
      siteFile = rel;
      lines.push(files[rel]);
    }
  }
  return { lines, siteFile };
}

export function checkIgnoredFiles(
  c: Context,
  files: Files,
  consumer: string,
  paths: readonly string[],
  specs: NonNullable<Pack["ignoredChecks"]>,
): void {
  c.plan.declare(specs.map((s) => s.rule));
  const domain = "ignored checks";
  c.plan.domain(
    domain,
    specs.map((s, i) => `${i}:${s.rule.id}`),
  );
  const { lines, siteFile } = collectGitignoreRules(files, consumer);
  const matcher = ignore().add(lines.join("\n"));
  const consumerRels = paths.map((f) => stripConsumer(consumer, f));

  for (const [index, spec] of specs.entries()) {
    const candKey = `${index}:${spec.rule.id}`;
    const cand = c.candidate(candKey);
    c.plan.expect(candKey, [spec.rule]);
    c.plan.scanned(domain, candKey);

    if (
      spec.whenFiles &&
      !consumerRels.some((r) => matchesGlobs(r, spec.whenFiles!))
    ) {
      cand.inapplicable(spec.rule, { file: siteFile, line: 1 });
      continue;
    }

    const uncovered: string[] = [];
    for (const pat of spec.patterns) {
      const probe = pat.endsWith("/")
        ? pat + "__probe__"
        : pat.replace(/\*/g, "sample");
      const cleanProbe = probe.replace(/^\/+/, "");
      if (!matcher.ignores(cleanProbe)) uncovered.push(pat);
    }
    cand.check(
      spec.rule,
      JSON.stringify([consumer, spec.rule.id, ...uncovered]),
      { file: siteFile, line: 1 },
      uncovered.length > 0,
      `Non-code pattern(s) not ignored by .gitignore: ${uncovered.join(", ")}`,
    );
  }
}

function resolveRelativeImport(
  fromFile: string,
  specifier: string,
  allFiles: ReadonlySet<string>,
): string | undefined {
  if (!specifier.startsWith(".")) return undefined;
  const baseDir = path.posix.dirname(fromFile);
  const joined = path.posix.normalize(
    baseDir === "." ? specifier : path.posix.join(baseDir, specifier),
  );
  const withoutJsExt = joined.replace(/\.[cm]?js$/i, "");
  const candidates = [
    joined,
    withoutJsExt + ".ts",
    withoutJsExt + ".tsx",
    withoutJsExt + ".mts",
    withoutJsExt + ".cts",
    withoutJsExt + ".js",
    withoutJsExt + ".jsx",
    withoutJsExt + ".mjs",
    withoutJsExt + ".cjs",
    joined + "/index.ts",
    joined + "/index.tsx",
    joined + "/index.js",
    joined + "/index.mjs",
  ];
  return candidates.find((cand) => allFiles.has(cand));
}

function memberChainText(expr: ts.Expression): string | undefined {
  const cur = unbox(expr);
  if (ts.isIdentifier(cur)) return cur.text;
  if (ts.isMetaProperty(cur)) {
    return cur.keywordToken === ts.SyntaxKind.ImportKeyword
      ? `import.${cur.name.text}`
      : undefined;
  }
  if (ts.isPropertyAccessExpression(cur)) {
    const left = memberChainText(cur.expression);
    return left ? `${left}.${cur.name.text}` : undefined;
  }
  return undefined;
}

function collectDeclaredKeysFromFile(
  file: string,
  content: string,
  lang: Language,
): Set<string> {
  const keys = new Set<string>();
  const lower = file.toLowerCase();
  if (lower.endsWith(".json")) {
    try {
      const parsed = JSON.parse(content);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const k of Object.keys(parsed)) keys.add(k);
        if (
          parsed.properties &&
          typeof parsed.properties === "object" &&
          !Array.isArray(parsed.properties)
        ) {
          for (const k of Object.keys(parsed.properties)) keys.add(k);
        }
      }
    } catch {}
    return keys;
  }
  if (/\.([cm]?[jt]s|[jt]sx)$/i.test(lower)) {
    const sf =
      lang.sources.find((s) => relative(s) === file) ??
      ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
    walk(sf, (node) => {
      if (
        (ts.isPropertySignature(node) ||
          ts.isPropertyAssignment(node) ||
          ts.isPropertyDeclaration(node)) &&
        (ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name))
      ) {
        keys.add(node.name.text);
      } else if (ts.isShorthandPropertyAssignment(node)) {
        keys.add(node.name.text);
      }
    });
    return keys;
  }
  // Key-value template file (e.g. env.template / env.example)
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*(?:=|:|$)/.exec(line);
    if (m) keys.add(m[1]);
  }
  return keys;
}

export function checkDeclarations(
  c: Context,
  lang: Language,
  files: Files,
  consumer: string,
  paths: readonly string[],
  specs: NonNullable<Pack["declarations"]>,
): void {
  c.plan.declare(specs.map((s) => s.rule));
  const domain = "declaration sources";
  const allFileSet = new Set(paths);
  c.plan.domain(domain, [...paths]);
  for (const p of paths) c.plan.scanned(domain, p);

  for (const [specIndex, spec] of specs.entries()) {
    if (spec.kind === "listed") {
      const regRel = consumer
        ? `${consumer}/${spec.registryFile.replace(/^\/+/, "")}`
        : spec.registryFile.replace(/^\/+/, "");
      const matchedFiles = paths.filter((f) => {
        if (f === regRel) return false;
        const local = stripConsumer(consumer, f);
        if (!matchesGlobs(local, spec.match)) return false;
        if (spec.notIn && matchesGlobs(local, spec.notIn)) return false;
        return true;
      });
      if (!matchedFiles.length) continue;

      if (spec.mode === "jsonArray") {
        const regText = files[regRel];
        let entries: string[] | undefined;
        let unreadable = false;
        if (regText !== undefined) {
          try {
            const parsed = JSON.parse(regText);
            const arr = spec.jsonField ? parsed?.[spec.jsonField] : undefined;
            if (Array.isArray(arr)) {
              entries = arr.filter((x): x is string => typeof x === "string");
            } else if (arr !== undefined) {
              unreadable = true;
            }
          } catch {
            unreadable = true;
          }
        }
        for (const targetFile of matchedFiles) {
          const candKey = `listed:${specIndex}:${targetFile}`;
          const cand = c.candidate(candKey);
          c.plan.expect(candKey, [spec.rule]);
          if (unreadable) {
            cand.gap(
              `Unable to read JSON array "${spec.jsonField}" in ${regRel}`,
              { file: regRel, line: 1 },
              [spec.rule.id],
            );
            cand.check(spec.rule, targetFile, { file: targetFile, line: 1 }, false, "");
            continue;
          }
          const local = stripConsumer(consumer, targetFile);
          const listed = Boolean(
            entries?.some((entry) => {
              const norm = entry.replace(/^\.\//, "").replace(/\/+$/, "");
              return local === norm || local.startsWith(norm + "/");
            }),
          );
          cand.check(
            spec.rule,
            JSON.stringify([spec.rule.id, targetFile, regRel]),
            { file: targetFile, line: 1 },
            !listed,
            `${targetFile} is not listed in ${regRel} (${spec.jsonField})`,
            regText !== undefined ? [{ file: regRel, line: 1 }] : [],
          );
        }
        continue;
      }

      // mode === "barrel"
      const imported = new Set<string>();
      let dynamicImport = false;
      const sf = lang.sources.find((s) => relative(s) === regRel);
      if (sf) {
        walk(sf, (node) => {
          lang.tick();
          if (
            (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
            node.moduleSpecifier &&
            ts.isStringLiteralLike(node.moduleSpecifier)
          ) {
            const resolved = resolveRelativeImport(
              regRel,
              node.moduleSpecifier.text,
              allFileSet,
            );
            if (resolved) imported.add(resolved);
          } else if (
            ts.isCallExpression(node) &&
            (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
              (ts.isIdentifier(node.expression) &&
                node.expression.text === "require"))
          ) {
            const first = node.arguments[0];
            if (first && ts.isStringLiteralLike(unbox(first))) {
              const resolved = resolveRelativeImport(
                regRel,
                (unbox(first) as ts.StringLiteralLike).text,
                allFileSet,
              );
              if (resolved) imported.add(resolved);
            } else {
              dynamicImport = true;
            }
          }
        });
      }

      for (const targetFile of matchedFiles) {
        const candKey = `listed:${specIndex}:${targetFile}`;
        const cand = c.candidate(candKey);
        c.plan.expect(candKey, [spec.rule]);
        if (!imported.has(targetFile) && dynamicImport) {
          cand.gap(
            `Dynamic import in ${regRel} prevents verifying listing of ${targetFile}`,
            { file: regRel, line: 1 },
            [spec.rule.id],
          );
          cand.check(spec.rule, targetFile, { file: targetFile, line: 1 }, false, "");
          continue;
        }
        cand.check(
          spec.rule,
          JSON.stringify([spec.rule.id, targetFile, regRel]),
          { file: targetFile, line: 1 },
          !imported.has(targetFile),
          `${targetFile} is not imported or re-exported in ${regRel}`,
          sf ? [{ file: regRel, line: 1 }] : [],
        );
      }
    } else if (spec.kind === "declared") {
      const prefixSet = new Set(spec.memberPrefixes);
      const excludeSet = new Set(spec.excludeKeys ?? []);
      const keyRegex = spec.keyPattern ? new RegExp(spec.keyPattern) : undefined;

      const declFiles = paths.filter((f) =>
        matchesGlobs(stripConsumer(consumer, f), spec.declaredIn),
      );
      const declFileSet = new Set(declFiles);
      const declaredKeys = new Set<string>();
      for (const df of declFiles) {
        const content = files[df];
        if (content === undefined) continue;
        for (const k of collectDeclaredKeysFromFile(df, content, lang)) {
          declaredKeys.add(k);
        }
      }

      let refSeq = 0;
      for (const sf of lang.sources) {
        const file = relative(sf);
        if (declFileSet.has(file)) continue;
        const local = stripConsumer(consumer, file);
        if (spec.notIn && matchesGlobs(local, spec.notIn)) continue;

        walk(sf, (node) => {
          lang.tick();
          if (ts.isPropertyAccessExpression(node)) {
            const left = memberChainText(node.expression);
            if (!left || !prefixSet.has(left)) return;
            const key = node.name.text;
            if (excludeSet.has(key)) return;
            if (keyRegex && !keyRegex.test(key)) return;
            const p = place(node);
            const candKey = `declared:${specIndex}:${file}:${p.line}:${key}:${++refSeq}`;
            const cand = c.candidate(candKey);
            c.plan.expect(candKey, [spec.rule]);
            cand.check(
              spec.rule,
              JSON.stringify([spec.rule.id, file, left, key]),
              p,
              !declaredKeys.has(key),
              `${left}.${key} is not declared in [${spec.declaredIn.join(", ")}]`,
              declFiles[0] ? [{ file: declFiles[0], line: 1 }] : [],
            );
          } else if (ts.isElementAccessExpression(node)) {
            const left = memberChainText(node.expression);
            if (!left || !prefixSet.has(left)) return;
            const arg = node.argumentExpression
              ? unbox(node.argumentExpression)
              : undefined;
            const p = place(node);
            if (arg && ts.isStringLiteralLike(arg)) {
              const key = arg.text;
              if (excludeSet.has(key)) return;
              if (keyRegex && !keyRegex.test(key)) return;
              const candKey = `declared:${specIndex}:${file}:${p.line}:${key}:${++refSeq}`;
              const cand = c.candidate(candKey);
              c.plan.expect(candKey, [spec.rule]);
              cand.check(
                spec.rule,
                JSON.stringify([spec.rule.id, file, left, key]),
                p,
                !declaredKeys.has(key),
                `${left}["${key}"] is not declared in [${spec.declaredIn.join(", ")}]`,
                declFiles[0] ? [{ file: declFiles[0], line: 1 }] : [],
              );
            } else {
              const candKey = `declared-dyn:${specIndex}:${file}:${p.line}:${++refSeq}`;
              const cand = c.candidate(candKey);
              c.plan.expect(candKey, [spec.rule]);
              cand.gap(
                `Dynamic key access on ${left}[...] cannot be checked against declarations`,
                p,
                [spec.rule.id],
              );
              cand.check(spec.rule, `${file}:${left}:dynamic`, p, false, "");
            }
          }
        });
      }
    }
  }
}
