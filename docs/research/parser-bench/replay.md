# Replaying the parser measurements

[Research report](README.md) · [Recorded samples](samples.csv) · [Dependency versions and integrity hashes](npm-lock.txt)

These are the synthetic lab scripts preserved as text. They belong in a fresh temporary directory on macOS. They have no plugin entry point. Run the following from the directory containing this document. The extraction step copies only the named code blocks. It also reconstructs the temporary npm manifest from the lock. The lock omits the random temporary directory name.

```sh
research="$PWD"
lab="$(mktemp -d)"
python3 - "$lab" <<'PY'
import json, re, shutil, sys
from pathlib import Path
lab = Path(sys.argv[1])
text = Path('replay.md').read_text()
for name, body in re.findall(r'^### ([a-z_]+\.(?:cjs|py))\n\n```\w+\n(.*?)^```$',text,re.M|re.S):
    (lab/name).write_text(body)
shutil.copyfile('npm-lock.txt',lab/'package-lock.json')
manifest = json.loads(Path('npm-lock.txt').read_text())['packages']['']
(lab/'package.json').write_text(json.dumps(manifest))
PY
cd "$lab"
python3 verify.py "$research/samples.csv"
python3 verify.py "$research/replication.csv"
```

The last two lines verify the saved series with Python alone and print the medians, ranges and process memory. To generate new samples, use the same temporary directory. The original installation pinned the nine top-level packages with npm install and disabled lifecycle scripts. For replays the captured lock allows npm ci. Use the runtime versions in the report. Keep Python assertions enabled.

```sh
npm ci --ignore-scripts --no-fund --no-audit
node bindings.cjs && bun bindings.cjs
node consumers.cjs && bun consumers.cjs
node positions.cjs && bun positions.cjs
node async.cjs && bun async.cjs
node smoke.cjs
# Run separately to inspect the observed sync channel failure on Bun 1.4.5.
bun smoke.cjs
```

Run each series to completion before starting the next. Building and copying artifacts occurs outside the wall timer. The single-view driver reports failed launches and skips their rows. The final verifier rejects missing samples. The paired drivers assert both targets and both counts before logging times.

```sh
python3 replay.py
python3 make_pair.py
bun build only.cjs --compile --bytecode --outfile ./bench6
python3 pairbench.py
python3 scale.py
bun build only.cjs --target=node --format=cjs --outfile=one.cjs
wc -c one.cjs bench6
python3 delivery.py
python3 batch.py
python3 batchbench.py
python3 verify.py
```

The CSV retains launch order within each series. The original series order was observations, pair, scale, delivery, batch. The [clean replay](replication.csv) follows the same order. Trial zero is retained for inspection and excluded from the tables. The delivery series measures first and second launches for **every** copy even after that exclusion. Each invocation generates its own inputs. The sizes in the CSV count source files per view.

| Field | Meaning |
| --- | --- |
| stage, rt, m | Series, runtime or artifact, mode. For delivery, m identifies the launch of that copy. |
| files, trial | File count and zero-based round |
| ms, rssMiB | Parent-observed wall milliseconds and maximum resident size of the launched process in MiB on macOS. Child processes such as the native TypeScript server are excluded from memory. |
| bytes, count, aliases | Single-view input bytes, decorator observations, checked alias targets |
| load, work | Single-view elapsed milliseconds around preparation after input generation and around scan or resolution. Includes implementation-specific setup. |
| first, second | Internal work milliseconds per view after the relevant require calls. The second field measures the proposed view even on a first launch. |

## Synthetic cases

### bindings.cjs

