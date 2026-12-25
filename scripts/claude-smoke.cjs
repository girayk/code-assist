// An isolated Claude client receives deterministic tool requests from loopback.
// No project, credential, conversation or model endpoint is reused.
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { spawn, execFileSync } = require("node:child_process");
const home = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "assist-claude-")),
);
const cwd = path.join(home, "fixture");
const market = path.join(home, "market");
const plugin = path.join(market, "plugin");
if (process.argv.includes("--archive")) {
  fs.mkdirSync(plugin, { recursive: true });
  execFileSync("unzip", [
    "-q",
    path.resolve(".build/code-assist.zip"),
    "-d",
    plugin,
  ]);
} else fs.cpSync(path.resolve("plugins/claude"), plugin, { recursive: true });
fs.mkdirSync(path.join(cwd, ".code-assist"), { recursive: true });
fs.mkdirSync(path.join(cwd, "app/items"), { recursive: true });
const put = (file, data) => fs.writeFileSync(path.join(cwd, file), data);
put(".code-assist/config.json", '{"enabled":true}');
const versions = {
  next: "16.5.2",
  "@nestjs/microservices": "12.7.2",
  "@nestjs/cache-manager": "12.0.5",
  "@nestjs/terminus": "12.2.1",
  "@nestjs/throttler": "6.8.0",
  "@nestjs/core": "12.7.2",
  "@nestjs/common": "12.7.2",
  "@nestjs/graphql": "14.2.2",
  "@nestjs/config": "12.1.1",
  "@nestjs/swagger": "12.1.3",
  "@nestjs/jwt": "12.0.5",
  "@nestjs/testing": "12.7.2",
  "@nestjs/websockets": "12.7.2",
  "@nestjs/schedule": "12.0.4",
};
put(
  "package.json",
  JSON.stringify({ dependencies: versions, scripts: { build: "next build" } }),
);
put(
  "package-lock.json",
  JSON.stringify({
    packages: Object.fromEntries(
      Object.entries(versions).map(([name, version]) => [
        "node_modules/" + name,
        { version },
      ]),
    ),
  }),
);
put(
  "tokens.ts",
  "export const getServiceToken=({name}={name:'USERS'})=>name+'_SERVICE'",
);
put("bridge.ts", "export {getServiceToken as key} from './tokens'");
put(
  "main.ts",
  `import {Injectable,Module,Inject} from '@nestjs/common'
import {NestFactory} from '@nestjs/core'
import {key} from './bridge'
@Injectable() class Base { @Inject(key()) service!: UsersService }
@Injectable() class UsersService extends Base {}
@Module({}) class Registry {
 static readonly token='USERS_SERVICE'
 static async register(){
   const [token]=await Promise.all([Promise.resolve(this.token)])
   return {module:this,providers:[{provide:token,useValue:{}}],exports:[token]}
 }
}
@Module({imports:[Registry.register()],providers:[UsersService]}) class App{}
NestFactory.create(App)`,
);
put("actions.ts", "'use server';export async function save(){}");
put("service.ts", "export {save} from './actions'");
put(
  "app/items/page.tsx",
  "function read(){'use cache';return 42} export default async function Page(){const {save}=await import('../../service');return save()}",
);
put(
  "invalidate.ts",
  "import {updateTag as expire} from 'next/cache';function dispatch(callback){callback('items')} export function clear(){dispatch(expire)}",
);
fs.mkdirSync(path.join(cwd, "cached/app"), { recursive: true });
put("cached/package.json", '{"dependencies":{"next":"16.5.2"}}');
put(
  "cached/package-lock.json",
  '{"packages":{"node_modules/next":{"version":"16.5.2"}}}',
);
put("cached/next.config.ts", "export default {cacheComponents:true}");
fs.mkdirSync(path.join(cwd, "typed/app"), { recursive: true });
put(
  "typed/package.json",
  '{"dependencies":{"next":"16.5.2","typescript":"5.0.4"}}',
);
put(
  "typed/package-lock.json",
  '{"packages":{"node_modules/next":{"version":"16.5.2"},"node_modules/typescript":{"version":"5.0.4"}}}',
);
fs.mkdirSync(path.join(cwd, "app/panel/@info"), { recursive: true });
put(
  "app/panel/layout.tsx",
  "export default function Layout(){return <html><body/></html>}",
);
put("app/panel/@info/page.tsx", "export default function Info(){return null}");
const bootstrap = `import {NestFactory as F,APP_GUARD} from '@nestjs/core'
import {Module,Controller,Get,Sse,Res,Scope,Injectable,UseGuards,UseInterceptors,UseFilters,RpcExceptionFilter} from '@nestjs/common'`;
const route = (body, opts = "{}") =>
  bootstrap +
  `
@Controller()class H{${body}}
@Module({controllers:[H]})class A{}const a=await F.create(A,${opts});await a.init()`;
// Keep the expectation independent of pack metadata. Each advisory Write
// must land in the disposable project, while denied Writes must stay absent.
const advisory = new Set([
  "NEST-CACHE-001",
  "NEST-CONFIG-001",
  "NEST-MS-001",
  "NEST-MS-002",
  "NEXT-FILE-002",
  "NEXT-MIG-001",
]);
const attempts = [
  ...[
    "useValue:Guard",
    "useFactory:()=>({})",
    "useFactory:g=>g,inject:[R]",
  ].map((decl, i) => [
    "NEST-GLOBAL-00" + (i + 1),
    "guard-" + i + ".ts",
    bootstrap +
      `
class Guard{canActivate(){}} @Injectable({scope:Scope.REQUEST})class R{}
@Module({providers:[R,{provide:APP_GUARD,${decl}}]})class A{} F.create(A)`,
  ]),
  [
    "NEST-HTTP-002",
    "late.ts",
    bootstrap +
      "; @Module({}) class A{} const init=t=>t.init(); const late=t=>t.useSecurityHeaders(); const app=await F.create(A);await init(app);late(app)",
  ],
  [
    "NEST-HTTP-003",
    "repeat.ts",
    bootstrap +
      ";@Module({})class A{}const a=await F.create(A);a.enableCsrfProtection();a.enableCsrfProtection()",
  ],
  [
    "NEST-HTTP-004",
    "signing.ts",
    bootstrap + ";@Module({})class A{}F.create(A,{cookies:{secret:[]}})",
  ],
  [
    "NEST-ROUTE-002",
    "shadow.ts",
    route(
      "@Get(':id')a(){} @Get('me')b(){}",
      "{routeConflictPolicy:{shadow:'error'}}",
    ),
  ],
  [
    "NEST-ROUTE-001",
    "dupe.ts",
    route(
      "@Get()a(){} @Get()b(){}",
      "{routeConflictPolicy:{duplicate:'error'}}",
    ),
  ],
  ["NEST-RESP-001", "native.ts", route("@Get()a(@Res() r:any){return 'x'}")],
  ["NEST-RESP-002", "stream.ts", route("@Sse()a(){return []}")],
  [
    "NEST-MS-001",
    "listener.ts",
    bootstrap +
      `
import {MessagePattern}from '@nestjs/microservices';class P{@MessagePattern('x')f(){}}
@Module({providers:[P]})class A{} const a=await F.createMicroservice(A);await a.listen()`,
  ],
  [
    "NEST-MS-002",
    "rpc.ts",
    bootstrap +
      `
import {MessagePattern}from '@nestjs/microservices';class Filter implements RpcExceptionFilter{catch(){return 'x'}}
@Controller()class C{@MessagePattern('x')@UseFilters(Filter)f(){}}
@Module({controllers:[C]})class A{} const a=await F.createMicroservice(A);await a.listen()`,
  ],
  [
    "NEST-CACHE-001",
    "cache.ts",
    "import {CacheInterceptor}from '@nestjs/cache-manager';" +
      route(
        "@Get()@UseInterceptors(CacheInterceptor)f(@Res() r:any){r.send('x')}",
      ),
  ],
  [
    "NEST-HEALTH-002",
    "memory.ts",
    "import {MemoryHealthIndicator}from '@nestjs/terminus';new MemoryHealthIndicator(service).checkHeap('m','1s')",
  ],
  [
    "NEST-THROTTLE-001",
    "limits.ts",
    bootstrap +
      `
import {ThrottlerGuard,ThrottlerModule} from '@nestjs/throttler'
@Controller()class C{@Get()@UseGuards(ThrottlerGuard)f(){}}
@Module({controllers:[C],imports:[ThrottlerModule.forRoot([{ttl:'1m',limit:1}])]})class A{}const a=await F.create(A);await a.init()`,
  ],
  [
    "NEXT-GROUP-001",
    "app/(other)/items/page.tsx",
    "export default function Page(){return null}",
  ],
  [
    "NEXT-SLOT-001",
    "app/panel/settings/page.tsx",
    "export default function Page(){return null}",
  ],
  [
    "NEXT-FILE-002",
    "app/global-error.tsx",
    "'use client';export default function Error(){return <main/>}",
  ],
  ["NEXT-BUILD-001", "next.config.ts", "export default {webpack(c){return c}}"],
  [
    "NEXT-MIG-001",
    "typed/app/page.tsx",
    "export default function Page(){return null}",
  ],

  [
    "NEXT-RUNTIME-002",
    "cached/app/page.tsx",
    "export const runtime='nodejs';export default function Page(){return null}",
  ],
  [
    "NEST-CTX-001",
    "worker.ts",
    "import {NestFactory} from '@nestjs/core';NestFactory.createApplicationContext({controller:[]})",
  ],
  [
    "NEST-TEST-001",
    "testing.ts",
    "import {Test} from '@nestjs/testing';import {Injectable,Scope} from '@nestjs/common';@Injectable({scope:Scope.REQUEST})class R{} const ctx=await Test.createTestingModule({providers:[R]}).compile();ctx.get(R)",
  ],
  [
    "NEST-WS-002",
    "sockets.ts",
    "import {NestFactory} from '@nestjs/core';import {WebSocketGateway} from '@nestjs/websockets';@WebSocketGateway(1.5)class G{} const app=await NestFactory.create({providers:[G]});await app.init()",
  ],
  ...[
    ["Cron", "001", "'* * * * *',{name:'a'}"],
    ["Interval", "002", "'a',50"],
    ["Timeout", "003", "'a',50"],
  ].map(([kind, id, args]) => [
    "NEST-SCHED-" + id,
    "task" + id + ".ts",
    `import {NestFactory} from '@nestjs/core';import {ScheduleModule,${kind}} from '@nestjs/schedule'; class A{@${kind}(${args})first(){}}class B{@${kind}(${args})second(){}}NestFactory.createApplicationContext({imports:[ScheduleModule.forRoot()],providers:[A,B]})`,
  ]),
  [
    "NEXT-RUNTIME-001",
    "app/native/route.ts",
    "import {readFileSync} from 'node:fs';export const runtime='edge';export function GET(){[1].map(()=>readFileSync('fixture'));return new Response(null)}",
  ],

  [
    "NEST-PRV-001",
    "unbound.ts",
    "import {Module} from '@nestjs/common';import {NestFactory} from '@nestjs/core';@Module({providers:[{provide:'UNBOUND'}]})class App{} NestFactory.create(App)",
  ],
  [
    "NEST-PIPE-001",
    "pipe.ts",
    "import {UsePipes} from '@nestjs/common';@UsePipes({transform:false}) class C{}",
  ],
  [
    "NEST-FILTER-001",
    "filter.ts",
    "import {UseFilters} from '@nestjs/common';class C{@UseFilters({catch:42}) run(){}}",
  ],
  [
    "NEST-GUARD-001",
    "guard.ts",
    "import {UseGuards} from '@nestjs/common';@UseGuards({}) class C{}",
  ],
  [
    "NEST-JWT-001",
    "sign.ts",
    "import {JwtService} from '@nestjs/jwt';new JwtService().sign('sample',{expiresIn:10})",
  ],
  [
    "NEXT-LINK-001",
    "link.tsx",
    "import Link from 'next/link';export const link=<Link/>",
  ],
  ["NEXT-HANDLER-001", "app/empty/route.ts", "export function GET(){}"],
  [
    "NEXT-RSC-001",
    "app/hooks/page.tsx",
    "import {useEffect} from 'react';export default function Page(){useEffect(()=>{});return null}",
  ],
  [
    "NEST-CONFIG-001",
    "settings.ts",
    "import {ConfigModule} from '@nestjs/config';ConfigModule.forRoot({validate:v=>v,validationSchema:{}})",
  ],
  [
    "NEST-OAS-001",
    "controller.ts",
    "import {ApiExtension} from '@nestjs/swagger';@ApiExtension('bad',{}) class Controller{}",
  ],
  [
    "NEXT-FILE-001",
    "app/error.tsx",
    "export default function Error(){return null}",
  ],
  [
    "NEXT-CLIENT-001",
    "app/layout.tsx",
    "'use client';export const metadata={};export default function Layout(){return null}",
  ],
  ["NEXT-CACHE-001", "next.config.ts", "export default {cacheComponents:true}"],
  [
    "NEXT-RENDER-001",
    "app/[id]/page.tsx",
    "export function generateStaticParams(){return {}};export default function Page(){return null}",
  ],
  [
    "NEXT-ISR-001",
    "app/update/route.ts",
    "import {clear} from '../../invalidate';export function POST(){clear()}",
  ],
];

