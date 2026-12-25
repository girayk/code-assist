const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze, compare } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");

const nest = loadPacks("packs").find((pack) => pack.name === "nestjs");
const dependencies = { [nest.dependency]: nest.version, ...nest.requires };
const required = "NEST-DI-006";

function inspect({ present = true, metadata = true, typeOnly = false } = {}) {
  return analyze(
    {
      "package.json": JSON.stringify({ dependencies }),
      "package-lock.json": JSON.stringify({
        packages: Object.fromEntries(
          Object.entries(dependencies).map(([name, version]) => [
            "node_modules/" + name,
            { version },
          ]),
        ),
      }),
      "tsconfig.json": JSON.stringify({
        compilerOptions: {
          experimentalDecorators: true,
          emitDecoratorMetadata: metadata,
        },
      }),
      "port.ts": "export class Port {}",
      "app.ts": `import {Dependencies,Inject,Module} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';
import {${typeOnly ? "type " : ""}Port} from './port';
@Dependencies('other') class Reader {
  constructor(@Inject() public port: Port) {}
  @Inject() field: Port;
}
@Module({providers:[Reader,{provide:'other',useValue:1}${present ? ",Port" : ""}]}) class App {}
NestFactory.createApplicationContext(App);`,
    },
    [nest],
  );
}

test("tokenless injection uses the class token and detects provider removal", () => {
  const before = inspect();
  const after = inspect({ present: false });
  for (const [report, outcome] of [
    [before, "pass"],
    [after, "violation"],
  ]) {
    const evaluations = report.evaluations.filter((x) => x.rule === required);
    assert.deepEqual(
      evaluations.map((x) => x.outcome),
      [outcome, outcome],
    );
    assert.deepEqual(
      report.map.filter((x) => x.kind === "lookup").map((x) => x.key),
      ["declaration:port.ts#Port", "declaration:port.ts#Port"],
    );
    const coverage = report.coverage.find((x) => x.rule === required);
    assert.equal(coverage.planned, 2);
    assert.equal(coverage.count, 2);
  }
  assert.deepEqual(before.findings, []);
  assert.deepEqual(
    compare(before, after).added.map((x) => x.rule),
    [required, required],
  );
});

test("tokenless injection with unavailable design metadata remains unknown", () => {
  for (const options of [{ metadata: false }, { typeOnly: true }]) {
    const report = inspect({ ...options, present: false });
    assert.deepEqual(report.findings, []);
    assert.deepEqual(
      report.evaluations
        .filter((x) => x.rule === required)
        .map((x) => x.outcome),
      ["unknown", "unknown"],
    );
  }
});

const { dependency } = require("./dependency-cases.cjs");
function discover(shape, target, present, prefix = "") {
  const { declarations, members } = dependency(shape, target, present);
  return analyze(
    {
      "package.json": JSON.stringify({ dependencies }),
      "package-lock.json": JSON.stringify({
        packages: Object.fromEntries(
          Object.entries(dependencies).map(([name, version]) => [
            "node_modules/" + name,
            { version },
          ]),
        ),
      }),
      "barrel.ts":
        "export {Inject as Token,forwardRef as defer} from '@nestjs/common';export {port as token} from './token'",
      "token.ts": "export const port='port'",
      "app.ts":
        prefix +
        `import {Module,Injectable} from '@nestjs/common';import {NestFactory} from '@nestjs/core';
    import {token as key} from './barrel';const PORT='port';function getToken(){return PORT}
    ${declarations.replace("import {forwardRef as defer,Inject as Token} from '@nestjs/common'", "import {defer,Token} from './barrel'")}
    @Module({${members}})class App{} NestFactory.createApplicationContext(App)`,
    },
    [nest],
  );
}
function oneDependency(report, outcome) {
  const coverage = report.coverage.find((x) => x.rule === required);
  assert.deepEqual([coverage.planned, coverage.count], [1, 1]);
  assert.deepEqual(
    report.evaluations.filter((x) => x.rule === required).map((x) => x.outcome),
    [outcome],
  );
  assert.deepEqual(
    report.findings.map((x) => x.rule),
    outcome === "violation" ? [required] : [],
  );
}
for (const shape of ["constructor", "alias", "base"])
  test("discovers required token through " + shape, () => {
    for (const target of ["'port'", "PORT", "getToken()", "key"]) {
      const good = discover(shape, target, true);
      const bad = discover(shape, target, false);
      oneDependency(good, "pass");
      oneDependency(bad, "violation");
      assert.deepEqual(
        compare(good, bad).added.map((x) => x.rule),
        [required],
      );
      assert.deepEqual(
        compare(bad, discover(shape, target, false, "// edit\n")).added,
        [],
      );
    }
    oneDependency(discover(shape, "runtime()", false), "unknown");
  });

test("a string token that the framework registers itself is not a missing provider", () => {
  oneDependency(discover("constructor", "'Reflector'", false), "unknown");
  oneDependency(discover("constructor", "'Reflectors'", false), "violation");
});
