const { compare, reconcile } = require("../.build/engine");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  files,
  packs,
  report,
  analyze,
  findingKey,
} = require("./decision-fixture.cjs");

function assertStableFindings(mutated, label) {
  const counts = (findings) => {
    const result = new Map();
    for (const finding of findings) {
      const key = findingKey(finding);
      result.set(key, (result.get(key) ?? 0) + 1);
    }
    return result;
  };
  const before = counts(report.findings);
  const after = counts(mutated.findings);
  const keys = [...new Set([...before.keys(), ...after.keys()])].sort();
  const differences = keys.flatMap((key) => {
    const delta = (after.get(key) ?? 0) - (before.get(key) ?? 0);
    return delta === 0
      ? []
      : [`${delta > 0 ? "+" : "-"}${Math.abs(delta)} ${key}`];
  });
  assert.deepEqual(
    differences,
    [],
    `${label} changed findings:\n${differences.join("\n")}`,
  );
}

test("reordering source file keys preserves every finding and its multiplicity", () => {
  const reordered = Object.fromEntries(Object.entries(files).reverse());
  assert.notDeepEqual(
    Object.keys(reordered),
    Object.keys(files),
    "file order mutation was applied",
  );
  assertStableFindings(analyze(reordered, packs), "reordered file map");
});

test("CRLF line endings preserve every finding and its multiplicity", () => {
  const converted = Object.fromEntries(
    Object.entries(files).map(([name, content]) => [
      name,
      content.replace(/\r?\n/g, "\r\n"),
    ]),
  );
  assert.ok(
    Object.entries(files).some(
      ([name, content]) =>
        /\.[cm]?[jt]sx?$/.test(name) && content !== converted[name],
    ),
    "line ending mutation was applied",
  );
  assertStableFindings(analyze(converted, packs), "CRLF line endings");
});

test("renaming a NestFactory import alias preserves every finding and its multiplicity", () => {
  const original = files["rate.ts"];
  const changed = original
    .replace("{NestFactory}", "{NestFactory as NF}")
    .replaceAll("NestFactory.", "NF.");
  assert.notEqual(changed, original, "import alias mutation was applied");
  assert.ok(
    changed.includes("NestFactory as NF") && changed.includes("NF.create"),
    "alias declaration and use were both renamed",
  );
  assertStableFindings(
    analyze({ ...files, "rate.ts": changed }, packs),
    "renamed import alias",
  );
});

test("an unrelated malformed source file does not alter fixture findings", () => {
  const withMalformed = { ...files, "unrelated-broken.ts": "export const = ;" };
  const result = analyze(withMalformed, packs);
  assert.ok(
    result.unknown.some(
      (g) =>
        g.file === "unrelated-broken.ts" && g.reason.startsWith("Syntax error"),
    ),
  );
  assertStableFindings(result, "unrelated malformed file");
});

test("every blocking fixture finding survives loss of release evidence and clears on correction", (t) => {
  const manifests = Object.fromEntries(
    Object.entries(files).filter(([file]) => file.endsWith(".json")),
  );
  // The manifest and CLI document themselves now carry intentional violations.
  const pkg = JSON.parse(manifests["package.json"]);
  pkg.engines.node = ">=20";
  pkg.scripts.test = "vitest run";
  manifests["package.json"] = JSON.stringify(pkg);
  manifests["cli-case/nest-cli.json"] = "{}";
  const clean = analyze(manifests, packs);
  assert.deepEqual(clean.findings, []);
  const keys = (values) => values.map(findingKey).sort();
  const verified = report.findings.filter((f) => !f.unverified);
  const expected = keys(verified.filter((f) => !f.advisory));
  const verifiedAdvice = keys(verified.filter((f) => f.advisory));
  const unverifiedAdvice = keys(report.findings.filter((f) => f.unverified));
  const initial = reconcile(clean, report);
  assert.deepEqual(keys(initial.diff.added), expected);
  assert.deepEqual(
    keys(initial.diff.advisory),
    keys(report.findings.filter((f) => f.advisory)),
  );
  const lost = analyze({ ...files, "package-lock.json": "{}" }, packs);
  assert.equal(lost.bindings.length, 0);
  assert.deepEqual(lost.findings, []);
  const reappeared = compare(lost, report);
  assert.deepEqual(keys(reappeared.uncertain), keys(verified));
  assert.deepEqual(keys(reappeared.advisory), unverifiedAdvice);
  const retry = reconcile(clean, lost, initial.pending, true);
  assert.equal(retry.hidden, expected.length);
  assert.deepEqual(keys(retry.pending), expected);
  const baseline = { ...lost, findings: retry.accepted };
  const restored = reconcile(baseline, report, retry.pending);
  assert.deepEqual(keys(restored.diff.added), expected);
  assert.deepEqual(keys(restored.diff.uncertain), verifiedAdvice);
  assert.deepEqual(keys(restored.diff.advisory), unverifiedAdvice);
  assert.deepEqual(reconcile(baseline, clean, retry.pending, true).pending, []);
  t.diagnostic(
    "Restored " +
      expected.length +
      " pending occurrences across " +
      new Set(initial.pending.map((f) => f.rule)).size +
      " rules",
  );
});

