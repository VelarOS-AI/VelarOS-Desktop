import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { copyFile, cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { test } from 'node:test'

import {
  assertNodeRuntimePackages,
  prepareNodeRuntimePackages,
} from '../../../scripts/build/nodeRuntimePackages.mjs'
import {
  assertPackagedNodeRuntime,
  assertPackagedTypeScriptStandardLibrary,
  assertSafeArchiveEntries,
  normalizeAsarEntry,
} from '../../../scripts/build/releaseSecurity.mjs'

const repository = resolve(import.meta.dirname, '../../..')
const require = createRequire(join(repository, 'package.json'))
const electronBuilderRequire = createRequire(require.resolve('electron-builder/package.json'))
const builderRequire = createRequire(electronBuilderRequire.resolve('app-builder-lib/package.json'))

function installedPackage(name, parent) {
  for (const directory of createRequire(join(parent, 'package.json')).resolve.paths(
    `${name}/package.json`
  ) ?? []) {
    const manifestPath = join(directory, name, 'package.json')
    if (!existsSync(manifestPath)) continue
    const actualPath = realpathSync(manifestPath)
    return { root: dirname(actualPath), manifest: JSON.parse(readFileSync(actualPath, 'utf8')) }
  }
  throw new Error(`Packaged script fixture cannot resolve ${name} from ${parent}`)
}

// 复制实际安装的生产依赖，所有内容都在测试归档内；不借用工作区 node_modules 链接。
async function copyDependencies(stage) {
  const packages = new Map()
  const placed = new Set()
  const visit = async (name, parent, stageParent = stage) => {
    const record = installedPackage(name, parent)
    const previous = packages.get(name)
    if (previous?.root === record.root) return
    const destination = join(previous ? stageParent : stage, 'node_modules', name)
    if (placed.has(destination)) return
    placed.add(destination)
    if (!previous) packages.set(name, record)
    await cp(record.root, destination, {
      recursive: true,
      dereference: true,
      filter: (source) => {
        const path = relative(record.root, source)
        if (path.split('/').some((part) => ['node_modules', '.git', '.DS_Store'].includes(part)))
          return false
        if (record.manifest.name === 'typescript' && /^lib\/lib[\w.-]*\.d\.ts$/u.test(path))
          return true
        return !/(?:\.map|\.tsx?|\.mts|\.cts|\.tsbuildinfo)$/iu.test(path)
      },
    })
    const dependencies = new Set([
      ...Object.keys(record.manifest.dependencies ?? {}),
      ...Object.keys(record.manifest.peerDependencies ?? {}).filter(
        (dependency) => !record.manifest.peerDependenciesMeta?.[dependency]?.optional
      ),
    ])
    for (const dependency of dependencies) await visit(dependency, record.root, destination)
  }
  await visit('@velaros-ai/script', repository)
  await visit('@velaros-ai/velaros', repository)
  await visit(process.arch === 'arm64' ? 'node-bin-darwin-arm64' : 'node-darwin-x64', repository)
  return packages
}

function runPackagedElectron(executable, directory) {
  const environment = {
    ...process.env,
    PATH: '',
    VELAROS_SCRIPT_TEST_DATA: join(directory, 'user-data'),
  }
  for (const name of ['ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ASAR', 'NODE_OPTIONS', 'NODE_PATH'])
    delete environment[name]
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(executable, [], {
      cwd: '/',
      env: environment,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    let timedOut = false
    let forced
    const killGroup = (signal) => {
      if (!child.pid) return
      try {
        process.kill(-child.pid, signal)
      } catch (error) {
        if (error.code !== 'ESRCH') throw error
      }
    }
    const timeout = setTimeout(() => {
      timedOut = true
      killGroup('SIGTERM')
      forced = setTimeout(() => killGroup('SIGKILL'), 1_000)
    }, 30_000)
    const append = (chunk) => {
      output = `${output}${chunk}`.slice(-128_000)
    }
    child.stdout.on('data', append)
    child.stderr.on('data', append)
    child.once('error', (error) => {
      clearTimeout(timeout)
      clearTimeout(forced)
      killGroup('SIGKILL')
      rejectRun(error)
    })
    child.once('close', (code, signal) => {
      clearTimeout(timeout)
      clearTimeout(forced)
      killGroup('SIGKILL')
      resolveRun({ code, signal, timedOut, output })
    })
  })
}

test(
  'packaged ASAR script runtime works with RunAsNode disabled and native standard libraries',
  {
    skip: process.platform !== 'darwin',
    timeout: 120_000,
  },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-script-packaged-'))
    const originalExecutable = require('electron')
    const sourceApp = resolve(originalExecutable, '../../..')
    const { flipFuses, getCurrentFuseWire, FuseVersion, FuseV1Options } =
      builderRequire('@electron/fuses')
    const originalFuses = await getCurrentFuseWire(sourceApp)
    try {
      const stage = join(directory, 'stage')
      await mkdir(stage)
      await mkdir(join(directory, 'user-data'))
      const packages = await copyDependencies(stage)
      const { build } = require('esbuild')
      for (const [entry, output] of [
        ['src/main/infrastructure/process/StandardNodeRuntime.ts', 'standard-node.mjs'],
      ])
        await build({
          absWorkingDir: repository,
          entryPoints: [entry],
          outfile: join(stage, output),
          bundle: true,
          platform: 'node',
          target: 'node22',
          format: 'esm',
          packages: 'external',
          logLevel: 'warning',
        })
      await copyFile(
        join(import.meta.dirname, 'fixtures/skill-process-main.mjs'),
        join(stage, 'skill-process-main.mjs')
      )
      await copyFile(
        join(import.meta.dirname, 'fixtures/script-process-main.mjs'),
        join(stage, 'script-process-main.mjs')
      )
      await writeFile(
        join(stage, 'package.json'),
        JSON.stringify({
          name: 'velaros-script-packaged-test',
          version: '1.0.0',
          type: 'module',
          main: './main.mjs',
        })
      )
      await writeFile(
        join(stage, 'main.mjs'),
        `
import assert from 'node:assert/strict'
import { app } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolveStandardNodeExecutable } from './standard-node.mjs'

process.stdout.write('SCRIPT_PACKAGED_BOOT\\n')
void (async () => {
const { codeProgramChecker } = await import('@velaros-ai/script')
assert.equal(app.isPackaged, true)
assert.match(import.meta.url, /app\\.asar\\/main\\.mjs$/u)
const valid = codeProgramChecker.check({
  source: 'const values = new Map([["answer", 21]]); export default await Promise.resolve([...values.values()].map(value => value * 2));',
  granted: [],
})
assert.equal(valid.ok, true, JSON.stringify(valid))
// 模型交的程序只查语法（ADR 0019）；打包后的 TypeScript 标准库照样要能用，拿给代码模版的完整类型检查来验
const invalid = codeProgramChecker.typecheck({ source: 'export default [1].map(value => value.toUpperCase());', granted: [] })
assert.equal(invalid.ok, false)
assert.ok(invalid.diagnostics.some(diagnostic => diagnostic.code === 2339), JSON.stringify(invalid))
process.stdout.write('SCRIPT_PACKAGED_LIBS_VERIFIED\\n')
const { createNodeCodeRunner } = await import('@velaros-ai/script')
const nodeOptions = {
  cwd:process.env.VELAROS_SCRIPT_TEST_DATA,
  directory:process.env.VELAROS_SCRIPT_TEST_DATA+'/runs',
  packageDirectory:process.resourcesPath+'/node-runtime',
  execute:async (request,onOutput,signal) => {
    const env={...process.env,...request.environment};
    if(request.preload) env.NODE_OPTIONS=(env.NODE_OPTIONS ?? '')+' --import '+JSON.stringify(request.preload);
    const args=request.entrypoint ? [request.entrypoint] : ['--input-type=module','-e',request.bootstrap ?? request.source];
    const result=await promisify(execFile)(resolveStandardNodeExecutable(),args,{cwd:request.cwd,env,signal});
    onOutput(result.stdout); onOutput(result.stderr);
    return {exitCode:0,signal:null,...result};
  }
};
const node = createNodeCodeRunner(nodeOptions);
const {verifyPackagedSkills}=await import('./skill-process-main.mjs');
await verifyPackagedSkills(nodeOptions.execute);
const native=await node.run({source:'import {readFile} from "node:fs/promises"; console.log(JSON.parse(await readFile(process.env.VELAROS_HOST_DIR+"/index.json","utf8")).capabilities.length);',timeoutMs:5000,operations:{},modules:{},blobs:{},input:undefined},async()=>({}),()=>{});
assert.equal(native.ok,true,JSON.stringify(native));
assert.equal(native.process.stdout.trim(),'0');
process.stdout.write('SCRIPT_PACKAGED_NODE_VERIFIED\\n');
await import('./script-process-main.mjs')
})().catch(error => {
  process.stderr.write(String(error?.stack ?? error) + '\\n')
  app.exit(1)
})
`
      )

      const appPath = join(directory, 'Script Runtime Smoke.app')
      await cp(sourceApp, appPath, { recursive: true, verbatimSymlinks: true })
      const executable = join(appPath, 'Contents/MacOS/ScriptRuntimeSmoke')
      await rename(join(appPath, 'Contents/MacOS/Electron'), executable)
      const plist = builderRequire('plist')
      const infoPath = join(appPath, 'Contents/Info.plist')
      const info = plist.parse(await readFile(infoPath, 'utf8'))
      info.CFBundleExecutable = 'ScriptRuntimeSmoke'
      info.CFBundleIdentifier = 'com.velaros.script-runtime-smoke'
      await writeFile(infoPath, plist.build(info))
      const resources = join(appPath, 'Contents/Resources')
      await rm(join(resources, 'default_app.asar'), { force: true })
      const archivePath = join(resources, 'app.asar')
      await prepareNodeRuntimePackages(repository, join(resources, 'node-runtime'))
      const asar = builderRequire('@electron/asar')
      await asar.createPackageWithOptions(stage, archivePath, { unpack: '**/node-*/bin/node' })
      const entries = asar.listPackage(archivePath).map(normalizeAsarEntry)
      assertSafeArchiveEntries(entries)
      const executableNode = await assertPackagedNodeRuntime(entries, `${archivePath}.unpacked`)
      await assertNodeRuntimePackages(join(resources, 'node-runtime'), executableNode)
      await assertPackagedTypeScriptStandardLibrary(
        {
          entries,
          read: (path) => asar.extractFile(archivePath, path.slice(1)).toString('utf8'),
        },
        join(packages.get('typescript').root, 'lib')
      )
      await flipFuses(appPath, {
        version: FuseVersion.V1,
        [FuseV1Options.RunAsNode]: false,
        [FuseV1Options.OnlyLoadAppFromAsar]: true,
        resetAdHocDarwinSignature: true,
      })
      const fuses = await getCurrentFuseWire(appPath)
      assert.equal(fuses[FuseV1Options.RunAsNode], 48)
      assert.equal(fuses[FuseV1Options.OnlyLoadAppFromAsar], 49)

      const result = await runPackagedElectron(executable, directory)
      assert.equal(result.timedOut, false, result.output)
      assert.equal(result.code, 0, `${result.signal ?? ''}\n${result.output}`)
      assert.match(result.output, /SCRIPT_PACKAGED_LIBS_VERIFIED/u)
      assert.match(result.output, /SCRIPT_PACKAGED_NODE_VERIFIED/u)
      assert.match(result.output, /SCRIPT_PACKAGED_SKILLS_VERIFIED/u)
      const line = result.output
        .split('\n')
        .find((value) => value.startsWith('SCRIPT_PROCESS_VERIFIED '))
      assert.ok(line, result.output)
      const report = JSON.parse(line.slice('SCRIPT_PROCESS_VERIFIED '.length))
      assert.deepEqual(
        report.cases.map((entry) => entry.name),
        [
          'computation-host-call-output',
          'program-error',
          'timeout',
          'abort-before-run',
          'abort-running',
          'execa-file-and-fork-import',
        ]
      )
      assert.ok(report.cases.every((entry) => entry.released))
    } finally {
      await rm(directory, { recursive: true, force: true })
      assert.deepEqual(
        await getCurrentFuseWire(sourceApp),
        originalFuses,
        'project Electron fuses must remain unchanged'
      )
    }
  }
)