```javascript
// Fixed AST assertions on invented source strings. Never load a source as a module.
const assert = require('node:assert/strict')
const ts = require('ts6')
const sources = {
  '/v/tokens.ts': [
    "export function getServiceToken(name = 'USERS') {",
    "  const suffix = 'SERVICE'",
    "  return name + '_' + suffix",
    "}",
    "export declare function runtimeToken(): string",
  ].join('\n'),
  '/v/index.ts': "export { getServiceToken as serviceKey, runtimeToken } from './tokens'",
  '/v/user.ts': [
    "import { serviceKey as k, runtimeToken } from './index'",
    "declare function Inject(key: string): any",
    "class UsersService { constructor(@Inject(k()) private service: UsersService) {} }",
    "const registration = { provide: k('USERS'), useClass: UsersService }",
    "function shadow(k: () => string) { return k() }",
    "const dynamic = runtimeToken()",
  ].join('\n'),
  '/v/type.ts': "import type { serviceKey as k } from './index'; export const bad = k()"
}
const options = {
  noLib:true, types:[], experimentalDecorators:true, noEmit:true,
  module:ts.ModuleKind.ESNext, moduleResolution:ts.ModuleResolutionKind.Bundler
}
const host = {
  readFile:p=>sources[p], fileExists:p=>Object.hasOwn(sources,p),
  directoryExists:p=>p==='/v'||p==='/', getDirectories:()=>[],
  getSourceFile:(p,v)=>Object.hasOwn(sources,p)?ts.createSourceFile(p,sources[p],v,true):undefined,
  getCurrentDirectory:()=>'/v',getDefaultLibFileName:()=>'/v/lib.d.ts',
  getCanonicalFileName:p=>p,getNewLine:()=>'\n',useCaseSensitiveFileNames:()=>true,
  writeFile(){throw Error('Unexpected emit')}
}
const program = ts.createProgram(Object.keys(sources), options, host)
assert.equal(program.getSyntacticDiagnostics().length,0)
const checker = program.getTypeChecker()
const user = program.getSourceFile('/v/user.ts')
const type = program.getSourceFile('/v/type.ts')
const [, ,cls, registration, shadow, dynamic] = user.statements
const param = cls.members[0].parameters[0]
const inject = ts.getDecorators(param)[0].expression.arguments[0]
const init = s => s.declarationList.declarations[0].initializer
const provider = init(registration).properties[0].initializer
const symbol = node => checker.getSymbolAtLocation(node)
const target = call => checker.getAliasedSymbol(symbol(call.expression)).valueDeclaration
const fn = target(inject)
assert.equal(fn.name.text, 'getServiceToken')
assert.equal(fn.getSourceFile().fileName, '/v/tokens.ts')
assert.equal(fn, target(provider))
assert.equal(symbol(param.type.typeName).valueDeclaration, cls)
assert.equal(inject.arguments.length,0)
assert.equal(fn.parameters[0].initializer.text,'USERS')
assert.equal(provider.arguments[0].text,'USERS')
const [local,ret] = fn.body.statements
assert.equal(symbol(ret.expression.left.left).valueDeclaration,fn.parameters[0])
assert.equal(ret.expression.left.right.text,'_')
assert.equal(symbol(ret.expression.right).valueDeclaration,local.declarationList.declarations[0])
assert.equal(init(local).text,'SERVICE')
assert.equal(checker.typeToString(checker.getTypeAtLocation(inject)),'string')
assert.equal(symbol(shadow.body.statements[0].expression.expression).valueDeclaration,shadow.parameters[0])
assert.equal(target(init(dynamic)).body,undefined)
assert.equal(target(init(type.statements[1])),fn)
assert.equal(type.statements[0].importClause.isTypeOnly,true)
assert.ok(program.getSemanticDiagnostics(type).some(d=>d.code===1361))
console.log('PASS: alias, parameter type, default and explicit inputs, return bindings, string type, shadow, ambient declaration, type-only import')
```

### consumers.cjs

```javascript
const ts = require('ts6')
const assert = require('node:assert/strict')
const input = "import { key } from '@app/tokens'; export const value = key()"
function sample(consumer, available) {
  const file = '/v/shared.js'
  const target = '/v/' + consumer + '/tokens.ts'
  const sources = new Map([[file,input]])
  if (available) sources.set(target, "export function key() { return '" + consumer + "' }")
  const options = {
    module:ts.ModuleKind.ESNext, moduleResolution:ts.ModuleResolutionKind.Bundler,
    paths:{'@app/*':['/v/'+consumer+'/*']}, allowJs:true, checkJs:true,
    noLib:true, types:[], noEmit:true
  }
  const reads = []
  const host = {
    fileExists:p=>sources.has(p), readFile:p=>sources.get(p),
    directoryExists:p=>['/', '/v', '/v/'+consumer].includes(p), getDirectories:()=>[],
    getSourceFile(p,v) {
      if (!sources.has(p)) return undefined
      reads.push(p)
      return ts.createSourceFile(p,sources.get(p),v,true)
    },
    getCurrentDirectory:()=>'/v', getDefaultLibFileName:()=>'/v/lib.d.ts',
    getCanonicalFileName:p=>p, getNewLine:()=>'\n',useCaseSensitiveFileNames:()=>true,
    writeFile(){throw Error('Unexpected emit')}
  }
  const program = ts.createProgram([file],options,host)
  const c = program.getTypeChecker(), source = program.getSourceFile(file)
  const call = source.statements[1].declarationList.declarations[0].initializer
  const value = c.getAliasedSymbol(c.getSymbolAtLocation(call.expression)).valueDeclaration
  if (available) {
    assert.equal(value.getSourceFile().fileName,target)
    assert.equal(value.body.statements[0].expression.text,consumer)
  } else {
    assert.equal(value,undefined)
    assert.ok(program.getSemanticDiagnostics(source).some(d=>d.code===2307))
  }
  assert.deepEqual(reads,available?[file,target]:[file])
  console.log(consumer,available,reads)
}
sample('a',true)
sample('b',true)
sample('a',false)
sample('a',true)
```

