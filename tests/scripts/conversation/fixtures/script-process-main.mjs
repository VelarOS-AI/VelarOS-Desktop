import assert from 'node:assert/strict'
import {mkdir, mkdtemp, readFile, realpath, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

import {app} from 'electron'

import {createNpmSkillInstaller} from '@velaros-ai/capabilities/skills'
import {createLocalShellHost} from '@velaros-ai/velaros/execution/local'
import {createNodeExecutionEnvironment} from '@velaros-ai/velaros/node'
import {createNodeCodeRunner} from '@velaros-ai/velaros/script'

app.setPath('userData', process.env.VELAROS_SCRIPT_TEST_DATA)
void (async () => {
await app.whenReady()
const directory = await mkdtemp(join(tmpdir(), 'velaros-electron-native-'))
const cwd = join(directory, 'workspace')
await mkdir(cwd)
const host = createLocalShellHost({cwd})
try {
  const launcher = process.env.VELAROS_SCRIPT_TEST_NODE
  const runtime = launcher
    ? { ready: true, executable: launcher }
    : await (await import('./standard-node.mjs')).openStandardNodeRuntime(app.isPackaged ? process.resourcesPath : null, app.getPath('userData'))
  assert(runtime.ready)
  const environment = createNodeExecutionEnvironment({cwd, directory:join(directory,'runs'), host, executable:runtime.executable, packageDirectory:runtime.packagesDirectory})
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
  const command = await runner.run(request(`import {execa} from 'execa';import {rgPath} from '@vscode/ripgrep';import {globby} from 'globby';import {diffLines} from 'diff';if(!diffLines('a','b').length||!Array.isArray(await globby('*')))throw Error('default packages unavailable');console.log((await execa(rgPath,['--version'])).stdout)`), async()=>({}),()=>{})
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
  if (launcher) {
    const vendor = join(cwd, 'lifecycle-fixture')
    await mkdir(vendor)
    await writeFile(join(cwd, 'package.json'), JSON.stringify({name:'lifecycle-consumer',version:'1.0.0',dependencies:{'lifecycle-fixture':'file:./lifecycle-fixture'}}))
    await writeFile(join(vendor, 'package.json'), JSON.stringify({name:'lifecycle-fixture',version:'1.0.0',scripts:{postinstall:'node check.cjs "two words"'}}))
    await writeFile(join(vendor, 'check.cjs'), 'require("node:fs").writeFileSync("runtime.json", JSON.stringify({executable:process.execPath,version:process.versions.node,arg:process.argv[2]}))')
    const installer = createNpmSkillInstaller({executable:launcher,npmCli:process.env.VELAROS_SCRIPT_TEST_NPM,cacheDirectory:join(directory,'npm-cache'),host})
    await installer.install(cwd, true, new AbortController().signal)
    const proof = JSON.parse(await readFile(join(cwd,'node_modules/lifecycle-fixture/runtime.json'),'utf8'))
    assert.equal(await realpath(proof.executable),await realpath(process.env.VELAROS_SCRIPT_TEST_ELECTRON_CLI))
    assert.equal(proof.version,process.versions.node)
    assert.equal(proof.arg,'two words')
    process.stdout.write('NPM_LIFECYCLE_NODE_VERIFIED\n')
  }
} catch(error) {
  process.stderr.write(`${String(error.stack??error)}\n`)
  process.exitCode=1
} finally {
  await host.dispose()
  await rm(directory,{recursive:true,force:true})
  app.exit(process.exitCode??0)
}

})().catch(error=>{process.stderr.write(`${String(error.stack??error)}\n`);app.exit(1)})
