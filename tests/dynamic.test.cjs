const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze, compare } = require("../.build/engine");
const { loadPacks, parsePack } = require("../.build/pack");
const pack = loadPacks("packs").find((p) => p.name === "nestjs");
const moduleFile = `import {Module} from '@nestjs/common'
@Module({providers:[{provide:'BASE',useValue:0}],exports:['BASE']})
export class Registry{
 static register({key='USERS',global=false}={}){
   const token=key+'_SERVICE'
   return {module:Registry,global,providers:[{provide:token,useValue:1}],exports:[token]}
 }
}`;
const run = (imports, more = "", module = moduleFile, selected = pack) =>
  analyze(
    {
      "package.json": '{"dependencies":{"@nestjs/core":"12.7.2"}}',
      "package-lock.json":
        '{"packages":{"node_modules/@nestjs/core":{"version":"12.7.2"},"node_modules/@nestjs/common":{"version":"12.7.2"}}}',
      "barrel.ts": "export {Registry as Store} from './registry'",
      "registry.ts": module,
      "main.ts": `import {Module,Inject,forwardRef as defer} from '@nestjs/common'
import {NestFactory} from '@nestjs/core'
import {Store} from './barrel'
class Reader{constructor(@Inject('USERS_SERVICE') service:any,@Inject('BASE') base:any){}}
${more}
@Module({imports:[${imports}],providers:[Reader]})class App{}
NestFactory.create(App)`,
    },
    [selected],
  );
