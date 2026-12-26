const { analyze, findingKey } = require("../.build/engine");
const { rules } = require("../.build/pack");
const fixture = require("./site-fixture.cjs");
const selectorExamples = require("./selector-pack-fixture.cjs");
const packs = require("./bundled-packs.cjs");
const deps = Object.assign(
  { typescript: "5.0.4", vitest: "4.0.0" },
  ...packs.map((p) => ({ [p.dependency]: p.version, ...p.requires })),
);
const files = {
  "batch-checks.ts": `import {ExecutionContextHost} from '@nestjs/core/internal'
import {Reflector} from '@nestjs/core'
import {StandardSchemaValidationPipe,ValidationPipe,StandardSchemaSerializerInterceptor,Logger} from '@nestjs/common'
import {AsyncLocalStorage} from 'node:async_hooks'
import {ClientKafka,getGrpcPackageDefinition} from '@nestjs/microservices'
import {OnEvent} from '@nestjs/event-emitter'
import {ResolveField} from '@nestjs/graphql'
import {MongooseModule} from '@nestjs/mongoose'
new StandardSchemaValidationPipe({exceptionFactory:true})
new ValidationPipe({exceptionFactory:'not callable'})
new StandardSchemaSerializerInterceptor(new Reflector(),{schema:{'~standard':{validate:false}}})
new ExecutionContextHost(null).switchToHttp().getRequest()
const reader=new Reflector();reader.getAllAndOverride('roles',null);reader.get(null,{})
const storage=new AsyncLocalStorage();storage.run({},false);storage.exit(1)
class Custom extends Logger{} Logger.overrideLogger(new Custom())
new ClientKafka({client:null})
getGrpcPackageDefinition({protoPath:'demo.proto',packageDefinition:{}})
class Handler{@OnEvent('start') field=1; @ResolveField() get data(){return 1}}
MongooseModule.forFeature(null)`,
  "global-visibility.ts": `import {Module,Global,Inject} from '@nestjs/common';import {NestFactory} from '@nestjs/core'
  @Global()@Module({providers:[{provide:'port',useValue:42}]})class Shared{}
  class ReaderBase{constructor(@Inject('port')p?:unknown){}} class Reader extends ReaderBase{constructor(){super()}}
  @Module({providers:[Reader]})class Consumer{}
  @Module({imports:[Shared,Consumer]})class Root{}
  NestFactory.createApplicationContext(Root)`,
  "app-services.ts": `import {Module} from '@nestjs/common';import {NestFactory,DiscoveryModule,DiscoveryService,LazyModuleLoader} from '@nestjs/core'
  class Listener{onApplicationShutdown(){}}
  @Module({imports:[DiscoveryModule],providers:[Listener]})class Root{}
  const app=await NestFactory.createApplicationContext(Root)
  app.enableShutdownHooks('SIGTERM')
  app.get(DiscoveryService).getControllers({include:42})
  const loader=app.get(LazyModuleLoader)
  await loader.load(()=>undefined)`,
  "rate.ts": `import {NestFactory} from '@nestjs/core';import {Controller,Module,UseGuards,Get} from '@nestjs/common';import {ThrottlerGuard,ThrottlerModule} from '@nestjs/throttler'
 @Controller()class H{@Get()@UseGuards(ThrottlerGuard)f(){}}
 @Module({controllers:[H],imports:[ThrottlerModule.forRoot([{limit:3,ttl:'one minute'}])]})class M{} const app=await NestFactory.create(M);await app.init()`,
  "memory.ts":
    "import {MemoryHealthIndicator}from '@nestjs/terminus';new MemoryHealthIndicator(service).checkHeap('h','1s')",
  "messages.ts": `import {NestFactory} from '@nestjs/core';import {Controller,Module,UseFilters,RpcExceptionFilter} from '@nestjs/common';import {MessagePattern} from '@nestjs/microservices'
class Bad implements RpcExceptionFilter{catch(){return 'x'}}
class P{@MessagePattern('p')a(){}}
@Controller()class H{@UseFilters(Bad)@MessagePattern('h')a(){}}
@Module({controllers:[H],providers:[P]})class M{}
const app=await NestFactory.createMicroservice(M);await app.listen()`,
  "native.ts": `import {NestFactory} from '@nestjs/core';import {Controller,Module,Get,UseInterceptors,Res} from '@nestjs/common';import {CacheInterceptor} from '@nestjs/cache-manager'
@Controller()class H{@UseInterceptors(CacheInterceptor)@Get()a(@Res() r:any){r.send('ok')}}
@Module({controllers:[H]})class M{} const app=await NestFactory.create(M);await app.init()`,
  "app/(a)/public/page.tsx": "export default function A(){}",
  "app/(b)/public/page.tsx": "export default function B(){}",
  "app/global-error.tsx":
    "'use client';export default function E(){return <main/>}",
  "app/dashboard/layout.tsx":
    "export default function Layout({children}){return <html><body>{children}</body></html>}",
  "app/dashboard/@info/page.tsx": "export default function Info(){}",
  "app/dashboard/settings/page.tsx": "export default function Settings(){}",
  "parameter.ts": `import {Controller,Get,Param,ParseEnumPipe} from '@nestjs/common'
  @Controller('items')class C{@Get(':key') read(@Param('key',new ParseEnumPipe(null)) key:string){return key}}`,
  "http.ts": `import {Module,Controller,Get,Res,Sse,Version,VERSION_NEUTRAL,VersioningType} from '@nestjs/common';import {NestFactory as F} from '@nestjs/core'
@Controller('x')class C{@Get() @Version(VERSION_NEUTRAL) a(@Res() res:any){return 'x'} @Get() @Version(VERSION_NEUTRAL) b(){} @Sse('s')async s(){return []} @Get(':id')byId(){} @Get('me')self(){}}
@Module({controllers:[C]})class App{} const app=await F.create(App,{routeConflictPolicy:{duplicate:'error',shadow:'error'}});app.enableVersioning({type:VersioningType.URI,defaultVersion:'1'});app.useSecurityHeaders();app.useSecurityHeaders();await app.init();app.enableCsrfProtection();F.create(App,{cookies:{secret:[]}})`,
  "global.ts": `import {Module,Injectable,Scope} from '@nestjs/common';import {APP_GUARD,NestFactory} from '@nestjs/core'
 class Guard{canActivate(){}} @Injectable({scope:Scope.REQUEST})class R{}
 @Module({providers:[R,{provide:APP_GUARD,useValue:Guard},{provide:APP_GUARD,useFactory:()=>({})},{provide:APP_GUARD,useFactory:g=>g,inject:[R]}]})class Root{}
 NestFactory.create(Root)`,
  "config-case/package.json": '{"dependencies":{"next":"16.5.2"}}',
  "config-case/next.config.js":
    "module.exports={pageExtensions:[],distDir:'  ',basePath:'bad/',target:'serverless',output:'standalone'}",
  "isolate/package.json": '{"dependencies":{"next":"16.5.2"}}',
  "isolate/app/example/page.js": "export default function Page(){return null}",
  "isolate/app/example/loading.js": "export default 42",
  "isolate/instrumentation.ts": "export const register=42",
  "isolate/app/route.ts":
    "import {readFileSync} from 'node:fs';export const runtime='edge';export function GET(){readFileSync('fixture');return new Response(null)}",
  "socket.ts":
    "import {WebSocketGateway} from '@nestjs/websockets';import {NestFactory} from '@nestjs/core';@WebSocketGateway(3.5)class G{} const app=await NestFactory.create({providers:[G]});await app.init()",
  "jobs.ts": `import {ScheduleModule,Cron,Interval,Timeout} from '@nestjs/schedule';import {NestFactory} from '@nestjs/core'
 class A{@Cron('* * * * *',{name:'x'})a(){} @Interval('x',1)b(){} @Timeout('x',1)c(){}}
 class B{@Cron('* * * * *',{name:'x'})a(){} @Interval('x',1)b(){} @Timeout('x',1)c(){}}
 NestFactory.createApplicationContext({imports:[ScheduleModule.forRoot()],providers:[A,B]})`,
  "testing.ts":
    "import {Test} from '@nestjs/testing';import {Scope,Injectable} from '@nestjs/common';@Injectable({scope:Scope.TRANSIENT})class R{} const t=await Test.createTestingModule({providers:[R]}).compile();t.get(R)",
  "context.ts":
    "import {NestFactory} from '@nestjs/core';NestFactory.createApplicationContext({controller:[]})",
  "extensions.ts": `import {Module} from '@nestjs/common';import {NestFactory} from '@nestjs/core'
 import {Processor,QueueEventsListener} from '@nestjs/bullmq';import {CommandHandler,QueryHandler} from '@nestjs/cqrs';import {JwtService} from '@nestjs/jwt'
 class Message{} @Processor('jobs')class P{} @QueueEventsListener('jobs')class E{} @CommandHandler(Message)class C{} @QueryHandler(Message)class Q{}
 @Module({providers:[P,E,C,Q]})class App{} NestFactory.create(App)
 new JwtService().sign('test',{expiresIn:2})`,
  "app/other/route.ts": "export function POST(){return {ok:true}}",
  "app/(store)/cart/page.tsx": "export default function Page(){return null}",
  "app/(store)/layout.tsx": "export default function Layout(){return <main/>}",
  "app/view/page.tsx":
    "import Script from 'next/script';import {useEffect} from 'react';export default async function Page(){useEffect(()=>{});const data=await fetch('/x',{cache:'no-store',next:{revalidate:3}});return <Script strategy='beforeInteractive'/>}",
  "app/(public)/@modal/(..)post/page.tsx": "export default function Page(){}",
  "pages/server.ts": "export function getServerSideProps(){}",
  "link.tsx": "import Link from 'next/link';export const broken=<Link/>",
  "items.ts": `import {UseGuards,UsePipes,UseFilters,UseInterceptors,Module} from '@nestjs/common';import {NestFactory} from '@nestjs/core'
@UseGuards({}) @UseInterceptors({}) class Bad{}
@UsePipes({transform:false}) class InvalidPipe{}
class InvalidFilter{@UseFilters({catch:42}) run(){}}
@Module({})class App{}
const app=await NestFactory.create(App);app.useGlobalGuards({});app.useGlobalPipes({});app.useGlobalInterceptors({})`,
  "bootstrap.ts": `import {Controller,Module,Injectable,Scope,Get,MiddlewareConsumer} from '@nestjs/common';import {NestFactory} from '@nestjs/core'
@Injectable({scope:Scope.REQUEST})class R{} @Injectable({scope:Scope.TRANSIENT})class T{}
class Invalid{} @Controller({host:[0]})class C{@Get()read(){}}
@Module({providers:[R,T],controllers:[C,Invalid]})class App{configure(c:MiddlewareConsumer){c.apply({}).forRoutes('*')}}
const app=await NestFactory.create(App);app.get(R);app.get(T)`,
  "binding.ts": `import {Module} from '@nestjs/common';import {NestFactory} from '@nestjs/core'
@Module({providers:[{provide:'none'}]})class Unbound{}
@Module({exports:['missing'],providers:['A','B','C','D','E'].map((provide,i)=>({provide,useFactory:()=>1,inject:[['B','A','D','E','C'][i]]}))})class Rings{}
NestFactory.create(Unbound);NestFactory.create(Rings)`,
  "package.json": JSON.stringify({
    dependencies: deps,
    engines: { node: "18.x" },
    scripts: {
      build: "next build",
      test: "next experimental-test --test-runner vitest",
    },
  }),
  "package-lock.json": JSON.stringify({
    packages: {
      "cli-case": { dependencies: { "@nestjs/cli": deps["@nestjs/cli"] } },
      "config-case": { dependencies: { next: "16.5.2" } },
      isolate: { dependencies: { next: "16.5.2" } },
      ...Object.fromEntries(
        Object.entries(deps).map(([k, version]) => [
          "node_modules/" + k,
          { version },
        ]),
      ),
    },
  }),
  "nest-cli.json": '{"projects":{"server":{"sourceRoot":"src"}}}',
  "cli-case/package.json": JSON.stringify({
    dependencies: { "@nestjs/cli": deps["@nestjs/cli"] },
  }),
  "cli-case/nest-cli.json": '{"projects":{},}',
  "root.ts": `
 import {Module,Controller,Get,Catch,Injectable,Inject} from '@nestjs/common'
 import {NestFactory} from '@nestjs/core'
 @Injectable() class A {constructor(@Inject(A) self:A, @Inject('absent') other:any){} onModuleInit(){}}
 @Controller('items') class C { @Get() read(){} }
 @Catch() class F {}
 @Module({controllers:[C],providers:[A,{provide:'x',useFactory:()=>0,inject:[null]}]}) class App{}
 @Module({imports:[A,C,F,null,undefined],providers:[undefined],controllers:[undefined],exports:[undefined]}) class Invalid{}
 NestFactory.create(App);NestFactory.create(Invalid)`,
  "next.config.ts": `export default {transpilePackages:["shared"],serverExternalPackages:["shared"],webpack(c){return c},cacheComponents:true,i18n:{locales:['en'],defaultLocale:'en'},pageExtensions:['tsx','ts'],output:'export',async redirects(){return [{source:'/x',destination:'/y',statusCode:'301'}]},headers:()=>[{source:'/',headers:[]}],rewrites:()=>[{source:'/x'}]}`,
  "pages/[slug].tsx": "export function getStaticPaths(){}",
  "pages/[id]/[id].tsx": "",
  "pages/a/[...items]/bad.ts": "",
  "pages/api/x.ts": "export default function handle(){}",
  "app/(a)/@slot/[id]/page.tsx":
    "export default function Page(){};export const metadata={};export function generateMetadata(){};export function generateStaticParams(){return []}",
  "app/(a)/@slot/[id]/route.ts":
    "import {updateTag} from 'next/cache';export const runtime='edge';export function GET(){updateTag('x')}",
  "app/(a)/@slot/default.tsx": "",
  "app/loading.tsx":
    "import '../actions';export default function Loading(){'use cache';return null}",
  "actions.ts": "'use server';export const value=42",
  "app/bad/page.tsx": "export default function Page(){return null}",
  "app/bad/error.tsx": "export default function Boundary(){return null}",
  "app/client/page.tsx": "'use client';export const metadata={}",
  "app/(.)q/layout.tsx": "",
  "app/(.)q/page.tsx": "export default function Page(){return null}",
  "app/error.tsx": "'use client';export default function Error(){}",
  "proxy.ts": "export const runtime='edge'",
  "instrumentation.ts": "export function register(){}",
  "data.ts": "fetch('/x',{cache:'no-store'})",
  "image.tsx":
    "import Image from 'next/image';export const x=<Image src='https://host/a'/>",
  "config.ts":
    "import {ConfigModule} from '@nestjs/config';ConfigModule.forRoot({validate:x=>x,validationSchema:{}})",
  "api.ts":
    "import {ApiExtension} from '@nestjs/swagger';@ApiExtension('bad',{}) class C{}",
  "types.ts":
    "import {registerEnumType,createUnionType} from '@nestjs/graphql';registerEnumType(Any);createUnionType({});createUnionType({name:'X',types:[]})",
};
if (packs.some((p) => p.features?.some((f) => f.rule.id === "NEST-MIKRO-002")))
  files["mikro-orm-repositories.ts"] = `
import { Module } from '@nestjs/common';
import { InjectRepository, MikroOrmModule } from '@mikro-orm/nestjs';

class Book {}
class CatalogService {
  constructor(
    @InjectRepository(Book, 'catalog') readonly catalog: unknown,
    @InjectRepository(Book, 'archive') readonly archive: unknown,
  ) {}
}
@Module({
  imports: [MikroOrmModule.forFeature({ entities: [Book], contextName: 'catalog' })],
  providers: [CatalogService],
})
class CatalogModule {}

declare function loadArchiveEntities(): (typeof Book)[];
class ArchiveService {
  constructor(@InjectRepository(Book, 'archive') readonly archive: unknown) {}
}
@Module({
  imports: [MikroOrmModule.forFeature(loadArchiveEntities(), 'archive')],
  providers: [ArchiveService],
})
class ArchiveModule {}
`;
const nestFeatureExamples = [
  {
    rule: "NEST-TYPEORM-003",
    file: "typeorm-repository-visibility.ts",
    missing: /context: archive.*in ReportsModule/,
    source: `
import { Module } from '@nestjs/common';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
class Report {}
@Module({
  imports: [TypeOrmModule.forFeature([Report], 'reporting')],
  exports: [TypeOrmModule],
})
class SharedRepositoriesModule {}
class ReportService {
  constructor(
    @InjectRepository(Report, 'reporting') readonly reports: unknown,
    @InjectRepository(Report, 'archive') readonly archive: unknown,
  ) {}
}
@Module({ imports: [SharedRepositoriesModule], providers: [ReportService] })
class ReportsModule {}

declare function readEntities(): (typeof Report)[];
class DeferredReportService {
  constructor(@InjectRepository(Report, 'reporting') readonly reports: unknown) {}
}
@Module({
  imports: [TypeOrmModule.forFeature(readEntities(), 'reporting')],
  providers: [DeferredReportService],
})
class DeferredReportsModule {}
`,
  },
  {
    rule: "NEST-MONGOOSE-002",
    file: "mongoose-model-visibility.ts",
    missing: /context: default.*in ReportsModule/,
    source: `
import { Module } from '@nestjs/common';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { Schema } from 'mongoose';
const report = 'Report';
const schema = new Schema({});
class ReportService {
  constructor(
    @InjectModel(report) readonly reports: unknown,
    @InjectModel(report, 'default') readonly namedReports: unknown,
  ) {}
}
@Module({
  imports: [MongooseModule.forFeature([{ name: report, schema }])],
  providers: [ReportService],
})
class ReportsModule {}

declare function readModels(): { name: string; schema: Schema }[];
class DeferredReportService {
  constructor(@InjectModel(report) readonly reports: unknown) {}
}
@Module({
  imports: [MongooseModule.forFeature(readModels())],
  providers: [DeferredReportService],
})
class DeferredReportsModule {}
`,
  },
  {
    rule: "NEST-SEQUELIZE-003",
    file: "sequelize-model-visibility.ts",
    missing: /context: reporting.*in ReportsModule/,
    source: `
import { Module } from '@nestjs/common';
import { InjectModel, SequelizeModule } from '@nestjs/sequelize';
class Report {}
class PrivateReportService {
  constructor(@InjectModel(Report, 'reporting') readonly reports: unknown) {}
}
@Module({
  imports: [SequelizeModule.forFeature([Report], 'reporting')],
  providers: [PrivateReportService],
})
class PrivateModelsModule {}
class ReportService {
  constructor(@InjectModel(Report, 'reporting') readonly reports: unknown) {}
}
@Module({ imports: [PrivateModelsModule], providers: [ReportService] })
class ReportsModule {}

declare function readConnection(): string;
class DeferredReportService {
  constructor(@InjectModel(Report, 'reporting') readonly reports: unknown) {}
}
@Module({
  imports: [SequelizeModule.forFeature([Report], readConnection())],
  providers: [DeferredReportService],
})
class DeferredReportsModule {}
`,
  },
  {
    rule: "NEST-QUEUE-004",
    file: "bullmq-queue-visibility.ts",
    missing: /archive.*BullModule\.registerQueue in ReportsModule/,
    source: `
import { Module } from '@nestjs/common';
import { BullModule, InjectQueue } from '@nestjs/bullmq';
class ReportService {
  constructor(
    @InjectQueue('reports') readonly reports: unknown,
    @InjectQueue('archive') readonly archive: unknown,
  ) {}
}
@Module({
  imports: [BullModule.registerQueue({ name: 'reports', configKey: 'automation' })],
  providers: [ReportService],
})
class ReportsModule {}

declare function readQueue(): { name: string };
class DeferredReportService {
  constructor(@InjectQueue('reports') readonly reports: unknown) {}
}
@Module({
  imports: [BullModule.registerQueue(readQueue())],
  providers: [DeferredReportService],
})
class DeferredReportsModule {}
`,
  },
].filter(({ rule }) =>
  packs.some((pack) => pack.features?.some((feature) => feature.rule.id === rule)),
);
for (const { file, source } of nestFeatureExamples) files[file] = source;