### positions.cjs

```javascript
const text='// ığ🚀\n@Controller("x") class C {}'
console.log('utf16 / bytes / code-points',text.indexOf('@'),Buffer.byteLength(text.split('@')[0]),[...text.split('@')[0]].length)
const ts=require('ts6')
const ox=require('oxc-parser')
const swc=require('@swc/core')
const Tree=require('tree-sitter'),t=new Tree()
t.setLanguage(require('tree-sitter-typescript').typescript)
const sources=[text,'@Controller( class C {','@Controller() class C { constructor(@Inject(makeKey()) private svc: Users) {} }']
for(let x of sources){
 let file=ts.createSourceFile('a.ts',x,ts.ScriptTarget.Latest,true)
 const tree=t.parse(x).rootNode
 const o=ox.parseSync('a.ts',x)
 console.log('TS',file.parseDiagnostics.length, file.statements[0]?.modifiers?.[0]?.getStart(file),'OXC',o.errors.length,o.program.body[0]?.decorators?.[0]?.start,'tree',tree.hasError,tree.descendantsOfType('decorator')[0]?.startIndex)
 try{const q=swc.parseSync(x,{syntax:'typescript',decorators:true});console.log('swc',q.body[0].decorators[0]?.span)}catch(e){console.log('swc rejected')}
}
```

### async.cjs

```javascript
(async()=>{
const {API}=require("typescript/unstable/async"), {createVirtualFileSystem}=require('typescript/unstable/fs')
const files={'/v/tsconfig.json':JSON.stringify({files:['a.ts','b.ts'],compilerOptions:{noLib:true,types:[],module:"esnext",moduleResolution:'bundler'}}),'/v/a.ts':'import {key as k} from "./b"; k();','/v/b.ts':'export function key() { return "X" }'}
const fs=createVirtualFileSystem(files)
const api=new API({cwd:process.cwd(),fs:{...fs,readFile:p=>files[p]??null,getAccessibleEntries:p=>fs.getAccessibleEntries(p)??{files:[],directories:[]}}})
try{
const s=await api.updateSnapshot({openProjects:['/v/tsconfig.json']})
let p=s.getProject('/v/tsconfig.json'), c=p.checker
let sym=await c.getSymbolAtPosition('/v/a.ts',files['/v/a.ts'].lastIndexOf('k('));let t=await c.getAliasedSymbol(sym); console.log(sym.name,t.name,t.declarations,t.valueDeclaration?.kind);await s.dispose()
}finally{await api.close()}})()
```

### smoke.cjs

```javascript
const {API}=require("typescript/unstable/sync"), {createVirtualFileSystem}=require('typescript/unstable/fs')
const files={'/v/tsconfig.json':JSON.stringify({files:['a.ts','b.ts'],compilerOptions:{noLib:true,types:[],module:"esnext",moduleResolution:'bundler'}}),'/v/a.ts':'import {key as k} from "./b"; k();','/v/b.ts':'export function key() { return "X" }'}
const fs=createVirtualFileSystem(files)
const api=new API({cwd:process.cwd(),fs:{...fs,readFile:p=>files[p]??null,getAccessibleEntries:p=>fs.getAccessibleEntries(p)??{files:[],directories:[]}}})
try{
const s=api.updateSnapshot({openProjects:['/v/tsconfig.json']})
let p=s.getProject('/v/tsconfig.json'), c=p.checker
let sym=c.getSymbolAtPosition('/v/a.ts',files['/v/a.ts'].lastIndexOf('k('));let t=c.getAliasedSymbol(sym); console.log(sym.name,t.name,t.declarations,t.valueDeclaration?.kind);s.dispose()
}finally{api.close()}
```

