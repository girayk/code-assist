// Differential probes. Only the synthetic sources below are compiled and booted.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const ts = require("typescript");
const { analyze, compare } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");

const root = path.resolve(__dirname, "..");
const framework = path.join(root, "tests/framework");
const modules = path.join(framework, "node_modules");
const lock = require("../tests/framework/package-lock.json");
const fixture = require("../tests/framework/package.json");
const packs = loadPacks(path.join(root, "packs")).filter(
  (p) => p.name === "nestjs",
);
const release = "12.7.2";
assert.equal(packs.length, 1);
for (const name of ["@nestjs/common", "@nestjs/core", "reflect-metadata"]) {
  const version = fixture.dependencies[name];
  if (name.startsWith("@nestjs/")) assert.equal(version, release);
  assert.equal(lock.packages["node_modules/" + name].version, version);
  assert.equal(
    require(path.join(modules, name, "package.json")).version,
    version,
  );
}
const config = JSON.stringify({
  compilerOptions: {
    target: "ES2022",
    module: "NodeNext",
    experimentalDecorators: true,
    emitDecoratorMetadata: true,
    strict: true,
    skipLibCheck: true,
    types: [],
  },
});
const baseFiles = {
  "package.json": JSON.stringify({ ...fixture, type: "module" }),
  "package-lock.json": JSON.stringify(lock),
  "tsconfig.json": config,
};
const boot = (declarations, members, observation) => `import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Module } from '@nestjs/common';
${declarations}
@Module({${members}})
class Entry {}
const context = NestFactory.createApplicationContext(Entry, {logger: false, abortOnError: false});
export const ready = context.then(async app => {
  try { return ${observation}; } finally { await app.close(); }
});
ready.catch(() => {});`;

function metadata({
  importForm,
  type = "Gauge",
  decorator = "",
  members = "Gauge",
  dependenciesDecorator = "",
  takesParameter = true,
}) {
  const body = takesParameter
    ? `constructor(${decorator} readonly item: ${type}) {}`
    : "readonly item = {reading: 'no parameters'};";
  return {
    "gauge.ts": "export class Gauge { readonly reading: string = 'gauge'; }",
    "reader.ts": `import { Dependencies, Inject, Injectable } from '@nestjs/common';
${importForm} from './gauge.js';
${dependenciesDecorator}
@Injectable()
export class Reader { readonly reading: string = 'reader'; ${body} }
const slot = Reflect.getMetadata('design:paramtypes', Reader)?.[0];
export const reflected = typeof slot === 'string' ? slot : slot?.name;`,
    "main.ts": boot(
      `import { Gauge } from './gauge.js';
import { Reader } from './reader.js';
export { reflected } from './reader.js';
const replacement: Reader = { reading: 'replacement', get item() { return this; } };`,
      `providers:[Reader,${members}]`,
      "app.get(Reader).item.reading",
    ),
  };
}
const named = "import { Gauge }";
const erased = "import type { Gauge }";
const qualified = {
  importForm: "import type * as Sensors",
  type: "Sensors.Gauge",
};
const label = (key, value) => `{provide:${key},useValue:{reading:'${value}'}}`;
const port = "{provide:'port', useValue:replacement}";
const classMetadata = {
  importForm: named,
  dependenciesDecorator: "@Dependencies('port')",
};

function factory(inject, fn, key = "inject") {
  return {
    "main.ts": boot(
      "const Zeta = 'z'; const Alpha = 'a';",
      `providers:[
    {provide:Zeta,useValue:'west'}, {provide:Alpha,useValue:'east'},
    {provide:'reading',useFactory:${fn},${key}:${inject}}
  ]`,
      "app.get('reading')",
    ),
  };
}
const join = "(first: string, second: string) => first + '/' + second";

function dynamic(definition, request = "Sensor") {
  return {
    "sensor.ts": "export class Sensor { readonly reading = 'visible'; }",
    "catalog.ts": `import { Module, type DynamicModule, type Type } from '@nestjs/common';
@Module({})
export class CatalogModule {
  static async openAsync(options: {useClass: Type}): Promise<DynamicModule> {
    return {module: CatalogModule, ${definition}};
  }
}`,
    "main.ts": boot(
      `import { CatalogModule } from './catalog.js';
import { Sensor } from './sensor.js';`,
      `imports:[CatalogModule.openAsync({useClass:Sensor})],
    providers:[{provide:'reading',useFactory:(s:Sensor)=>s.reading,inject:[${request}]}]`,
      "app.get('reading')",
    ),
  };
}