if (packs.some((p) => p.name === "tanstack-react-query")) {
  files["tanstack-query-options.ts"] =
    `import { useQuery } from '@tanstack/react-query'
declare function readOptions(): { queryKey: string[] }
function Probe() {
  useQuery()
  useQuery({ queryKey: ['items'], queryFn: async () => [] })
  useQuery(readOptions())
}`;
  files["tanstack-query-provider.tsx"] =
    `import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
declare function readClient(): QueryClient
const client = new QueryClient()
export const missing = <QueryClientProvider />
export const ready = <QueryClientProvider client={client} />
export const pending = <QueryClientProvider client={readClient()} />`;
}
if (packs.some((p) => p.name === "tanstack-react-router")) {
  const setup = `import { createRootRoute, createRoute } from '@tanstack/react-router'
const parent = createRootRoute()
declare function readParent(): () => typeof parent
declare function readPath(): string
`;
  files["tanstack-router-path.ts"] =
    setup +
    `createRoute({ path: 'items' })
createRoute({ path: 'items', getParentRoute: () => parent })
createRoute({ path: 'items', getParentRoute: readParent() })`;
  files["tanstack-router-id.ts"] =
    setup +
    `createRoute({ id: 'layout' })
createRoute({ id: 'layout', getParentRoute: () => parent })
createRoute({ id: 'layout', getParentRoute: readParent() })`;
  files["tanstack-router-path-or-id.ts"] =
    setup +
    `createRoute({ id: 'layout', path: 'items', getParentRoute: () => parent })
createRoute({ path: 'items', getParentRoute: () => parent })
createRoute({ id: 'layout', path: readPath(), getParentRoute: () => parent })`;
}
if (packs.some((p) => p.name === "nest-mikro-orm")) {
  files["mikro-orm-root-options.ts"] = `import { Module } from '@nestjs/common'
import { MikroOrmModule } from '@mikro-orm/nestjs'
@Module({ imports: [MikroOrmModule.forRoot()] })
class ApplicationModule {}`;
}
const packSelectorExamples = selectorExamples(packs);
for (const { examples } of packSelectorExamples)
  for (const { file, source } of examples) files[file] = source;