## Measurement scripts

### probe.cjs

```javascript
const fs=require('node:fs')
const [mode, size]=process.argv.slice(2), n=+size
const now=()=>performance.now(),start=now()
const files={'/v/keys.ts':"export function makeKey(name = 'USERS') { const suffix='SERVICE'; return name+'_'+suffix }",'/v/barrel.ts':"export {makeKey as serviceKey} from './keys'"}
for(let i=0;i<n;i++){
 files['/v/x'+i+'.ts']="// şğ🚀\nimport {serviceKey as k} from './barrel';import {Controller, Inject} from '@nestjs/common'; @Controller('u"+i+"') export class Users"+i+" { constructor(@Inject(k('USERS')) private readonly users: UsersService) {} }"
 files['/v/y'+i+'.tsx']="'use client';export default function Y"+i+"({name}:{name:string}) { return <section>{name}</section> }"
 files['/v/j'+i+'.js']="export const fetch"+i+" = opts => fetch('/api/"+i+"', {...opts, cache:'no-store',next:{revalidate:60}})"
 files['/v/z'+i+'.jsx']="export const Z"+i+" = ({name}) => <div>{name}</div>"
}
const list=Object.entries(files), names=Object.keys(files),bytes=list.reduce((s,[p,t])=>s+Buffer.byteLength(t),0)
const input=now()
let count=0,aliases=0,ready
function check(v,why){if(!v)throw Error(why)}
async function run(){
if(mode==='empty')ready=now()
else if(mode==='oxc'||mode==='swc'||mode==='tree'||mode==='ts6parse'||mode==='ts5parse'){
 let parse
 if(mode==='oxc'){
  const o=require('oxc-parser')
  const visitor=new o.Visitor({Decorator(){count++}})
  parse=(p,t)=>{const x=o.parseSync(p,t);check(!x.errors.length,p); visitor.visit(x.program)}
 }else if(mode==='swc'){
  const w=require('@swc/core')
  function walk(node){if(!node||typeof node!=='object')return;if(node.type==='Decorator')count++;for(const v of Object.values(node))if(v&&typeof v==='object')walk(v)}
  parse=(p,t)=>walk(w.parseSync(t,p.endsWith('ts')||p.endsWith('tsx')?{syntax:'typescript',tsx:p.endsWith('x'),decorators:true}:{syntax:'ecmascript',jsx:p.endsWith('x')}))
 }else if(mode==='tree'){
  const P=require('tree-sitter'),ts=require('tree-sitter-typescript'),js=require('tree-sitter-javascript')
  const parsers={}
  for(let [key,lang] of Object.entries({ts:ts.typescript,tsx:ts.tsx,js,jsx:js})){let v=new P();v.setLanguage(lang);parsers[key]=v}
  parse=(p,t)=>{let root=parsers[p.split('.').pop()].parse(t).rootNode;check(!root.hasError,p);count+=root.descendantsOfType('decorator').length}
 }else{
  const ts=require(mode.slice(0,3))
  function visit(node){if(ts.isDecorator(node))count++; ts.forEachChild(node,visit)}
  parse=(p,t)=>{let x=ts.createSourceFile(p,t,ts.ScriptTarget.Latest,false);check(!x.parseDiagnostics.length,p);visit(x)}
 }
 ready=now()
 for(let [p,t] of list)parse(p,t)
 check(count===n*2,mode+count)
}else if(mode==='ts7'){
 const {API}=require('typescript/unstable/async'),{createVirtualFileSystem}=require('typescript/unstable/fs'),ast=require('typescript/unstable/ast')
 ready=now()
 const config='/v/tsconfig.json'
 files[config]=JSON.stringify({files:names.map(p=>p.slice(3)),compilerOptions:{types:[],allowJs:true,jsx:'preserve',experimentalDecorators:true,noLib:true,module:'esnext',moduleResolution:'bundler'}})
 const v=createVirtualFileSystem(files)
 const api=new API({cwd:process.cwd(),fs:{...v,readFile:p=>files[p]??null,getAccessibleEntries:p=>v.getAccessibleEntries(p)??{files:[],directories:[]}}})
 try{
 const snapshot=await api.updateSnapshot({openProjects:[config]}),p=snapshot.getProject(config), c=p.checker
 let refs=[]
 function visit(node){if(ast.isDecorator(node))count++;if(ast.isIdentifier(node)&&node.text==='k'&&ast.isCallExpression(node.parent))refs.push(node);node.forEachChild(visit)}
 for(const path of names){const sf=await p.program.getSourceFile(path);visit(sf)}
 for(const s of await c.getSymbolAtLocation(refs)){let out=await c.getAliasedSymbol(s);check(out.name==='makeKey'&&out.valueDeclaration.path==='/v/keys.ts','ts7 declaration');aliases++}
 await snapshot.dispose()
 }finally{await api.close()}
}else{
 const morph=mode==='morph'?require('ts-morph'):null,ts=morph?morph.ts:require(mode)
 ready=now()
 const options={allowJs:true,jsx:ts.JsxEmit.Preserve,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,noLib:true,types:[],experimentalDecorators:true,noEmit:true}
 let program
 if(morph){
  let m=new morph.Project({useInMemoryFileSystem:true,compilerOptions:options,skipFileDependencyResolution:true})
  for(let [p,t] of list)m.createSourceFile(p,t)
  program=m.getProgram().compilerObject
 }else{
  const host={readFile:p=>files[p],fileExists:p=>p in files,directoryExists:p=>p==='/v'||p==='/',getDirectories:()=>[],getSourceFile:(p,v)=>files[p]===undefined?undefined:ts.createSourceFile(p,files[p],v,true),getCurrentDirectory:()=>'/v',getDefaultLibFileName:()=>'/v/lib.d.ts',getCanonicalFileName:p=>p,getNewLine:()=>'\n',useCaseSensitiveFileNames:()=>true,writeFile(){throw Error('emit')}}
  program=ts.createProgram(names,options,host)
 }
 const c=program.getTypeChecker()
 function visit(node){
  if(ts.isDecorator(node))count++
  if(ts.isCallExpression(node)&&ts.isIdentifier(node.expression)&&node.expression.text==='k'){
   const out=c.getAliasedSymbol(c.getSymbolAtLocation(node.expression))
   check(out.name==='makeKey'&&out.valueDeclaration.getSourceFile().fileName==='/v/keys.ts','declaration')
   aliases++
  }
  ts.forEachChild(node,visit)
 }
 for(const p of names)visit(program.getSourceFile(p))
}
if(['ts5','ts6','morph','ts7'].includes(mode))check(aliases===n&&count===2*n,'counts '+aliases+' '+count)
console.log(JSON.stringify({bytes,count,aliases,load:ready-input,work:now()-ready}))
}
run().catch(e=>{console.error(e);process.exitCode=1})
```