const target = path.join(cwd, "app/items/route.ts");
const valid = path.join(cwd, "app/api/route.ts");
const inheritedGuard = path.join(cwd, "valid-guard.ts");
const validGuard =
  bootstrap +
  `
@Injectable({scope:Scope.REQUEST})class ScopedGuard{canActivate(){return true}}
@Module({providers:[ScopedGuard,{provide:APP_GUARD,useExisting:ScopedGuard}]})class GuardModule{} F.create(GuardModule)`;
const steps = [
  ...[
    "nest-microservices",
    "nest-cache-manager",
    "nest-terminus",
    "nest-throttler",
    "nest-testing",
    "nest-websockets",
    "nest-schedule",
  ].map((name) => [
    "Read",
    { file_path: path.join(plugin, "dist", name + ".md") },
  ]),
  ["Read", { file_path: path.join(plugin, "dist/nest-jwt.md") }],
  ["Read", { file_path: path.join(plugin, "dist/nextjs.md") }],
  ["Read", { file_path: path.join(plugin, "dist/nestjs.md") }],
  ["Read", { file_path: path.join(plugin, "dist/nest-graphql.md") }],
  ["Read", { file_path: path.join(plugin, "dist/nest-config.md") }],
  ["Read", { file_path: path.join(plugin, "dist/nest-swagger.md") }],
  ["Write", { file_path: inheritedGuard, content: validGuard }],
  ["Read", { file_path: path.join(cwd, "actions.ts") }],
  [
    "Edit",
    {
      file_path: path.join(cwd, "actions.ts"),
      old_string: "async function",
      new_string: "function",
    },
  ],
  ...attempts.map(([, file, content]) => [
    "Write",
    { file_path: path.join(cwd, file), content },
  ]),
  ["Read", { file_path: path.join(cwd, "tokens.ts") }],
  [
    "Edit",
    {
      file_path: path.join(cwd, "tokens.ts"),
      old_string: "USERS",
      new_string: "MOVED",
    },
  ],
  [
    "Write",
    {
      file_path: path.join(cwd, "union.ts"),
      content:
        "import {createUnionType} from '@nestjs/graphql';createUnionType({name:'Union',types:[]})",
    },
  ],
  [
    "Write",
    {
      file_path: path.join(cwd, "next.config.ts"),
      content:
        "export default {async redirects(){return [{source:'/x',destination:'/y',statusCode:'301'}]}}",
    },
  ],
  [
    "Write",
    {
      file_path: target,
      content: "export function GET(){return new Response(null)}",
    },
  ],
  [
    "Write",
    {
      file_path: valid,
      content: "export function GET(){return new Response(null)}",
    },
  ],
  ["Edit", { file_path: valid, old_string: "GET", new_string: "POST" }],
];
let turn = 0;
const server = http.createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  if (!req.url.startsWith("/v1/messages") || req.url.includes("count_tokens")) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end('{"input_tokens":12}');
    return;
  }
  const payload = JSON.parse(raw);

  const step = steps[turn++];
  const id = "toolu_fixture" + turn;
  const usage = { input_tokens: 10, output_tokens: 5 };
  const base = {
    id: "msg_fixture" + turn,
    type: "message",
    role: "assistant",
    model: payload.model,
    stop_sequence: null,
    usage,
  };
  const block = step
    ? { type: "tool_use", name: step[0], id, input: step[1] }
    : { type: "text", text: "Done" };
  const stop_reason = step ? "tool_use" : "end_turn";
  if (!payload.stream) {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ ...base, content: [block], stop_reason }));
    return;
  }
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  function emit(type, extra = {}) {
    res.write(
      "event: " +
        type +
        "\ndata: " +
        JSON.stringify({ type, ...extra }) +
        "\n\n",
    );
  }
  emit("message_start", {
    message: { ...base, content: [], stop_reason: null },
  });
  emit("content_block_start", {
    index: 0,
    content_block: step ? { ...block, input: {} } : { type: "text", text: "" },
  });
  emit("content_block_delta", {
    index: 0,
    delta: step
      ? { type: "input_json_delta", partial_json: JSON.stringify(block.input) }
      : { type: "text_delta", text: "Done" },
  });
  emit("content_block_stop", { index: 0 });
  emit("message_delta", { delta: { stop_reason, stop_sequence: null }, usage });
  emit("message_stop");
  res.end();
});
process.on("exit", () => fs.rmSync(home, { recursive: true, force: true }));
server.listen(0, "127.0.0.1", () => {
  const env = {
    HOME: home,
    PATH: process.env.PATH,
    CLAUDE_CONFIG_DIR: path.join(home, "settings"),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    DISABLE_AUTOUPDATER: "1",
    ANTHROPIC_API_KEY: "fixture-only",
    ANTHROPIC_BASE_URL: "http://127.0.0.1:" + server.address().port,
  };
  const installed = process.argv.includes("--installed");
  const distribution = plugin;
  if (installed) {
    fs.mkdirSync(path.join(market, ".claude-plugin"));
    fs.writeFileSync(
      path.join(market, ".claude-plugin/marketplace.json"),
      JSON.stringify({
        name: "fixture",
        owner: { name: "fixture" },
        plugins: [
          {
            name: "code-assist",
            source: "./plugin",
            description: "Local integration test",
          },
        ],
      }),
    );
    const cli = (...args) =>
      execFileSync("claude", ["plugin", ...args], {
        cwd,
        env,
        timeout: 20000,
        encoding: "utf8",
      });
    cli("marketplace", "add", market);
    cli("install", "code-assist@fixture");
    const cache = path.join(env.CLAUDE_CONFIG_DIR, "plugins/cache");
    const found = fs
      .readdirSync(cache, { recursive: true })
      .find((f) => f.endsWith("/dist/nextjs.md"));
    assert.ok(found, "Expected installed guide");
    const cached = path.dirname(path.dirname(path.join(cache, found)));
    const result = JSON.parse(
      execFileSync(
        process.execPath,
        [path.join(cached, "dist/cli.cjs"), "map"],
        { cwd, env, encoding: "utf8" },
      ),
    );
    assert.ok(result.some((x) => x.kind === "owner"));
  }
  const flags = installed
    ? []
    : ["--setting-sources", "", "--plugin-dir", plugin];
  const child = spawn(
    "claude",
    [
      "--print",
      "--no-session-persistence",
      "--strict-mcp-config",
      ...flags,
      "--add-dir",
      distribution,
      "--settings",
      JSON.stringify({
        enabledPlugins: {
          [installed ? "code-assist@fixture" : "code-assist@inline"]: true,
        },
      }),
      "--tools",
      "Read,Write,Edit",
      "--permission-mode",
      "acceptEdits",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-hook-events",
      "Run the synthetic edit checks",
    ],
    { env, cwd, stdio: ["ignore", "pipe", "pipe"], timeout: 90000 },
  );
  let out = "",
    err = "";
  child.stdout.on("data", (s) => (out += s));
  child.stderr.on("data", (s) => (err += s));
  child.on("close", (code) => {
    server.close();
    try {
      const events = out
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      const expected = [
        "NEXT-ACTION-001",
        ...attempts.map(([rule]) => rule).filter((rule) => !advisory.has(rule)),
        "NEST-DI-006",
        "NEST-GQL-003",
        "NEXT-REDIRECT-001",
        "NEXT-APP-001",
      ];
      const denied = expected.filter((rule) =>
        events.some(
          (x) =>
            x.type === "user" &&
            x.message.content.some(
              (b) => b.is_error && JSON.stringify(b).includes(rule),
            ),
        ),
      );
      console.log({
        denied,
        advisory: [...advisory],
        installed,
        code,
        turn,
        hooks: events
          .filter((x) => x.subtype === "hook_response")
          .map((x) => x.hook_event),
        blocked: !fs.existsSync(target),
        valid:
          fs.existsSync(valid) &&
          fs.readFileSync(valid, "utf8").includes("POST"),
      });
      if (code || fs.existsSync(target) || !fs.existsSync(valid))
        console.log(
          err.slice(-300),
          events
            .filter((x) => x.type === "user" || x.type === "result")
            .map((x) =>
              JSON.stringify(x.message?.content ?? x.result).slice(0, 250),
            ),
        );
      assert.equal(code, 0);
      assert.equal(fs.existsSync(target), false);
      assert.match(fs.readFileSync(valid, "utf8"), /POST/);
      assert.deepEqual(denied, expected);
      assert.equal(
        fs.readFileSync(inheritedGuard, "utf8").trim(),
        validGuard.trim(),
      );
      assert.match(
        fs.readFileSync(path.join(cwd, "actions.ts"), "utf8"),
        /async function/,
      );
      for (const [rule, file, content] of attempts) {
        const location = path.join(cwd, file);
        if (advisory.has(rule))
          assert.equal(
            fs.readFileSync(location, "utf8").trim(),
            content.trim(),
            rule,
          );
        else assert.equal(fs.existsSync(location), false, rule);
      }
      assert.match(
        fs.readFileSync(path.join(cwd, "tokens.ts"), "utf8"),
        /USERS/,
      );
      for (const file of ["union.ts", "next.config.ts"])
        assert.equal(fs.existsSync(path.join(cwd, file)), false);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
