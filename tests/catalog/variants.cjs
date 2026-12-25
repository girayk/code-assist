// Writes every catalog program in other ways that mean the same and checks that
// the result stays the same: other import forms, a constant for an argument and
// a type assertion around it. Nothing here names a package or a rule, except
// the programs in UNKNOWN.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} = require("node:worker_threads");
const ts = require("typescript");
const { loadPacks } = require("../../.build/pack");
const { analyze } = require("../../.build/engine");

const catalog = path.resolve(
  process.env.CODE_ASSIST_PACKS ?? ".build/code-assist-packs",
);
// The engine reports a gap for these failing programs and does not block them.
const UNKNOWN = [
  "barrel nestjs.json 105 NEST-DI-002",
  "barrel nestjs.json 110 NEST-DI-003",
  "barrel nextjs.json 115 NEXT-RSC-001",
  "namespace nest-testing.json 3 NEST-TEST-001",
  "namespace nextjs.json 115 NEXT-RSC-001",
  "require nextjs.json 115 NEXT-RSC-001",
];

const walk = (n, visit) => {
  visit(n);
  ts.forEachChild(n, (child) => walk(child, visit));
};
const isRequire = (n) =>
  ts.isIdentifier(n.expression) && n.expression.text === "require";
const calls = (n) =>
  (ts.isCallExpression(n) || ts.isNewExpression(n)) &&
  n.expression.kind !== ts.SyntaxKind.ImportKeyword &&
  !isRequire(n);
const bare = (e) => {
  while (ts.isAsExpression(e) || ts.isParenthesizedExpression(e))
    e = e.expression;
  return e;
};
// The imports of values from a package.
const imports = (sf) =>
  sf.statements.filter(
    (s) =>
      ts.isImportDeclaration(s) &&
      s.importClause &&
      !s.importClause.isTypeOnly &&
      !/^(\.|@\/)/.test(s.moduleSpecifier.text),
  );
const uses = (sf, checker, name) => {
  const symbol = checker.getSymbolAtLocation(name);
  const found = [];
  walk(sf, (n) => {
    if (!ts.isIdentifier(n) || n === name || n.text !== name.text) return;
    if (ts.isImportSpecifier(n.parent)) return;
    const other = ts.isShorthandPropertyAssignment(n.parent)
      ? checker.getShorthandAssignmentValueSymbol(n.parent)
      : ts.isExportSpecifier(n.parent)
        ? checker.getExportSpecifierLocalTargetSymbol(n.parent)
        : checker.getSymbolAtLocation(n);
    if (other === symbol) found.push(n);
  });
  return found;
};
function rename(n, to, replace) {
  if (ts.isShorthandPropertyAssignment(n.parent))
    replace(n, n.text + ": " + to);
  else if (ts.isExportSpecifier(n.parent))
    replace(n, to + (n.parent.propertyName ? "" : " as " + n.text));
  else replace(n, to);
}
const original = (e) => (e.propertyName ?? e.name).text;
// A value that reads nothing and calls nothing.
function plain(e) {
  const literal =
    ts.isObjectLiteralExpression(e) ||
    ts.isArrayLiteralExpression(e) ||
    ts.isStringLiteral(e) ||
    ts.isNumericLiteral(e) ||
    e.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isIdentifier(e) && e.text === "undefined");
  let ok = literal;
  walk(e, (n) => {
    const key = ts.isPropertyAssignment(n.parent) && n.parent.name === n;
    if (
      (ts.isIdentifier(n) && !key && n.text !== "undefined") ||
      ts.isFunctionLike(n) ||
      ts.isSpreadElement(n) ||
      ts.isSpreadAssignment(n) ||
      calls(n) ||
      n.kind === ts.SyntaxKind.ThisKeyword ||
      ts.isAwaitExpression(n)
    )
      ok = false;
  });
  return ok;
}