for (const p of packs)
  for (const [i, s] of (p.selectors ?? []).entries())
    files[p.name + "-" + i + ".tsx"] = fixture(s, s.names[0], s.from);
const report = analyze(files, packs);

// Rebind just the core witness. Nested packages retain their own lock entries.
function nestWitness(core, common = core) {
  const pkg = JSON.parse(files["package.json"]);
  const lock = JSON.parse(files["package-lock.json"]);
  for (const [name, version] of Object.entries({
    "@nestjs/core": core,
    "@nestjs/common": common,
  })) {
    pkg.dependencies[name] = version;
    lock.packages["node_modules/" + name].version = version;
  }
  return {
    ...files,
    "package.json": JSON.stringify(pkg),
    "package-lock.json": JSON.stringify(lock),
  };
}

// Keep the workspace records and the root resolution on the same release.
function nextWitness(version) {
  const view = { ...files };
  const lock = JSON.parse(files["package-lock.json"]);
  for (const name of ["", "config-case", "isolate"]) {
    const file = name ? name + "/package.json" : "package.json";
    const pkg = JSON.parse(files[file]);
    pkg.dependencies.next = version;
    view[file] = JSON.stringify(pkg);
    if (name) lock.packages[name].dependencies.next = version;
  }
  lock.packages["node_modules/next"].version = version;
  view["package-lock.json"] = JSON.stringify(lock);
  return view;
}

module.exports = {
  nextWitness,
  files,
  packs,
  report,
  analyze,
  findingKey,
  rules,
  nestWitness,
  nestFeatureExamples,
  packSelectorExamples,
};