### replay.py

```python
import subprocess,os,random,json,time,shutil
rng=random.Random(421)
pairs=[(rt,m,n) for rt in ['node','bun'] for m in ['empty','ts5parse','ts6parse','oxc','swc','tree','ts5','ts6','morph','ts7'] for n in [25,250]]
with open('observations.jsonl','w') as log:
 for i in range(8):
  rng.shuffle(pairs)
  for rt,m,n in pairs:
   cmd=[shutil.which(rt),'probe.cjs',m,str(n)]
   t=time.perf_counter()
   p=subprocess.Popen(cmd,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
   pid,st,r=os.wait4(p.pid,0)
   wall=round(1000*(time.perf_counter()-t),3)
   p.returncode=os.waitstatus_to_exitcode(st)
   out,err=p.communicate()
   if p.returncode:
    print(rt,m,n,err[:480],flush=True)
    continue
   obs=json.loads(out)
   print(json.dumps(dict(rt=rt,m=m,files=n*4+2,trial=i,ms=wall,rssMiB=round(r.ru_maxrss/1048576,2),**obs)),file=log,flush=True)
  print('round',i,flush=True)
```

### make_pair.py

```python
from pathlib import Path
s=Path('probe.cjs').read_text()
s=s.replace('const list=',"""files['/v/keys.ts']+="\\nexport function otherKey() { return 'OTHER_SERVICE' }"
let expected='makeKey'
let list=""").replace("out.name==='makeKey'","out.name===expected").replace('require(mode)','require("ts6")')
s=s.split('run().catch')[0]+"""run().then(async()=>{
 expected='otherKey'
 files['/v/barrel.ts']="export {otherKey as serviceKey} from './keys'"
 list=Object.entries(files).filter(([p])=>p!=='/v/tsconfig.json')
 count=aliases=0
 await run()
}).catch(e=>{console.error(e);process.exitCode=1})
"""
s=s.replace('console.log(JSON.stringify({bytes,count,aliases,load:ready-input,work:now()-ready}))','console.log(JSON.stringify({expected,count,aliases,work:now()-ready}))')
Path('pair.cjs').write_text(s)
# Restrict the standalone payload to the TypeScript 6 comparison.
only=s[:s.index("if(mode==='empty')")]+s[s.index(' const morph='):].replace("const morph=mode==='morph'?require('ts-morph'):null,ts=morph?morph.ts:require(\"ts6\")","const morph=null,ts=require('ts6')").replace("for(const p of names)visit(program.getSourceFile(p))\n}","for(const p of names)visit(program.getSourceFile(p))")
Path('only.cjs').write_text(only)
```

