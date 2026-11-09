import assert from 'node:assert/strict'
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

import {app} from 'electron'

import {createLocalShellHost} from '@velaros-ai/velaros/execution/local'
import {createNodeExecutionEnvironment} from '@velaros-ai/velaros/node'
import {createNodeCodeRunner} from '@velaros-ai/velaros/script'

import {resolveStandardNodeExecutable} from './standard-node.mjs'

app.setPath('userData', process.env.VELAROS_SCRIPT_TEST_DATA)
void (async () => {
await app.whenReady()
const directory = await mkdtemp(join(tmpdir(), 'velaros-electron-native-'))
const cwd = join(directory, 'workspace')
await mkdir(cwd)
const host = createLocalShellHost({cwd})
try {
  const environment = createNodeExecutionEnvironment({cwd, directory:join(directory,'runs'), host, executable:resolveStandardNodeExecutable(), packageDirectory:app.isPackaged?join(process.resourcesPath,'node-runtime'):undefined})
  let processes = 0
  const runner = createNodeCodeRunner({cwd, directory:environment.directory, packageDirectory:environment.packageDirectory, execute:(...args)=>{processes++;return environment.execute(...args)}})
  const request = (source, timeoutMs = 5000) => ({source,timeoutMs,operations:{'test:host':['read']},modules:{},blobs:{},input:undefined})
  const cases = []
  async function run(name, source, expected, signal, timeoutMs) {
    const before = processes
    const result = await runner.run(request(source,timeoutMs), async()=>({value:21}), ()=>{}, signal)
    if (expected) assert.equal(result.error?.code,expected,JSON.stringify(result))
    else {assert.equal(result.ok,true,JSON.stringify(result)); assert.equal(result.output.blocks[0].value,42)}
    assert.notEqual(result.process?.cleanupIncomplete,true)
    cases.push({name, released:true, processes:processes-before})
  }
  await run('computation-host-call-output', "import {read} from 'test:host'; import {output} from 'velaros'; output((await read())*2)")
  await run('program-error', 'throw new Error("failure")', 'PROGRAM_ERROR')
  await run('timeout', 'while(true){}', 'TIMEOUT', undefined, 300)
  await run('abort-before-run', 'console.log("never")', 'ABORTED', AbortSignal.abort())
  const controller = new AbortController()
  const timer = setTimeout(()=>controller.abort(),300)
  try {await run('abort-running', 'setInterval(()=>{},1000)', 'ABORTED', controller.signal)} finally {clearTimeout(timer)}
  const command = await runner.run(request(`import {execa} from 'execa';import {rgPath} from '@vscode/ripgrep';import {globby} from 'globby';import {diffLines} from 'diff';import {parse} from 'yaml';import {createNode} from 'yaml/util';if(parse('answer: 42').answer!==42||typeof createNode!=='function'||!diffLines('a','b').length||!Array.isArray(await globby('*')))throw Error('default packages unavailable');console.log((await execa(rgPath,['--version'])).stdout)`), async()=>({}),()=>{})
  assert.equal(command.ok,true,JSON.stringify(command))
  assert.match(command.process.stdout,/ripgrep/)
  const inheritedBefore = processes
  await writeFile(join(cwd,'saved.mjs'), "import {read} from 'test:host'; console.log((await read())*2)")
  const saved = await runner.run(request("import {execa} from 'execa';console.log((await execa(process.execPath,['saved.mjs'])).stdout)"),async()=>({value:21}),()=>{})
  assert.equal(saved.ok,true,JSON.stringify(saved))
  assert.equal(saved.process.stdout.trim(),'42')
  await writeFile(join(cwd,'child.mjs'), "import {read} from 'test:host'; process.send((await read())*2)")
  const child = await runner.run(request("import {fork} from 'node:child_process';const child=fork('child.mjs');await new Promise((resolve,reject)=>{child.on('message',value=>console.log(value));child.on('exit',code=>code?reject(new Error(String(code))):resolve());child.on('error',reject)})"),async()=>({value:21}),()=>{})
  assert.equal(child.ok,true,JSON.stringify(child))
  assert.equal(child.process.stdout.trim(),'42')
  cases.push({name:'execa-file-and-fork-import',released:true,processes:processes-inheritedBefore})
  process.stdout.write(`SCRIPT_PROCESS_VERIFIED ${JSON.stringify({cases})}\n`)
} catch(error) {
  process.stderr.write(`${String(error.stack??error)}\n`)
  process.exitCode=1
} finally {
  await host.dispose()
  await rm(directory,{recursive:true,force:true})
  app.exit(process.exitCode??0)
}

})().catch(error=>{process.stderr.write(`${String(error.stack??error)}\n`);app.exit(1)})