const byToken =
  "providers:[{provide:'port',useClass:options.useClass}], exports:['port']";
const missing = (owner, token, index = 0) => ({ owner, token, index });
const cases = [
  ["value-import", metadata({ importForm: named }), "gauge"],
  [
    "named-type-only",
    metadata({ importForm: erased }),
    missing("Reader", "Function"),
  ],
  [
    "explicit-token",
    metadata({
      importForm: erased,
      decorator: "@Inject('port')",
      members: label("'port'", "explicit"),
    }),
    "explicit",
  ],
  [
    "namespace-value",
    metadata({ ...qualified, importForm: "import * as Sensors" }),
    "gauge",
  ],
  ["namespace-type-only", metadata(qualified), missing("Reader", "Function")],
  [
    "namespace-fallback",
    metadata({ ...qualified, members: label("Function", "fallback") }),
    "fallback",
  ],
  [
    "metadata-both",
    metadata({ ...classMetadata, members: "Gauge," + port }),
    "replacement",
  ],
  [
    "metadata-visible",
    metadata({ ...classMetadata, members: port }),
    "replacement",
  ],
  ["metadata-absent", metadata(classMetadata), missing("Reader", "port")],
  [
    "parameter-override",
    metadata({
      ...classMetadata,
      decorator: "@Inject('wire')",
      members: label("'wire'", "wire"),
    }),
    "wire",
  ],
  [
    "parameter-override-missing",
    metadata({ ...classMetadata, decorator: "@Inject('wire')", members: port }),
    missing("Reader", "wire"),
  ],
  [
    "metadata-self-type",
    metadata({ ...classMetadata, type: "Reader", members: "Gauge," + port }),
    "replacement",
  ],
  [
    "metadata-no-params",
    metadata({ ...classMetadata, takesParameter: false }),
    missing("Reader", "port"),
  ],
  [
    "metadata-no-params-visible",
    metadata({
      ...classMetadata,
      takesParameter: false,
      members: "Gauge," + port,
    }),
    "no parameters",
  ],
  ["quoted-order", factory("[Zeta,Alpha]", join, "'inject'"), "west/east"],
  ["quoted-swap", factory("[Alpha,Zeta]", join, "'inject'"), "east/west"],
  [
    "rest",
    factory("[Zeta,Alpha]", "(...parts:string[]) => parts.join('/')"),
    "west/east",
  ],
  [
    "equal-missing",
    factory("[Zeta,'missing']", join),
    missing("reading", "missing", 1),
  ],
  [
    "unused-missing",
    factory("[Zeta,'missing']", "(first:string) => first"),
    missing("reading", "missing", 1),
  ],
  [
    "optional-unused",
    factory(
      "[Zeta,{token:'missing',optional:true}]",
      "(first:string) => first",
    ),
    "west",
  ],
  [
    "exported",
    dynamic("providers:[options.useClass], exports:[options.useClass]"),
    "visible",
  ],
  [
    "private",
    dynamic("providers:[options.useClass]"),
    missing("reading", "Sensor"),
  ],
  ["ignored", dynamic(""), missing("reading", "Sensor")],
  ["token-only", dynamic(byToken), missing("reading", "Sensor")],
  ["token-request", dynamic(byToken, "'port'"), "visible"],
];