### pairbench.py

```python
import subprocess,os,random,json,time,shutil
rng=random.Random(421)
pairs=[(rt,m,n) for rt in ['node','bun','bench6'] for m in ['ts6','ts7','morph'] if rt!='bench6' or m=='ts6' for n in [25,250]]
with open('pair.jsonl','w') as log:
 for i in range(8):
  rng.shuffle(pairs)
  for rt,m,n in pairs:
   cmd=([shutil.which(rt),'pair.cjs'] if rt!='bench6' else ['./bench6'])+[m,str(n)]
   t=time.perf_counter()
   p=subprocess.Popen(cmd,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
   pid,st,r=os.wait4(p.pid,0)
   wall=round(1000*(time.perf_counter()-t),3)
   p.returncode=os.waitstatus_to_exitcode(st)
   out,err=p.communicate()
   assert not p.returncode,(cmd,err[:500])
   a,b=map(json.loads,out.splitlines())
   assert a['expected']=='makeKey' and b['expected']=='otherKey' and a['aliases']==b['aliases']==n and a['count']==b['count']==n*2
   print(json.dumps(dict(rt=rt,m=m,files=n*4+2,trial=i,ms=wall,rssMiB=round(r.ru_maxrss/1048576,2),first=a['work'],second=b['work'])),file=log,flush=True)
  print('round',i,flush=True)
```

### scale.py

```python
from pathlib import Path
from tempfile import TemporaryDirectory
import os, random, json, time, shutil, subprocess
rng = random.Random(421)
pairs = [(rt,n) for rt in ('node','node-cache','bun','bench6') for n in (250,1250)]
with TemporaryDirectory() as tmp, open('scale.jsonl','w') as log:
    root = Path(tmp)
    exe = shutil.copy2('bench6', root)
    print('binary bytes', os.stat(exe).st_size)
    for trial in range(8):
        rng.shuffle(pairs)
        for rt, n in pairs:
            env = {'PATH':'/usr/bin:/bin','HOME':tmp}
            if rt == 'node-cache':
                env['NODE_COMPILE_CACHE'] = str(root / 'cache')
            cmd = [exe] if rt=='bench6' else [shutil.which(rt.split('-')[0]), str(Path('only.cjs').resolve())]
            cmd += ['ts6', str(n)]
            t = time.perf_counter()
            p = subprocess.Popen(cmd,cwd=tmp,env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
            _, status, usage = os.wait4(p.pid,0)
            ms = round(1000*(time.perf_counter()-t),3)
            p.returncode = os.waitstatus_to_exitcode(status)
            out, err = p.communicate()
            assert not p.returncode, (rt,err[:500])
            a,b = map(json.loads,out.splitlines())
            assert (a['expected'],b['expected']) == ('makeKey','otherKey')
            assert a['aliases']==b['aliases']==n and a['count']==b['count']==n*2
            print(json.dumps(dict(rt=rt,m='ts6',files=n*4+2,trial=trial,ms=ms,
                rssMiB=round(usage.ru_maxrss/1048576,2),first=a['work'],second=b['work'])),file=log,flush=True)
        print('round',trial,flush=True)
    assert any((root/'cache').rglob('*'))
```

### delivery.py