test("named package imports through renamed barrel exports preserve decisions", (t) => {
  const ts = require("typescript");
  const variant = { ...files };
  let changed = 0,
    aliases = 0;
  for (const [name, code] of Object.entries(files)) {
    if (name.includes("/") || !name.endsWith(".ts")) continue;
    const ast = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true);
    const barrel = "./" + name.slice(0, -3) + ".bindings";
    const exports = [];
    let text = code;
    for (const node of [...ast.statements].reverse()) {
      if (
        !ts.isImportDeclaration(node) ||
        !node.moduleSpecifier.text.startsWith("@nestjs/")
      )
        continue;
      const clause = node.importClause;
      if (
        !clause ||
        clause.name ||
        clause.isTypeOnly ||
        !clause.namedBindings ||
        !ts.isNamedImports(clause.namedBindings)
      )
        continue;
      const imports = [];
      for (const item of clause.namedBindings.elements) {
        const renamed = "binding" + aliases++;
        exports.push(
          "export {" +
            (item.propertyName ?? item.name).text +
            " as " +
            renamed +
            "} from " +
            node.moduleSpecifier.getText() +
            ";",
        );
        imports.push(renamed + " as " + item.name.text);
      }
      text =
        text.slice(0, node.getStart()) +
        "import {" +
        imports.join(",") +
        "} from '" +
        barrel +
        "';" +
        text.slice(node.end);
    }
    if (!exports.length) continue;
    changed++;
    variant[barrel.slice(2) + ".ts"] = exports.join("\n");
    variant[name] = text;
  }
  assert.ok(changed > 0 && aliases > changed);
  const result = analyze(variant, packs);
  assertStableFindings(result, "renamed barrel exports");
  t.diagnostic(
    aliases + " renamed imports across " + changed + " source files",
  );
});

test("shared registrations, inherited lists and configuration helpers preserve the full decision set", () => {
  const nest = files["global-visibility.ts"]
    .replace("Module,Global,Inject", "Module,Global,Dependencies,forwardRef")
    .replace(
      "class ReaderBase{constructor(@Inject('port')p?:unknown){}}",
      "@Dependencies('port') class ReaderBase{}",
    )
    .replace(
      "@Module({imports:[Shared,Consumer]})",
      "const shared={module:Shared}; @Module({imports:[forwardRef(()=>shared),Consumer]})",
    );
  const next =
    files["next.config.ts"].replace(
      "export default ",
      "export default (phase, context)=>settings(); function settings(){return ",
    ) + "}";
  assert.match(nest, /@Dependencies\('port'\)/);
  assert.match(nest, /forwardRef\(\(\)=>shared\)/);
  assert.match(next, /=>settings\(\)/);
  const changed = analyze(
    { ...files, "global-visibility.ts": nest, "next.config.ts": next },
    packs,
  );
  assertStableFindings(
    changed,
    "equivalent registration and configuration forms",
  );
  const diff = compare(report, changed);
  assert.deepEqual(diff.added, []);
  assert.deepEqual(diff.advisory, []);
  assert.deepEqual(diff.uncertain, []);
});
