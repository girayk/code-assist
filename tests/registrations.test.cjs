const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analyze, compare } = require("../.build/engine");
const { loadPacks } = require("../.build/pack");
const packs = loadPacks("packs");
const run = (metadata, extra = "") =>
  analyze(
    {
      "package.json":
        '{"dependencies":{"@nestjs/core":"12.7.2","@nestjs/common":"12.7.2"}}',
      "package-lock.json":
        '{"packages":{"node_modules/@nestjs/common":{"version":"12.7.2"},"node_modules/@nestjs/core":{"version":"12.7.2"}}}',
      "bridge.ts":
        "export {Module,Injectable,Inject,Optional} from '@nestjs/common'",
      "app.ts": `import {Module,Injectable,Inject,Optional} from './bridge'
 import {NestFactory} from '@nestjs/core'
 const key=({group:g}={group:'USERS'})=>g+'_SERVICE'
 @Injectable() class Consumer { @Inject(key()) private value!: string }
 ${extra}
 @Module({${metadata}}) class App{}
 NestFactory.create(App)`,
    },
    packs,
  );
const binding = "{provide:'USERS_SERVICE',useValue:undefined}";
const factory = (arg) =>
  "{provide:'target',useFactory:()=>42,inject:[" + arg + "]}";
test("property and factory requests resolve under their actual module", () => {
  const good = run(
    "providers:[Consumer," + binding + "," + factory("key()") + "]",
  );
  assert.deepEqual(good.findings, []);
  assert.equal(
    good.map.filter((x) => x.kind === "lookup" && x.status === "resolved")
      .length,
    2,
  );
  const missing = run("providers:[Consumer," + factory("key()") + "]");
  assert.deepEqual(
    compare(good, missing).added.map((x) => x.rule),
    ["NEST-DI-006", "NEST-DI-006"],
  );
  assert.deepEqual(missing.findings.map((x) => x.line).sort(), [4, 6]);
});
test("optional wrapped keys, symbolic registry and unresolved factory input", () => {
  const f = run(
    "providers:[" +
      factory("{token:'other',optional:true},Symbol.for('A')") +
      ",{provide:Symbol.for('A'),useValue:1}]",
  );
  assert.deepEqual(f.findings, []);
  assert.ok(f.map.some((x) => x.status === "optional"));
  const opaque = run("providers:[" + factory("runtime()") + "]");
  assert.deepEqual(opaque.findings, []);
  assert.ok(opaque.unknown.length);
});
for (const [id, field, entry] of [
  ["004", "imports", "undefined"],
  ["005", "imports", "null"],
  ["006", "providers", "undefined"],
  ["007", "controllers", "undefined"],
  ["008", "exports", "undefined"],
]) {
  test("collection index and reachable scope " + id, () => {
    const x = run(field + ":[undefined]".replace("undefined", entry));
    assert.deepEqual(
      x.findings.map((y) => y.rule),
      ["NEST-MOD-" + id],
    );
    assert.match(x.findings[0].message, /\[0\]/);
    assert.equal(run(field + ":[runtime()]").findings.length, 0);
    assert.equal(
      run("", "@Module({" + field + ":[" + entry + "]}) class Unused{}")
        .findings.length,
      0,
    );
  });
}
test("sparse, wrapped null and undefined factory inputs are reported individually", () => {
  const result = run(
    "providers:[" + factory("null,,{token:null},undefined") + "]",
  );
  assert.deepEqual(
    result.findings.map((x) => x.rule),
    Array(4).fill("NEST-DI-001"),
  );
  assert.equal(run("providers:[" + binding + "]").findings.length, 0);
});
test("structural cycles retain alias paths and registered hook owners without inferring runtime failure", () => {
  const code = `
 class A{constructor(@Inject('alias') b:unknown){} onModuleInit(){} static onModuleDestroy(){}}
 class B{constructor(@Inject('A') a:unknown){} onApplicationBootstrap(){}}
 class Unused{onModuleInit(){}}
 @Module({providers:[Unused]}) class Other{onModuleDestroy(){}}
 `;
  const entries =
    "providers:[{provide:'A',useClass:A},{provide:'alias',useExisting:'B'},{provide:'B',useClass:B}]";
  const report = run(entries, code);
  assert.deepEqual(report.findings, []);
  const look = report.map.find(
    (x) => x.kind === "lookup" && x.key === "string:alias",
  );
  assert.deepEqual(look.facts.trace, ["string:alias", "string:B"]);
  assert.equal(look.facts.registration, "string:A");
  assert.equal(look.facts.targetModule, "declaration:app.ts#App");
  assert.equal(look.facts.slot, "parameter:0");
  assert.deepEqual(
    report.map
      .filter((x) => x.kind === "participant")
      .map((x) => x.detail)
      .sort(),
    ["A", "B"],
  );
  const cycle = report.map.filter((x) => x.kind === "cycle");
  assert.equal(cycle.length, 1);
  assert.deepEqual(cycle[0].facts.keys, ["string:A", "string:B", "string:A"]);
  assert.ok(
    !run(entries, code.replace("Inject('A')", "Inject(runtime())")).map.some(
      (x) => x.kind === "cycle",
    ),
  );
});
test("factory graphs distinguish cross-module endpoints and shared acyclic targets", () => {
  const report = run(
    "imports:[Lib],providers:[{provide:'z',useFactory:()=>0,inject:['x','y']}]",
    "@Module({providers:[{provide:'x',useValue:1},{provide:'y',useFactory:()=>2,inject:['x']}],exports:['x','y']})class Lib{}",
  );
  assert.equal(report.findings.length, 0);
  assert.equal(
    report.map.filter(
      (x) => x.kind === "lookup" && x.facts.targetModule.endsWith("#Lib"),
    ).length,
    3,
  );
  assert.equal(report.map.filter((x) => x.kind === "cycle").length, 0);
});
test("writes invalidate literal lists and metadata before closed-world checks", () => {
  for (const extra of [
    "const providers=[Consumer];providers.push({provide:key(),useValue:0})",
    "const providers=[Consumer];const alias=providers;alias[1]={provide:key(),useValue:0}",
    "const providers=[Consumer];Object.assign(providers,{1:binding})",
    "const providers=[Consumer];providers['splice'](0,1)",
  ]) {
    const report = run("providers", extra);
    assert.equal(report.findings.length, 0);
    assert.ok(report.unknown.length);
  }
  const report = run(
    "providers:[Consumer,provider]",
    "const provider={provide:'other',useValue:1};provider.provide=key()",
  );
  assert.equal(report.findings.length, 0);
  assert.ok(report.unknown.length);
});
test("writes propagate through helper parameters, return aliases, destructuring and nested references", () => {
  for (const change of [
    "function add(p){p.push(item)} function forward(x){add(x)} forward(providers)",
    "const mutate=x=>{x[1]=item};const f=mutate;f(providers)",
    "const box={providers};const {providers:p}=box;p.push(item)",
    "const box={list:providers};box.list.push(item)",
    "const pass=x=>x;pass(providers).push(item)",
    "const alias=condition?providers:[];Reflect.set(alias,'1',item)",
    "function change({list}){list.push(item)}const box={list:providers};change(box)",
  ]) {
    const r = run(
      "providers",
      "const providers=[Consumer];const item={provide:key(),useValue:1};" +
        change,
    );
    assert.deepEqual(r.findings, [], change);
    assert.ok(r.unknown.length, change);
  }
});
test("writes to other parameters do not obscure a verified missing registration", () => {
  const r = run(
    "providers",
    "const providers=[Consumer];function write(unchanged,list){list.push(1)}write(providers,[])",
  );
  assert.deepEqual(
    r.findings.map((x) => x.rule),
    ["NEST-DI-006"],
  );
});
test("an opaque request only weakens the same slot, even when its key changes", () => {
  const check = (extra, key) =>
    run(
      "providers:[Consumer,Other" + extra + "]",
      "class Other{constructor(@Inject(" + key + ") x:any){}}",
    );
  const before = check("," + binding, "runtime()");
  const after = check("", "'MISSING'");
  const delta = compare(before, after);
  assert.equal(delta.added.length, 1);
  assert.match(delta.added[0].subject, /Consumer/);
  assert.equal(delta.uncertain.length, 1);
  assert.match(delta.uncertain[0].subject, /Other/);
  const opaque = run("providers:[Consumer,...runtime()]");
  assert.equal(
    compare(opaque, run("providers:[Consumer]")).uncertain.length,
    1,
  );
});
test("writes through callbacks and branch returns prevent stale list proofs", () => {
  const check = (body) =>
    run(
      "providers",
      "const providers=[Consumer];function add(list){list.push(item)}" + body,
    );
  for (const body of [
    "function apply(fn,list){fn(list)} apply(add,providers)",
    "function select(x){if(flag){return x}return []} select(providers).push(item)",
  ]) {
    const report = check(body);
    assert.equal(report.findings.length, 0, body);
    assert.ok(report.unknown.length, body);
  }
  assert.equal(
    check("function ignore(fn,list){} ignore(add,providers)").findings.length,
    1,
  );
});
test("unknown factory inputs cannot establish that a null input is newly invalid", () => {
  const inspect = (arg) => run("providers:[" + factory(arg) + "]");
  const after = inspect("null");
  for (const before of ["runtime()", "{token:runtime()}"]) {
    const diff = compare(inspect(before), after);
    assert.equal(diff.added.length, 0, before);
    assert.equal(diff.uncertain.length, 1);
  }
  const sibling = compare(
    inspect("runtime(),key()"),
    inspect("runtime(),null"),
  );
  assert.deepEqual(
    sibling.added.map((f) => f.rule),
    ["NEST-DI-001"],
  );
});
test("default parameters, logical aliases and callback aliases can carry writes", () => {
  const start =
    "const providers=[Consumer];const item={provide:key(),useValue:1};";
  for (const code of [
    "function change(list=providers){list.push(item)}change()",
    "const alias=providers??[];alias.push(item)",
    "const alias=flag&&providers;alias.push(item)",
    "function add(p){p.push(item)} function apply(fn,x){const run=fn;run(x)}apply(add,providers)",
    "const holder={providers};const copy={...holder};copy.providers.push(item)",
    "const pairs=[providers];const list=[...pairs];list[0].push(item)",
  ]) {
    const report = run("providers", start + code);
    assert.equal(report.findings.length, 0, code);
    assert.ok(report.unknown.length, code);
  }
});
test("unresolved inheritance and computed property gaps stay with their registration", () => {
  for (const other of [
    "class Other extends external(){}",
    "class Other{@Inject('X') [runtime()]:any}",
  ]) {
    const before = run("providers:[Consumer,Other," + binding + "]", other);
    const diff = compare(
      before,
      run("providers:[Consumer,Other]", "class Other{@Inject('X') x:any}"),
    );
    assert.equal(diff.added.length, 1, other);
    assert.match(diff.added[0].subject, /Consumer/);
    assert.equal(diff.uncertain.length, 1);
  }
});
test("parameter and factory reordering preserve existing violations and duplicates", () => {
  const params = (args) =>
    run(
      "providers:[Other," + binding + "]",
      "class Other{constructor(" + args + "){}}",
    );
  const old = "@Inject('missing') x:any",
    valid = "@Inject(key()) y:any";
  assert.deepEqual(compare(params(old), params(valid + "," + old)).added, []);
  assert.equal(
    compare(params("@Inject(runtime()) x:any"), params(valid + "," + old))
      .uncertain.length,
    1,
  );
  const inputs = (args) =>
    run("providers:[" + binding + "," + factory(args) + "]");
  assert.equal(compare(inputs("'bad'"), inputs("key(),'bad'")).added.length, 0);
  assert.equal(
    compare(inputs("'bad'"), inputs("key(),'bad','bad'")).added.length,
    1,
  );
});
test("nested dispatch, array callbacks, assigned members and destructuring defaults invalidate stale references", () => {
  const start =
    "const providers=[Consumer];const item={provide:key(),useValue:1};";
  for (const code of [
    "function add(x){x.push(item)} function inner(cb,a){cb(a)} function outer(cb,a){inner(cb,a)} outer(add,providers)",
    "const box={};box.items=providers;box.items.push(item)",
    "[providers].forEach(p=>p.push(item))",
    "const a=[providers].map(p=>p);a[0].push(item)",
    "function x({a=providers}){a.push(item)} x({})",
    "const copy=Object.assign({}, {items:providers});copy.items.push(item)",
  ]) {
    const r = run("providers", start + code);
    assert.equal(r.findings.length, 0, code);
    assert.ok(r.unknown.length, code);
  }
});
test("fresh containers, rebound parameters and independent dispatch sites retain valid proofs", () => {
  for (const code of [
    "const list=[...providers];list.push(item)",
    "function change(list=providers){list.push(item)}change([])",
    "function change(list){list=[];list.push(item)}change(providers)",
    "function apply(fn,x){fn(x)} apply(p=>p.push(item),[]);apply(p=>p.length,providers)",
    "function apply(fn,x){fn(x)} apply(p=>{p=[];p.push(item)},providers)",
  ]) {
    const r = run("providers", "const providers=[Consumer];" + code);
    assert.deepEqual(
      r.findings.map((x) => x.rule),
      ["NEST-DI-006"],
      code,
    );
  }
});
test("a displaced opaque positional input cannot make an existing failure look new", () => {
  const inputs = (args) =>
    run("providers:[" + binding + "," + factory(args) + "]");
  const old = inputs("runtime()");
  for (const value of ["null", "'bad'"]) {
    const diff = compare(old, inputs("key()," + value));
    assert.equal(diff.added.length, 0);
    assert.equal(diff.uncertain.length, 1);
  }
  const separate = compare(
    inputs("runtime(),key()"),
    inputs("runtime(),'bad'"),
  );
  assert.equal(separate.added.length, 1);
});