const lookups = (r) => r.map.filter((x) => x.kind === "lookup");
test("static factory overlays base metadata and a cross-file default change removes exactly one key", () => {
  const a = run("Store.register()");
  assert.deepEqual(a.unknown, []);
  assert.deepEqual(a.findings, []);
  assert.deepEqual(
    lookups(a).map((x) => x.status),
    ["resolved", "resolved"],
  );
  assert.ok(
    lookups(a).every((x) => x.facts.targetModule.includes("#instance:")),
  );
  const b = run(
    "Store.register()",
    "",
    moduleFile.replace("'USERS'", "'MOVED'"),
  );
  assert.deepEqual(
    compare(a, b).added.map((x) => x.rule),
    ["NEST-DI-006"],
  );
});
test("distinct instances retain scope and shared metadata preserves identity", () => {
  const a = run("first,first", "const first=Store.register()");
  assert.deepEqual(a.unknown, []);
  assert.equal(a.map.filter((x) => x.kind === "scope").length, 1);
  const b = run("Store.register(),Store.register({key:'AUDIT'})");
  assert.equal(b.map.filter((x) => x.kind === "scope").length, 2);
  assert.equal(
    lookups(b).find((x) => x.key === "string:USERS_SERVICE").status,
    "resolved",
  );
  assert.equal(
    lookups(b).find((x) => x.key === "string:BASE").facts.targetModule,
    lookups(b).find((x) => x.key === "string:USERS_SERVICE").facts.targetModule,
  );
  assert.deepEqual(b.findings, []);
});
test("dynamic globals and module re-exports respect the active root", () => {
  for (const [opts, exp, count] of [
    ["true", "", 0],
    ["false", "Store", 0],
    ["false", "", 2],
  ]) {
    const extra = `@Module({imports:[Store.register({global:${opts}})],exports:[${exp}]}) class Lib{}`;
    const r = run("Lib", extra);
    assert.equal(r.findings.length, count);
    assert.deepEqual(r.unknown, []);
  }
});
test("deferred import cycles and deferred explicit requests resolve by wrapper origin", () => {
  const extra = `@Module({imports:[defer(()=>App),Store.register()],exports:[Store]}) class Lib{}
 class Extra{constructor(@Inject(defer(()=>Reader)) value:any){}}
 @Module({providers:[Reader,Extra],imports:[Store.register()]}) class Another{}
 NestFactory.create(Another)`;
  const r = run("defer(()=>Lib)", extra);
  assert.deepEqual(r.findings, []);
  assert.deepEqual(r.unknown, []);
  assert.ok(
    lookups(r).some((x) => x.facts.deferred && x.status === "resolved"),
  );
  const shadow = run(
    "wrap(()=>Store)",
    "import {forwardRef as wrap} from 'other'",
  );
  assert.ok(shadow.unknown.length);
  assert.equal(shadow.findings.length, 0);
});
test("unresolved and effectful dynamic imports stay open", () => {
  for (const r of [
    run("Store.register(runtime())"),
    run(
      "Store.register()",
      "",
      moduleFile.replace("return {", "perform();return {"),
    ),
    run(
      "Store.register()",
      "",
      moduleFile.replace("module:Registry", "module:unknown"),
    ),
  ]) {
    assert.deepEqual(r.findings, []);
    assert.ok(r.unknown.length);
  }
});
test("renamed dynamic metadata fields come only from the pack", () => {
  const other = parsePack({
    ...pack,
    scope: {
      ...pack.scope,
      dynamic: { target: "container", global: "shared" },
    },
  });
  const r = run(
    "Store.register()",
    "",
    moduleFile.replace(
      "module:Registry,global",
      "container:Registry,shared:global",
    ),
    other,
  );
  assert.deepEqual(r.unknown, []);
  assert.deepEqual(r.findings, []);
});
test("deferred allocation is not expanded recursively", () => {
  const r = run(
    "Store.register()",
    "",
    moduleFile
      .replace("import {Module}", "import {Module,forwardRef}")
      .replace(
        "module:Registry",
        "module:Registry,imports:[forwardRef(()=>Registry.register())]",
      ),
  );
  assert.ok(r.unknown.length);
  assert.deepEqual(r.findings, []);
});
test("deferred imports of a shared dynamic registration retain visibility and identity", () => {
  const imports = "defer(()=>shared),shared";
  const valid = run(imports, "const shared=Store.register()");
  assert.deepEqual(valid.unknown, []);
  assert.deepEqual(valid.findings, []);
  assert.deepEqual(
    lookups(valid).map((lookup) => lookup.status),
    ["resolved", "resolved"],
  );
  assert.equal(valid.map.filter((item) => item.kind === "scope").length, 1);

  const missing = run(imports, "const shared=Store.register({key:'MOVED'})");
  assert.deepEqual(missing.unknown, []);
  assert.deepEqual(
    compare(valid, missing).added.map((x) => x.rule),
    ["NEST-DI-006"],
  );

  const opaque = run(imports, "const shared=Store.register(runtime())");
  assert.ok(opaque.unknown.length);
  assert.deepEqual(opaque.findings, []);
});
test("an unresolved sibling root cannot suppress new findings in a verified root", () => {
  const other =
    "@Module({imports:[opaque()]})class Other{} NestFactory.create(Other)";
  const a = run("Store.register()", other);
  const b = run("Store.register({key:'NEW'})", other);
  assert.equal(a.unknown[0].partition, "declaration:main.ts#Other");
  const diff = compare(a, b);
  assert.equal(diff.added.length, 1);
  assert.equal(diff.added[0].partition, "declaration:main.ts#App");
  assert.deepEqual(diff.uncertain, []);
  const same = compare(run("opaque()", other), b);
  assert.equal(same.added.length, 0);
  assert.equal(same.uncertain.length, 1);
});
test("dynamic registrations can return the verified static receiver and its readonly token", () => {
  const input = moduleFile
    .replace(
      "static register",
      "static readonly prefix='USERS';static register",
    )
    .replace("key+'_SERVICE'", "this.prefix+'_SERVICE'")
    .replace("module:Registry", "module:this");
  const r = run("Store.register()", "", input);
  assert.deepEqual(r.unknown, []);
  assert.deepEqual(r.findings, []);
  const moved = run(
    "Store.register()",
    "",
    input.replace("prefix='USERS'", "prefix='NEW'"),
  );
  assert.equal(compare(r, moved).added.length, 1);
  for (const uncertain of [
    run("register()", "const register=Store.register", input),
    run("Store.register()", "", input.replace("readonly ", "")),
  ]) {
    assert.deepEqual(uncertain.findings, []);
    assert.ok(uncertain.unknown.length);
  }
});
test("async module factories settle at the declared import boundary and preserve token order", () => {
  const source =
    moduleFile.replace("static register", "static async register").replace(
      "const token=key+'_SERVICE'",
      `
 const pair=Promise.all([Promise.resolve(key),suffix()])
 const [group,end]=await pair
 const token=group+end`,
    ) + "\nasync function suffix(){return await Promise.resolve('_SERVICE')}";
  const a = run("Store.register()", "", source);
  assert.deepEqual(a.unknown, []);
  assert.deepEqual(a.findings, []);
  assert.equal(lookups(a).filter((x) => x.status === "resolved").length, 2);
  const b = run("Store.register()", "", source.replace("_SERVICE", "_MOVED"));
  assert.deepEqual(
    compare(a, b).added.map((x) => x.rule),
    ["NEST-DI-006"],
  );
  for (const x of [
    run("Store.register()", "", source.replace("suffix()", "external()")),
    run("Store.register()", "", source, {
      ...pack,
      scope: { ...pack.scope, awaitImports: false },
    }),
  ]) {
    assert.ok(x.unknown.length);
    assert.deepEqual(x.findings, []);
  }
});
test("a pending token never masquerades as a settled key", () => {
  const src = moduleFile.replace(
    "key+'_SERVICE'",
    "Promise.resolve(key+'_SERVICE')",
  );
  const x = run("Store.register()", "", src);
  assert.ok(x.unknown.length);
  assert.deepEqual(x.findings, []);
});
test("mapped registrations and converging factory branches remain traceable", () => {
  const src = moduleFile.replace(
    "const token=key+'_SERVICE'",
    `
 const token=key+'_SERVICE'
 const list=[token].map(provide=>({provide,useValue:1}))
 if(feature){return {module:Registry,global,providers:list,exports:[token]}}`,
  );
  const r = run("Store.register()", "", src);
  assert.deepEqual(r.unknown, []);
  assert.deepEqual(r.findings, []);
  const diverging = run(
    "Store.register()",
    "",
    src.replace("providers:list", "providers:[]"),
  );
  assert.ok(diverging.unknown.length);
  assert.deepEqual(diverging.findings, []);
});
test("then callbacks, ordered async maps and callback defaults are projected without invoking JS", () => {
  const src = moduleFile
    .replace("static register", "static async register")
    .replace(
      "const token=key+'_SERVICE'",
      `
 const [token]=await Promise.all([key].map(async name=>Promise.resolve(name).then(n=>n+'_SERVICE')))`,
    );
  const r = run("Store.register()", "", src);
  assert.deepEqual(r.unknown, []);
  assert.equal(lookups(r).filter((x) => x.status === "resolved").length, 2);
});
test("dynamic local imports project only known value exports into async registrations", () => {
  const more =
    "async function load(){const {Store}=await import('./barrel');return Store.register()}";
  const r = run("load()", more);
  assert.deepEqual(r.unknown, []);
  assert.deepEqual(r.findings, []);
  const b = run("load()", more, moduleFile.replace("'USERS'", "'OTHER'"));
  assert.equal(compare(r, b).added.length, 1);
  const absent = run("load()", more.replace("'./barrel'", "path"));
  assert.ok(absent.unknown.length);
  assert.deepEqual(absent.findings, []);
});
test("instance identities survive insertion, reorder and comments without exposing configuration", () => {
  const ids = (report) =>
    Object.fromEntries(
      report.map
        .filter((x) => x.kind === "scope")
        .map((x) => [x.facts.exports.find((k) => k !== "string:BASE"), x.key]),
    );
  const a = ids(run("Store.register(),Store.register({key:'AUDIT'})"));
  const b = ids(
    run(
      "Store.register({key:'NEW'}), Store.register( /* keep */ {key: 'AUDIT'}),Store.register()",
    ),
  );
  for (const key of ["string:USERS_SERVICE", "string:AUDIT_SERVICE"]) {
    assert.ok(a[key]);
    assert.equal(b[key], a[key]);
    assert.ok(!b[key].includes("AUDIT"));
  }
  const duplicates = run("Store.register(), Store.register()").map.filter(
    (x) => x.kind === "scope",
  );
  assert.equal(new Set(duplicates.map((x) => x.key)).size, 2);
  const shared = run(
    "alias,first",
    "const first=Store.register(); const alias=first",
  );
  assert.equal(
    shared.map.find((x) => x.kind === "scope").key,
    run("first", "const first=Store.register({key:'NEW'})").map.find(
      (x) => x.kind === "scope",
    ).key,
  );
});
test("adding a sibling factory does not renew an existing missing dependency", () => {
  const invalid = moduleFile.replace(
    "providers:[{provide:token",
    "providers:[{provide:token+'-reader',useFactory:()=>1,inject:['MISSING']},{provide:token",
  );
  const a = run("Store.register()", "", invalid);
  const b = run("Store.register({key:'EXTRA'}),Store.register()", "", invalid);
  assert.equal(a.findings.length, 1);
  assert.equal(b.findings.length, 2);
  const diff = compare(a, b);
  assert.equal(diff.added.length, 1);
  assert.match(diff.added[0].subject, /EXTRA_SERVICE-reader/);
});
test("unrelated inline options preserve old findings and uncertainty for the same registration", () => {
  const inspect = (label, dep) =>
    run(
      `Store.register({label:'${label}'})`,
      "",
      moduleFile.replace(
        "providers:[{provide:token",
        `providers:[{provide:token+'-reader',useFactory:()=>1,inject:[${dep}]},{provide:token`,
      ),
    );
  const after = inspect("new", "'MISSING'");
  assert.equal(after.findings.length, 1);
  assert.deepEqual(compare(inspect("old", "'MISSING'"), after).added, []);
  const opaque = compare(inspect("old", "runtime()"), after);
  assert.equal(opaque.added.length, 0);
  assert.equal(opaque.uncertain.length, 1);
  assert.equal(compare(inspect("old", "'BASE'"), after).added.length, 1);
});
test("equivalent anonymous modules compare findings by multiplicity across reordering", () => {
  const source = moduleFile
    .replace(
      "providers:[{provide:token",
      "providers:[{provide:'reader',useFactory:()=>1,inject:[key]},{provide:token",
    )
    .replace("const token=key+'_SERVICE'", "const token='USERS_SERVICE'");
  const check = (...keys) =>
    run(
      keys.map((key) => "Store.register({key:'" + key + "'})").join(","),
      "",
      source,
    );
  const original = check("X", "Y");
  assert.equal(original.findings.length, 2);
  assert.equal(compare(original, check("Y", "X")).added.length, 0);
  const added = compare(original, check("Y", "X", "X")).added;
  assert.equal(added.length, 1);
  assert.match(added[0].subject, /string:X/);
});
