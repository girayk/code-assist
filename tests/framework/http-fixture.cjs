const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const ts = require("typescript");
const { assess, temporary } = require("./runtime.cjs");
const imports = `import 'reflect-metadata'
import {NestFactory,APP_GUARD} from '@nestjs/core'
import {Controller,Get,Module,Res,Version,VersioningType,Sse,Injectable,Inject,Scope} from '@nestjs/common'
import {Transport,MessagePattern} from '@nestjs/microservices'
import {of} from 'rxjs'`;
function probe(
  title,
  {
    declarations = "",
    members = "",
    options = "",
    steps = "await app.init()",
    method = "create",
    start,
    rule,
    error,
    importError,
    verify,
    compilerConfig,
  } = {},
) {
  test(title, { timeout: 20000 }, async () => {
    const src =
      imports +
      `
 ${declarations}
 @Module({${members}})class App{}
 export let current
 async function bootstrap(){
 const app=await ${start ?? `NestFactory.${method}(App,{logger:false,abortOnError:false,${options}})`}
 current=app
 ${steps}
 return app
 }
 let resolve,reject
 export const ready=new Promise((yes,no)=>{resolve=yes;reject=no})
 bootstrap().then(resolve,reject)`;
    const result = ts.transpileModule(src, {
      fileName: "app.ts",
      reportDiagnostics: true,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ES2022,
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
        ...compilerConfig,
      },
    });
    assert.deepEqual(
      result.diagnostics.map((x) => x.messageText),
      [],
    );
    const f = temporary("nest");
    let mod;
    try {
      f.write({ "app.mjs": result.outputText });
      const loading = import(pathToFileURL(path.join(f.dir, "app.mjs")).href);
      if (importError) await assert.rejects(loading, importError);
      else {
        mod = await loading;
        if (error) await assert.rejects(mod.ready, error);
        else await mod.ready;
      }
      const files = { "app.ts": src };
      if (compilerConfig)
        files["tsconfig.json"] = JSON.stringify({
          compilerOptions: compilerConfig,
        });
      const report = assess(files, rule ? [rule] : []);
      if (verify) await verify(mod.current, report);
    } finally {
      try {
        await mod?.current?.close();
      } finally {
        f.close();
      }
    }
  });
}
const listen = "await app.listen(0,'127.0.0.1')";
async function get(app, path) {
  const url = await app.getUrl();
  const res = await fetch(url + path, { signal: AbortSignal.timeout(3000) });
  return [res.status, await res.text()];
}
function http(title, body, extra = {}) {
  probe(title, {
    declarations: "@Controller('users')class C{" + body + "}",
    members: "controllers:[C]",
    ...extra,
  });
}
module.exports = { probe, http, get, listen };