async function runNest(dir, files, expected) {
  for (const [file, source] of Object.entries(files))
    fs.writeFileSync(path.join(dir, file), source);
  const parsed = ts.parseJsonConfigFileContent(JSON.parse(config), ts.sys, dir);
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const diagnostics = [...parsed.errors, ...ts.getPreEmitDiagnostics(program)];
  assert.equal(
    diagnostics.length,
    0,
    diagnostics
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"))
      .join("\n"),
  );
  const emitted = program.emit();
  assert.ok(!emitted.emitSkipped && !emitted.diagnostics.length);
  const app = await import(pathToFileURL(path.join(dir, "main.js")).href);
  let runtime;
  if (typeof expected === "object") {
    await assert.rejects(app.ready, (error) => {
      assert.equal(error.constructor.name, "UnknownDependenciesException");
      const key = error.context.name;
      const failure = {
        owner: error.type,
        token: typeof key === "function" ? key.name : key,
        index: error.context.index,
      };
      assert.deepEqual(failure, expected);
      runtime = { error: error.constructor.name, ...failure };
      return true;
    });
  } else {
    runtime = await app.ready;
    assert.equal(runtime, expected);
  }
  return { runtime, reflected: app.reflected };
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nest-comparison-"));
  const reports = new Map();
  try {
    fs.symlinkSync(modules, path.join(dir, "node_modules"), "dir");
    const engineDir = path.join(root, ".build") + path.sep;
    const hash = createHash("sha256");
    for (const file of Object.keys(require.cache)
      .filter((f) => f.startsWith(engineDir))
      .sort()) {
      hash
        .update(path.relative(engineDir, file))
        .update("\0")
        .update(fs.readFileSync(file))
        .update("\0");
    }
    console.log(
      JSON.stringify({
        node: process.version,
        typescript: ts.version,
        nest: release,
        loadedBuildSha256: hash.digest("hex"),
        packSha256: createHash("sha256")
          .update(
            fs.readFileSync(
              path.join(root, "packs/npm/@nestjs/core/v12/pack.json"),
            ),
          )
          .digest("hex"),
      }),
    );
    for (const [id, source, expected] of cases) {
      const project = path.join(dir, id);
      fs.mkdirSync(project);
      const files = { ...baseFiles, ...source };
      const result = await runNest(project, files, expected);
      const report = analyze(files, packs, { required: ["nestjs"] });
      assert.deepEqual(
        report.bindings.map((b) => [b.pack, b.version]),
        [["nestjs", release]],
      );
      reports.set(id, { source, report });
      const lookups = report.map
        .filter((m) => m.kind === "lookup")
        .map((m) => [m.facts.slot, m.key, m.status]);
      const findings = report.findings.map((f) => f.rule);
      const checks = {};
      for (const rule of ["NEST-DI-006", "NEST-DI-009", "NEST-DI-001"]) {
        const { planned, count } = report.coverage.find((c) => c.rule === rule);
        const outcomes = report.evaluations
          .filter((e) => e.rule === rule)
          .map((e) => e.outcome);
        assert.equal(planned, outcomes.length, rule);
        assert.equal(count, planned, rule);
        checks[rule] = { planned, count, outcomes };
      }
      if (id.startsWith("metadata-") || id.startsWith("parameter-override")) {
        const rejected =
          typeof result.runtime === "object" &&
          result.runtime.error === "UnknownDependenciesException";
        assert.deepEqual(findings, rejected ? ["NEST-DI-006"] : [], id);
        assert.deepEqual(
          checks["NEST-DI-006"].outcomes,
          [rejected ? "violation" : "pass"],
          id,
        );
      }
      if (id === "namespace-type-only")
        assert.deepEqual(checks["NEST-DI-006"].outcomes, ["unknown"], id);
      const unknown = reasons(report.unknown);
      console.log(
        JSON.stringify({ id, ...result, lookups, checks, findings, unknown }),
      );
    }
    for (const [before, after] of [
      ["namespace-value", "namespace-type-only"],
      ["value-import", "named-type-only"],
      ["metadata-both", "metadata-visible"],
      ["metadata-both", "metadata-absent"],
      ["metadata-both", "metadata-self-type"],
      ["parameter-override", "parameter-override-missing"],
      ["metadata-no-params-visible", "metadata-no-params"],
      ["quoted-order", "quoted-swap"],
      ["optional-unused", "unused-missing"],
      ["exported", "private"],
      ["exported", "ignored"],
      ["token-request", "token-only"],
    ]) {
      const previous = reports.get(before);
      const next = reports.get(after);
      assert.deepEqual(Object.keys(previous.source), Object.keys(next.source));
      const changed = Object.keys(previous.source).filter(
        (file) => previous.source[file] !== next.source[file],
      );
      assert.equal(changed.length, 1, before + " -> " + after);
      if (before === "namespace-value") {
        assert.equal(
          next.source["reader.ts"],
          previous.source["reader.ts"].replace(
            "import * as Sensors",
            "import type * as Sensors",
          ),
        );
      }
      const diff = compare(previous.report, next.report);
      const finding = ({ rule, file, line }) => ({ rule, file, line });
      console.log(
        JSON.stringify({
          before,
          after,
          changed,
          added: diff.added.map(finding),
          uncertain: diff.uncertain.map(finding),
          unknown: reasons(diff.unknown),
          reuse: diff.reuse.length,
        }),
      );
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function reasons(gaps) {
  return [...new Set(gaps.map((g) => g.reason))].sort();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