const VARIANTS = {
  // import { a as ownA } from "x"
  alias(sf, checker, { replace }) {
    for (const s of imports(sf)) {
      const named = s.importClause.namedBindings;
      if (!named || !ts.isNamedImports(named)) continue;
      for (const e of named.elements) {
        if (e.isTypeOnly) continue;
        const at = uses(sf, checker, e.name);
        const to = (/^[A-Z]/.test(e.name.text) ? "Own" : "own") + e.name.text;
        replace(e, original(e) + " as " + to);
        for (const n of at) rename(n, to, replace);
      }
    }
  },
  // import * as Lib from "x"
  namespace(sf, checker, { replace }) {
    for (const [i, s] of imports(sf).entries()) {
      const { name, namedBindings: named } = s.importClause;
      if (name || !named || !ts.isNamedImports(named)) continue;
      const all = named.elements.map((e) => [e, uses(sf, checker, e.name)]);
      if (all.some(([, at]) => at.some((n) => ts.isExportSpecifier(n.parent))))
        continue;
      replace(s.importClause, "* as Lib" + i);
      for (const [e, at] of all)
        for (const n of at) rename(n, "Lib" + i + "." + original(e), replace);
    }
  },
  // export { a } from "x" in a file of the project
  barrel(sf, _, { replace, add }) {
    for (const [i, s] of imports(sf).entries()) {
      const { name, namedBindings: named } = s.importClause;
      if (named && !ts.isNamedImports(named)) continue;
      const names = new Set([
        ...(name ? ["default"] : []),
        ...(named?.elements.map(original) ?? []),
      ]);
      const file =
        "barrel-" + path.basename(sf.fileName).replace(/\W/g, "-") + i;
      add(
        file + ".ts",
        "export { " +
          [...names].join(", ") +
          ' } from "' +
          s.moduleSpecifier.text +
          '";\n',
      );
      replace(s.moduleSpecifier, '"./' + file + '"');
    }
  },
  // const { a } = require("x")
  require(sf, checker, { replace }) {
    for (const s of imports(sf)) {
      const { name, namedBindings: named } = s.importClause;
      if (name || !named || !ts.isNamedImports(named)) continue;
      // A constant is not a type.
      const typed = (e) =>
        e.isTypeOnly ||
        uses(sf, checker, e.name).some((n) => ts.isTypeReferenceNode(n.parent));
      if (named.elements.some(typed)) continue;
      const parts = named.elements.map((e) =>
        e.propertyName ? e.propertyName.text + ": " + e.name.text : e.name.text,
      );
      replace(
        s,
        "const { " +
          parts.join(", ") +
          ' } = require("' +
          s.moduleSpecifier.text +
          '");',
      );
    }
  },
  // const given = { a: 1 }; call(given)
  constant(sf, _, { replace, insert }) {
    let declared = "";
    let count = 0;
    const visit = (n) => {
      if (!calls(n)) return ts.forEachChild(n, visit);
      visit(n.expression);
      for (const arg of n.arguments ?? []) {
        if (!plain(bare(arg))) {
          visit(arg);
          continue;
        }
        const name = "given" + count++;
        declared += "const " + name + " = " + arg.getText(sf) + ";\n";
        replace(arg, name);
      }
    };
    visit(sf);
    if (!count) return;
    const first = sf.statements.findLast(
      (s) =>
        ts.isImportDeclaration(s) ||
        (ts.isExpressionStatement(s) && ts.isStringLiteral(s.expression)),
    );
    insert(first?.end ?? 0, (first ? "\n" : "") + declared);
  },
  // call({ a: 1 } as any)
  cast(sf, _, { insert }) {
    if (/js$/.test(sf.fileName)) return;
    walk(sf, (n) => {
      if (!calls(n)) return;
      for (const arg of n.arguments ?? [])
        if (
          ts.isObjectLiteralExpression(arg) ||
          ts.isStringLiteral(arg) ||
          ts.isArrayLiteralExpression(arg)
        ) {
          insert(arg.getStart(sf), "(");
          insert(arg.end, ") as any");
        }
    });
  },
};

