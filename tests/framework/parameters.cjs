const assert = require("node:assert/strict");
const { probe, get, listen } = require("./http-fixture.cjs");

const params = "import {Param, ParseEnumPipe as Parse} from '@nestjs/common'";
probe(
  "missing enum fails while the parameter decorator is evaluated, even when optional",
  {
    declarations:
      params +
      `
  @Controller('items') class C {
    @Get(':key') read(@Param('key',new Parse(null,{optional:true})) key:string){return key}
  }`,
    members: "controllers:[C]",
    importError: /ParseEnumPipe.*requires "enumType"/,
    rule: "NEST-PIPE-003",
  },
);
probe(
  "a valid enum accepts a member and rejects bad input without a code violation",
  {
    declarations:
      params +
      `
  enum Keys{First='one',Second='two'}
  @Controller('items') class C {
    @Get(':key') read(@Param('key',new Parse(Keys)) key:string){return key}
  }`,
    steps: listen,
    members: "controllers:[C]",
    verify: async (app, report) => {
      assert.deepEqual(await get(app, "/items/one"), [200, "one"]);
      assert.equal((await get(app, "/items/other"))[0], 400);
      assert.deepEqual(
        report.evaluations
          .filter((e) => e.rule === "NEST-PIPE-003")
          .map((e) => e.outcome),
        ["pass"],
      );
      assert.ok(
        report.map.some(
          (x) => x.key === "requestParameter" && x.status === "decorator",
        ),
      );
    },
  },
);

probe("Standard Schema input and output have distinct failure paths", {
  declarations: `
  import {Param, StandardSchemaValidationPipe, StandardSchemaSerializerInterceptor, SerializeOptions} from '@nestjs/common'
  import {Reflector} from '@nestjs/core'
  const input={'~standard':{version:1, vendor:'fixture',validate:value=>/^\\d+$/.test(value)?{value:Number(value)}:{issues:[{message:'invalid id'}]}}}
  const output={'~standard':{version:1, vendor:'fixture', validate:row=>typeof row.id==='number'?{value:{id:row.id}}:{issues:[{message:'invalid output'}]}}}
  @Controller('items') class C {
    @Get('bad') @SerializeOptions({schema:output}) bad(){return {id:'wrong'}}
    @Get('raw') raw(){return {raw:true}}
    @Get(':id') @SerializeOptions({schema:output}) read(@Param('id',{schema:input}) id:number){return {id,hidden:true}}
  }`,
  members: "controllers:[C]",
  steps:
    `app.useGlobalPipes(new StandardSchemaValidationPipe({transform:true}))
  app.useGlobalInterceptors(new StandardSchemaSerializerInterceptor(app.get(Reflector)))
  ` + listen,
  verify: async (app, report) => {
    assert.deepEqual(await get(app, "/items/007"), [200, '{"id":7}']);
    assert.equal((await get(app, "/items/invalid"))[0], 400);
    assert.equal((await get(app, "/items/bad"))[0], 500);
    assert.deepEqual(await get(app, "/items/raw"), [200, '{"raw":true}']);
    assert.ok(
      report.map.some(
        (x) => x.key === "validation" && x.facts.enabled?.includes("transform"),
      ),
    );
    assert.ok(
      report.map.some((x) => x.key === "serialization" && x.status === "new"),
    );
    assert.equal(
      report.map.filter(
        (x) => x.key === "serialization" && x.facts.fields?.includes("schema"),
      ).length,
      2,
    );
  },
});

probe(
  "Fastify multipart accepts a matching file and rejects wrong fields and oversized files",
  {
    declarations: `
  import {FastifyAdapter} from '@nestjs/platform-fastify'
  import {FileInterceptor} from '@nestjs/platform-fastify/multipart'
  import {Post, UseInterceptors, UploadedFile} from '@nestjs/common'
  @Controller('upload') class C{
    @Post() @UseInterceptors(FileInterceptor('asset'))
    send(@UploadedFile() file:any){return {size:file.size}}
  }`,
    start:
      "NestFactory.create(App,new FastifyAdapter({multipart:{limits:{fileSize:8}}}),{logger:false,abortOnError:false})",
    members: "controllers:[C]",
    steps: listen,
    verify: async (app, report) => {
      const upload = async (key, value) => {
        const body = new FormData();
        body.append(key, new Blob([value]), "item.txt");
        const res = await fetch((await app.getUrl()) + "/upload", {
          method: "POST",
          body,
          signal: AbortSignal.timeout(3000),
        });
        return [res.status, await res.text()];
      };
      assert.deepEqual(await upload("asset", "hello"), [201, '{"size":5}']);
      assert.equal((await upload("extra", "hello"))[0], 400);
      assert.equal((await upload("asset", "0123456789"))[0], 413);
      assert.ok(
        report.map.some(
          (x) =>
            x.key === "multipart" &&
            x.facts.options?.includes("limits.fileSize=number"),
        ),
      );
    },
  },
);

for (const [marker, member, rule] of [
  ["UsePipes", "transform", "NEST-PIPE-001"],
  ["UseFilters", "catch", "NEST-FILTER-001"],
]) {
  const header = "import {" + marker + " as Apply} from '@nestjs/common';";
  for (const target of ["class", "method"]) {
    const decorate = (arg) =>
      header +
      (target === "class"
        ? "@Apply(" + arg + ") class Handler{}"
        : "class Handler{@Apply(" + arg + ") run(){}}");
    probe(marker + " rejects a noncallable member on a " + target, {
      declarations: decorate("{" + member + ":false}"),
      importError: new RegExp("Invalid .* passed to @" + marker),
      rule,
    });
    probe(marker + " accepts a callable member on a " + target, {
      declarations: decorate("{" + member + "(){}}"),
    });
  }
  probe(marker + " bypasses a class with a cleared name", {
    declarations: header + "@Apply(null) class Handler{static name=''}",
    verify: async (_, report) =>
      assert.ok(report.unknown.some((x) => x.rules?.includes(rule))),
  });
}
