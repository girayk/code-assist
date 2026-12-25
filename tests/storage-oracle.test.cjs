const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");

const packs = ["nest-typeorm", "nest-sequelize", "nest-mongoose"].map((name) =>
  loadPacks("packs").find((pack) => pack.name === name),
);
const dependencies = Object.fromEntries(
  packs.map((pack) => [pack.dependency, pack.version]),
);
const run = (body) =>
  analyze(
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
      "app.ts": `
        import { getRepositoryToken, InjectRepository } from '@nestjs/typeorm';
        import { InjectModel as InjectSequelizeModel, getModelToken as getSequelizeModelToken } from '@nestjs/sequelize';
        import { MongooseModule } from '@nestjs/mongoose';
        class User {}
        ${body}
      `,
    },
    packs,
  );
const outcomes = (report, rule) =>
  report.evaluations
    .filter((item) => item.rule === rule)
    .map((item) => item.outcome);

test("null entities and models fail each TypeORM and Sequelize token path", () => {
  for (const [body, rule] of [
    ["getRepositoryToken(null);", "NEST-TYPEORM-001"],
    [
      "class Reader { constructor(@InjectRepository(null) repo: unknown) {} }",
      "NEST-TYPEORM-002",
    ],
    ["getSequelizeModelToken(null);", "NEST-SEQUELIZE-001"],
    [
      "class Reader { constructor(@InjectSequelizeModel(null) model: unknown) {} }",
      "NEST-SEQUELIZE-002",
    ],
  ]) {
    const report = run(body);
    assert.ok(outcomes(report, rule).includes("violation"), rule);
    assert.ok(
      report.findings.some((finding) => finding.rule === rule),
      rule,
    );
  }
});

test("valid entity arguments and Mongoose feature defaults pass", () => {
  const report = run(`
    getRepositoryToken(User);
    getSequelizeModelToken(User);
    class TypeOrmReader { constructor(@InjectRepository(User) repo: unknown) {} }
    class SequelizeReader { constructor(@InjectSequelizeModel(User) model: unknown) {} }
    MongooseModule.forFeature([]);
    MongooseModule.forFeature();
  `);
  for (const rule of [
    "NEST-TYPEORM-001",
    "NEST-TYPEORM-002",
    "NEST-SEQUELIZE-001",
    "NEST-SEQUELIZE-002",
    "NEST-MONGOOSE-001",
  ]) {
    assert.ok(outcomes(report, rule).includes("pass"), rule);
    assert.ok(!report.findings.some((finding) => finding.rule === rule), rule);
  }
});

test("Mongoose rejects non-arrays while opaque collection forms stay uncertain", () => {
  const report = run(`
    MongooseModule.forFeature(null);
    MongooseModule.forFeature(models);
    MongooseModule.forFeature({ reduce(_step: unknown, initial: unknown) { return initial; } });
  `);
  assert.ok(outcomes(report, "NEST-MONGOOSE-001").includes("violation"));
  assert.ok(outcomes(report, "NEST-MONGOOSE-001").includes("unknown"));
  assert.ok(
    report.findings.some((finding) => finding.rule === "NEST-MONGOOSE-001"),
  );
});

test("unresolved TypeORM and Sequelize arguments remain uncertain", () => {
  const report = run(`
    getRepositoryToken(entity);
    getSequelizeModelToken(model);
  `);
  assert.ok(outcomes(report, "NEST-TYPEORM-001").includes("unknown"));
  assert.ok(outcomes(report, "NEST-SEQUELIZE-001").includes("unknown"));
  assert.deepEqual(report.findings, []);
});