```python
from pathlib import Path
from tempfile import TemporaryDirectory
import os, random, json, time, shutil, subprocess
rng = random.Random(421)
pairs = [(rt,n) for rt in ('node-bundle','bench6') for n in (250,1250)]
with open('delivery.jsonl','w') as log:
    for trial in range(8):
        rng.shuffle(pairs)
        for rt, n in pairs:
            with TemporaryDirectory() as tmp:
                env = {'PATH':'/usr/bin:/bin','HOME':tmp}
                exe = shutil.copy2('bench6' if rt=='bench6' else 'one.cjs', tmp)
                cmd = ([] if rt=='bench6' else [shutil.which('node')]) + [exe,'ts6',str(n)]
                for launch in ('first','repeat'):
                    t = time.perf_counter()
                    p = subprocess.Popen(cmd,cwd=tmp,env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
                    _, status, usage = os.wait4(p.pid,0)
                    ms = round(1000*(time.perf_counter()-t),3)
                    p.returncode = os.waitstatus_to_exitcode(status)
                    out, err = p.communicate()
                    assert not p.returncode, (rt,err[:500])
                    a,b = map(json.loads,out.splitlines())
                    assert (a['expected'],b['expected']) == ('makeKey','otherKey')
                    assert a['aliases']==b['aliases']==n and a['count']==b['count']==n*2
                    print(json.dumps(dict(rt=rt,m=launch,files=n*4+2,trial=trial,ms=ms,
                        rssMiB=round(usage.ru_maxrss/1048576,2),first=a['work'],second=b['work'])),file=log,flush=True)
        print('round',trial,flush=True)
```

### batch.py

```python
from pathlib import Path
s=Path('pair.cjs').read_text()
old="""for(const path of names){const sf=await p.program.getSourceFile(path);visit(sf)}
 for(const s of await c.getSymbolAtLocation(refs)){let out=await c.getAliasedSymbol(s);"""
new="""async function each(inputs,load,handle){
  for(let i=0;i<inputs.length;i+=32)
   for(const item of await Promise.all(inputs.slice(i,i+32).map(load)))handle(item)
 }
 await each(names,path=>p.program.getSourceFile(path),visit)
 await each(await c.getSymbolAtLocation(refs),s=>c.getAliasedSymbol(s),out=>{"""
assert old in s
s=s.replace(old,new).replace("aliases++}\n await snapshot.dispose()", "aliases++})\n await snapshot.dispose()")
Path('batch.cjs').write_text(s)
driver=Path('pairbench.py').read_text().replace("['node','bun','bench6']", "['node','bun']").replace("['ts6','ts7','morph']", "['ts7']").replace("pair.cjs","batch.cjs").replace("pair.jsonl","batch.jsonl")
Path('batchbench.py').write_text(driver)
```

## Sample validation and summary

### verify.py

```python
import collections, csv, json, statistics, sys
from pathlib import Path

stages = dict(observations=40, pair=14, batch=4, scale=8, delivery=8)
keys = 'stage rt m files trial ms rssMiB bytes count aliases load work first second'.split()
if len(sys.argv) == 1:
    with open('samples.csv','w') as out:
        writer = csv.DictWriter(out, keys, lineterminator='\n')
        writer.writeheader()
        for stage in stages:
            for row in map(json.loads,Path(stage+'.jsonl').read_text().splitlines()):
                writer.writerow(dict(stage=stage, **row))
groups = collections.defaultdict(list)
for row in csv.DictReader(open(sys.argv[1] if len(sys.argv)>1 else 'samples.csv')):
    stage,rt,m,n = row['stage'],row['rt'],row['m'],int(row['files'])
    assert stage in stages and float(row['ms']) > 0 and float(row['rssMiB']) > 0
    if stage == 'observations':
        assert int(row['bytes']) == {102:11674,1002:116974}[n]
        assert int(row['count']) == (0 if m=='empty' else (n-2)//2)
        assert int(row['aliases']) == ((n-2)//4 if m in ('ts5','ts6','morph','ts7') else 0)
    else:
        assert float(row['first']) > 0 and float(row['second']) > 0
    groups[stage,m,n,rt].append(row)
assert collections.Counter(k[0] for k in groups)==stages
print('stage mode files runtime | wall median min max | median parent peak MiB')
for group, runs in sorted(groups.items()):
    assert sorted(int(r['trial']) for r in runs)==list(range(8))
    measured = [r for r in runs if int(r['trial'])>0]
    times = [float(r['ms']) for r in measured]
    values = [statistics.median(times),min(times),max(times),
              statistics.median(float(r['rssMiB']) for r in measured)]
    print(*group, *(round(x,1) for x in values))
```
