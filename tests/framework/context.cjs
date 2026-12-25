const assert = require("node:assert/strict");
const { probe, listen } = require("./http-fixture.cjs");

for (const exported of [true, false]) {
  probe(
    `Deferred shared dynamic module ${exported ? "supplies its exported alias" : "rejects a missing export"}`,
    {
      declarations: `
import {forwardRef} from '@nestjs/common'
@Module({}) class Registry {
  static register(){
    return {module:Registry,providers:[{provide:'source',useValue:42},{provide:'alias',useExisting:'source'}],exports:[${exported ? "'alias'" : ""}]}
  }
}
const shared=Registry.register()
@Injectable() class Reader {
  constructor(@Inject('alias') public value:unknown){}
}
`,
      members: "imports:[forwardRef(()=>shared)],providers:[Reader]",
      method: "createApplicationContext",
      steps: "",
      rule: exported ? undefined : "NEST-DI-006",
      error: exported
        ? undefined
        : /Nest can't resolve dependencies of the Reader/,
      verify: (app, report) => {
        assert.deepEqual(report.unknown, []);
        if (exported) assert.equal(app.get("alias"), 42);
      },
    },
  );
}

probe(
  "HTTP execution context, authorization metadata, and async request context",
  {
    declarations: `
import {Reflector} from '@nestjs/core'
import {SetMetadata,ExecutionContext} from '@nestjs/common'
import {AsyncLocalStorage} from 'node:async_hooks'

const requestStorage=new AsyncLocalStorage()
const unrelatedStorage=new AsyncLocalStorage()
let release
const both=new Promise<void>(resolve=>{release=resolve})
let entered=0
@Injectable() class Observations { events:any[]=[] }
@Injectable() class PolicyGuard {
  constructor(private reflector:Reflector,private observations:Observations){}
  canActivate(context:ExecutionContext) {
    const request=context.switchToHttp().getRequest()
    const handler=context.getHandler()
    const owner=context.getClass()
    const role=this.reflector.getAllAndOverride<string[]>('roles',[handler,owner])
    const permissions=this.reflector.getAllAndMerge<string[]>('permissions',[handler,owner])
    const optional=this.reflector.getAllAndOverride<string[]>('optional-policy',[handler,owner])
    const id=request.headers['x-request-id']
    return requestStorage.run({id},async()=>{
      if (++entered===2) release()
      await both
      this.observations.events.push({
        id, type:context.getType(), requestId:request.headers['x-request-id'],
        handler:handler.name, owner:owner.name, role:role??null,
        permissions:permissions??null, optional:optional??null,
        store:requestStorage.getStore()?.id??null,
        unrelatedStore:unrelatedStorage.getStore()?.id??null
      })
      return !role||role.includes(request.headers['x-role'])
    })
  }
}
@SetMetadata('roles',['admin'])
@SetMetadata('permissions',['base'])
@Controller('policy') class PolicyController {
  @SetMetadata('roles',['user'])
  @SetMetadata('permissions',['method'])
  @Get('override') overrideRole(){return 'allowed'}
  @Get('class') classRole(){return 'allowed'}
}
@Controller('public') class PublicController {
  @Get('open') open(){return 'open'}
}
`,
    members:
      "controllers:[PolicyController,PublicController],providers:[Observations,{provide:'events',useExisting:Observations},{provide:APP_GUARD,useClass:PolicyGuard}]",
    steps: listen,
    verify: async (app, report) => {
      const base = await app.getUrl();
      const request = (path, id, role) =>
        fetch(base + path, {
          headers: { "x-request-id": id, "x-role": role },
          signal: AbortSignal.timeout(3000),
        });

      // Both guards must enter the async context before either one can read its store.
      const [first, second] = await Promise.all([
        request("/policy/override", "first", "user"),
        request("/policy/override", "second", "admin"),
      ]);
      assert.deepEqual([first.status, await first.text()], [200, "allowed"]);
      assert.equal(second.status, 403);
      const classResponse = await request("/policy/class", "class", "guest");
      assert.equal(classResponse.status, 403);
      const publicResponse = await request("/public/open", "public", "guest");
      assert.deepEqual(
        [publicResponse.status, await publicResponse.text()],
        [200, "open"],
      );

      const observations = app.get("events").events;
      const byId = Object.fromEntries(
        observations.map((item) => [item.id, item]),
      );
      assert.deepEqual(Object.keys(byId).sort(), [
        "class",
        "first",
        "public",
        "second",
      ]);
      for (const id of ["class", "first", "second", "public"]) {
        assert.equal(byId[id].type, "http");
        assert.equal(byId[id].requestId, id);
        assert.equal(
          byId[id].store,
          id,
          "each async request must retain its own store",
        );
        assert.equal(
          byId[id].unrelatedStore,
          null,
          "a sibling storage must stay empty",
        );
      }
      assert.equal(
        byId.first.role[0],
        "user",
        "handler metadata overrides class metadata",
      );
      assert.equal(byId.second.role[0], "user");
      assert.deepEqual(byId.first.permissions, ["method", "base"]);
      assert.equal(
        byId.class.role[0],
        "admin",
        "class metadata applies without a handler override",
      );
      assert.equal(byId.public.role, null, "missing role metadata is valid");
      assert.equal(
        byId.public.optional,
        null,
        "missing optional metadata is valid",
      );
      assert.equal(byId.public.owner, "PublicController");
      assert.equal(byId.public.handler, "open");

      const facts = (key) =>
        report.map.filter(
          (item) => item.kind === "feature" && item.key === key,
        );
      assert.ok(
        facts("executionContext").some(
          (item) => item.facts.next === "getRequest",
        ),
      );
      assert.ok(
        facts("executionContext").some(
          (item) => item.facts.member === "getHandler",
        ),
      );
      assert.ok(
        facts("executionContext").some(
          (item) => item.facts.member === "getClass",
        ),
      );
      assert.ok(
        facts("authorizationMetadata").some(
          (item) => item.facts.member === "getAllAndOverride",
        ),
      );
      assert.ok(
        facts("authorizationMetadata").some(
          (item) => item.facts.member === "getAllAndMerge",
        ),
      );
      assert.ok(
        facts("asyncContext").some((item) => item.facts.member === "run"),
      );
      assert.ok(
        facts("asyncContext").some((item) => item.facts.member === "getStore"),
      );
    },
  },
);