function rewrite(files, variant) {
  const result = { ...files };
  let changed = false;
  for (const [file, text] of Object.entries(files)) {
    if (!/\.[cm]?[jt]sx?$/.test(file) || file.endsWith(".d.ts")) continue;
    const name = "/x/" + file;
    const sf = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
    const options = {
      noLib: true,
      noResolve: true,
      allowJs: true,
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.Preserve,
    };
    const checker = ts
      .createProgram([name], options, {
        ...ts.createCompilerHost(options),
        getSourceFile: (f) => (f === name ? sf : undefined),
        fileExists: (f) => f === name,
        readFile: () => undefined,
      })
      .getTypeChecker();
    const edits = [];
    variant(sf, checker, {
      replace: (n, to) => edits.push([n.getStart(sf), n.end, to]),
      insert: (at, to) => edits.push([at, at, to]),
      add: (added, content) => {
        result[path.posix.join(path.posix.dirname(file), added)] = content;
      },
    });
    if (!edits.length) continue;
    changed = true;
    result[file] = edits
      .sort((a, b) => b[0] - a[0] || b[1] - a[1])
      .reduce(
        (code, [from, to, value]) =>
          code.slice(0, from) + value + code.slice(to),
        text,
      );
  }
  return changed && result;
}

function run({ part, parts }) {
  const packs = loadPacks(catalog);
  const dependencies = Object.assign(
    {},
    ...packs.map((p) => p.requires),
    ...packs.map((p) => ({ [p.dependency]: p.version })),
  );
  const project = {
    "package.json": JSON.stringify({
      name: "case",
      type: "module",
      dependencies,
    }),
    "package-lock.json": JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": { dependencies },
        ...Object.fromEntries(
          Object.entries(dependencies).map(([name, version]) => [
            "node_modules/" + name,
            { version },
          ]),
        ),
      },
    }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
        module: "esnext",
        moduleResolution: "bundler",
        target: "es2022",
        jsx: "react-jsx",
        strict: true,
      },
    }),
  };
  const counts = { failing: 0, working: 0 };
  const missed = [];
  const wrong = [];
  let index = 0;
  for (const file of fs.readdirSync(path.join(catalog, "tests")).sort())
    for (const [i, item] of JSON.parse(
      fs.readFileSync(path.join(catalog, "tests", file), "utf8"),
    ).entries()) {
      // Cases with `reports` or a policy have their own test in cases.cjs.
      if (index++ % parts !== part || !("blocks" in item)) continue;
      if (item.rule.startsWith("POLICY-")) continue;
      const files = Object.fromEntries(
        Object.entries(item.files).map(([f, lines]) => [
          f,
          lines.join("\n") + "\n",
        ]),
      );
      for (const [name, variant] of Object.entries(VARIANTS)) {
        const written = rewrite(files, variant);
        if (!written) continue;
        const { findings, unknown } = analyze(
          { ...project, ...written },
          packs,
        );
        const blocked = findings.filter((f) => !f.advisory);
        const label = [name, file, i, item.rule].join(" ");
        assert(
          !unknown.some((u) => u.reason.startsWith("Syntax")),
          label + " is not valid code",
        );
        counts[item.blocks ? "failing" : "working"]++;
        if (item.blocks && !blocked.some((f) => f.rule === item.rule))
          missed.push(label);
        if (!item.blocks && blocked.length)
          wrong.push(label + " reports " + blocked[0].rule);
      }
    }
  return { counts, missed, wrong };
}

if (!isMainThread) parentPort.postMessage(run(workerData));
else
  test("the result does not depend on how a program is written", async (t) => {
    const parts = Math.max(1, Math.min(8, os.availableParallelism()));
    const results = await Promise.all(
      Array.from(
        { length: parts },
        (_, part) =>
          new Promise((resolve, reject) => {
            const worker = new Worker(__filename, {
              workerData: { part, parts },
            });
            worker.once("message", resolve).once("error", reject);
          }),
      ),
    );
    const sum = (key) => results.reduce((n, r) => n + r.counts[key], 0);
    t.diagnostic(
      sum("failing") + " failing and " + sum("working") + " working programs",
    );
    assert(sum("failing") && sum("working"));
    assert.deepEqual(
      results.flatMap((r) => r.wrong),
      [],
    );
    assert.deepEqual(results.flatMap((r) => r.missed).sort(), UNKNOWN);
  });
