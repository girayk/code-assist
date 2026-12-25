const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Language, Failure, identity } = require("../.build/language");
const ts = require("typescript");
function evaluate(source, extra = {}) {
  const files = { "main.ts": source, ...extra };
  const lang = new Language(files, "", Object.keys(files), () => {});
  const vars = lang.program
    .getSourceFile("/v/main.ts")
    .statements.filter(ts.isVariableStatement);
  return vars.map((s) =>
    lang.value(s.declarationList.declarations[0].initializer),
  );
}
test("binding through a barrel and a default argument", () => {
  const [key] = evaluate("import {key as k} from './b'; const a=k()", {
    "b.ts": "export {fn as key} from './c'",
    "c.ts":
      "export function fn(name='USERS'){const suffix='SERVICE';return name+'_'+suffix}",
  });
  assert.equal(key, "USERS_SERVICE");
});
test("ordered spread and shadows", () => {
  const [a, b, c] = evaluate(
    "const a={...runtime(),cache:'no-store'};const b={cache:'no-store',...runtime()};const c={...a,next:{revalidate:10}}",
  );
  assert.equal(a.read("cache"), "no-store");
  assert.ok(b.read("cache") instanceof Failure);
  assert.equal(c.read("next").read("revalidate"), 10);
});
test("no helper side effects, runtime-only and cycles remain explicit", () => {
  for (const src of [
    "function k(){throw new Error()};const a=k()",
    "const a=a",
    "const a=runtime()",
    "const a=flag?'A':'B'",
  ])
    assert.ok(evaluate(src)[0] instanceof Failure);
  assert.equal(evaluate("const a=flag?'A':'A'")[0], "A");
});
test("shared symbols compare by declaration, fresh identities differ", () => {
  const [a, b, c] = evaluate(
    "const a=Symbol('x');const b=a;const c=Symbol('x')",
  );
  assert.equal(identity(a), identity(b));
  assert.notEqual(identity(a), identity(c));
});
test("index access, destructured defaults and reused arguments preserve final values", () => {
  const [a, b, c] =
    evaluate(`function key({name:n='DEFAULT',suffix}={suffix:'SERVICE'}){const parts=[n,suffix];return parts[0]+'_'+parts[1]}
 const a=key()
 const b=key({name:"USERS",suffix:"TOKEN"})
 const c=({['known']: 'OK'})['known']`);
  assert.deepEqual([a, b, c], ["DEFAULT_SERVICE", "USERS_TOKEN", "OK"]);
});
test("namespace, default, named barrel and erased imports have distinct origins", () => {
  const files = {
    "main.ts":
      "import Link from './bridge';import {C as X} from './bridge';import * as N from './bridge';import type {C as T} from './bridge'; Link(); X(); N.C(); T(); N.Erased()",
    "bridge.ts":
      "export { default } from 'lib/view';export { Controller as C } from 'lib';export type { Controller as Erased } from 'lib'",
  };
  const lang = new Language(files, "", Object.keys(files), () => {});
  const expressions = lang.program
    .getSourceFile("/v/main.ts")
    .statements.filter(ts.isExpressionStatement)
    .map((s) => lang.origin(s.expression.expression));
  assert.deepEqual(expressions, [
    "lib/view#default",
    "lib#Controller",
    "lib#Controller",
    undefined,
    undefined,
  ]);
});
test("shadowed and erased globals, conditional choices and recursion stay bounded", () => {
  const values = evaluate(
    "function h(){return h()};const a=h();const b=({key:'X'})[get()];const c=Symbol.for('k');const d=Symbol.for('k')",
  );
  assert.ok(values[0] instanceof Failure && values[1] instanceof Failure);
  assert.ok(identity(values[2]));
  assert.equal(identity(values[2]), identity(values[3]));
});
test("intrinsic undefined and a parameter with that spelling stay distinct", () => {
  const [a, b] = evaluate(
    "function key(undefined){return undefined};const a=undefined;const b=key('value')",
  );
  assert.equal(a, undefined);
  assert.equal(b, "value");
});
test("local static helpers follow named re-exports, defaults and decidable guard clauses", () => {
  const [a, b, c] = evaluate(
    "import {Keys} from './bridge';const a=Keys.key();const b=Keys.key('guest');const c=Keys.key(input)",
    {
      "bridge.ts": "export {Registry as Keys} from './registry'",
      "registry.ts": `export class Registry{
 static key(kind='user'){if(kind==='user'){return 'USERS'}else return 'GUESTS'}
 }`,
    },
  );
  assert.equal(a, "USERS");
  assert.equal(b, "GUESTS");
  assert.ok(c instanceof Failure);
});
test("overridden, decorated, effectful and runtime-dependent static helpers remain unknown", () => {
  for (const body of [
    "class R{static k(){return 'K'}} R.k=()=> 'other'",
    "class R{@wrap() static k(){return 'K'}}",
    "class R{static k(){sideEffect();return 'K'}}",
    "class R{static k(){if(flag)return 'X';return 'Y'}}",
    "class R{static async k(){return 'K'}}",
    "class R{static k(){return R.k()}}",
    "class R{static k(){return 'X'}} class Child extends R{static k(){return 'Y'}} R.k=Child.k",
  ])
    assert.ok(evaluate(body + ";const key=R.k()")[0] instanceof Failure, body);
});
test("guard joins preserve only common outcomes, lexical bindings and short circuits", () => {
  const [a, b, c, d, e] =
    evaluate(`function choose(){if(flag){const suffix='ERS';return 'US'+suffix}return 'USERS'}
 function uncertain(){if(flag)return {x:1,key:'A'};return {x:2,key:'A'}}
 const a=choose()
 const b=uncertain()
 const c=false&&sideEffect()
 const d=null??'fallback'
 const e=0||'zero'`);
  assert.equal(a, "USERS");
  assert.equal(b.read("key"), "A");
  assert.ok(b.read("x") instanceof Failure);
  assert.deepEqual([c, d, e], [false, "fallback", "zero"]);
});
test("callbacks use captured bindings and per-call arguments without executing application statements", () => {
  const [a, b, c] =
    evaluate(`function names(prefix){return ['x','y'].map((name,i)=>prefix+name+i)}
 function apply(callback,x){return callback(x)}
 const a=names('A')
 const b=apply(x=>x+'_ID','USER')
 const c=apply(x=>{effect();return x},'ignored')`);
  assert.deepEqual(a, ["Ax0", "Ay1"]);
  assert.equal(b, "USER_ID");
  assert.ok(c instanceof Failure);
});
test("cross-file mutator provenance appears without printing values", () => {
  const files = {
    "main.ts":
      "import {change} from './mutate';const key={token:'HIDDEN'};change(key);key.token",
    "mutate.ts": "export function change(o){\n o.token='OTHER'\n}",
  };
  const lang = new Language(files, "", Object.keys(files), () => {});
  const expr = lang.program
    .getSourceFile("/v/main.ts")
    .statements.at(-1).expression;
  const t = lang.trace(expr);
  assert.ok(t.value instanceof Failure);
  assert.ok(t.sites.some((p) => p.file === "mutate.ts" && p.line === 2));
  assert.doesNotMatch(JSON.stringify(t.sites), /HIDDEN|OTHER/);
});
test("effectful guards and conditionally present fields cannot establish a shared registration", () => {
  const results =
    evaluate(`function choose(){if(run()===1)return 'X';return 'X'}
 const a=choose()
 const b=run()?'K':'K'
 const c=flag?{provide:'K',useValue:undefined}:{provide:'K'}`);
  assert.ok(results.every((x) => x instanceof Failure));
});
test("a default parameter value that a followed function passes on has no call of its own", () => {
  for (const source of [
    "const opts={a:1};function each(run,value=opts){run(value)};each((v)=>{lib(v)});const a=opts",
    "const opts={a:1};function inner(o){lib(o)};function outer(run=inner,value=opts){run(value)};outer();const a=opts",
    "const opts={a:1};wrap(function(run,value=opts){});function each(run,value=opts){run(value)};each((v)=>{lib(v)});const a=opts",
  ])
    assert.doesNotThrow(() => evaluate(source), source);
});
