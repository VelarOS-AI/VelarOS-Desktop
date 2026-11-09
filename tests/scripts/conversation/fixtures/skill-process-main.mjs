import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { builtinSkillDirectories, BuiltinSkillNames, createNpmSkillInstaller, createSkillRegistry, skillCapabilityModules,skillComposition } from '@velaros-ai/capabilities/skills'
import { createExclusiveSqliteLock } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'
import { createLocalShellHost } from '@velaros-ai/velaros/execution/local'
import { createOperationRuntime } from '@velaros-ai/velaros/kernel'
import { createKernelScriptSession, createNodeCodeRunner, nodeRuntimePackages } from '@velaros-ai/velaros/script'

import { resolveStandardNodeExecutable, resolveStandardNodeVersion, resolveStandardNpmCli } from './standard-node.mjs'

/** 从真正 ASAR 启动的宿主安装并执行扩展，来源和安装根均位于独立用户数据目录。 */
export async function verifyPackagedSkills(execute) {
  const root = process.env.VELAROS_SCRIPT_TEST_DATA
  const source = join(root, 'skill-source')
  const store = join(root, 'skills')
  const runtimeRoot = join(process.resourcesPath, 'node-runtime')
  await mkdir(join(source, 'vendor/installed-proof'), { recursive: true })
  await mkdir(store)
  await writeFile(join(source, 'package.json'), JSON.stringify({ name: 'packaged-proof', version: '1.0.0', type: 'module',
    dependencies: { 'installed-proof': 'file:vendor/installed-proof' },
    agentSkill: { instructions: 'SKILL.md', packages: ['installed-proof'],
      capabilities: [{ module: 'skill:packaged-proof', entry: 'provider.mjs', contract: 'provider.d.ts' }] } }))
  await writeFile(join(source, 'vendor/installed-proof/package.json'), JSON.stringify({ name: 'installed-proof', version: '1.0.0', main: 'index.cjs' }))
  await writeFile(join(source, 'vendor/installed-proof/index.cjs'), 'module.exports = 42;')
  await writeFile(join(source, 'SKILL.md'), 'Packaged extension proof')
  await writeFile(join(source, 'provider.mjs'), 'export async function identity() {return {pid:process.pid,node:process.version}}')
  await writeFile(join(source, 'provider.d.ts'), '/** @OperationEffect none */\nexport function identity(): Promise<{pid:number;node:string}>;')
  const host = createLocalShellHost({ cwd: root, processConfinement: { mode: 'danger-full-access' } })
  const create = () => createSkillRegistry({ directory: store, nodeVersion: resolveStandardNodeVersion(), packages: nodeRuntimePackages.defaults(runtimeRoot), builtins: builtinSkillDirectories(join(runtimeRoot, 'skills')),
    lock: createExclusiveSqliteLock(() => new DatabaseSync(join(store, 'lock.sqlite'), { timeout: 0 })),
    installer: createNpmSkillInstaller({ executable: resolveStandardNodeExecutable(), npmCli: resolveStandardNpmCli(runtimeRoot), cacheDirectory: join(store, 'npm-cache'), host }) })
  let lease; let kernel
  try {
    const skills = create()
    const installed = await skills.install({ directory: source }, new AbortController().signal)
    assert.ok(JSON.parse(await readFile(join(installed.directory, 'package-lock.json'), 'utf8')).lockfileVersion)
    // 冷启动重读持久索引。
    const reopened = create()
    assert.deepEqual((await reopened.list()).map(record => record.manifest.name).sort(), [...Object.values(BuiltinSkillNames), installed.manifest.name].sort())
    lease = await reopened.acquire(skillComposition.select(await reopened.list(), [{name:installed.manifest.name,generation:installed.generation,grants:['skill:packaged-proof']}], [BuiltinSkillNames.jsts]))
    const node = { cwd: root, directory: join(root, 'skill-runs'), packageDirectory: runtimeRoot, runtime: lease.environment, execute }
    const modules = await skillCapabilityModules.create({ registry: reopened, lease, node })
    const records = new Map()
    kernel = createOperationRuntime({ modules, journal: {
      read: async (_session, id) => records.get(id) ?? null,
      claim: async prepared => { const current=records.get(prepared.id); if(current)return current; records.set(prepared.id,{phase:'reserved',prepared});return null },
      prepare: async prepared => { records.set(prepared.id,{phase:'prepared',prepared}) },
      settle: async receipt => { records.set(receipt.invocation.id,{phase:'settled',prepared:receipt.invocation,receipt}) },
    } })
    const run = id => createKernelScriptSession({ runtime: kernel, runner: createNodeCodeRunner(node), sessionId: 'packaged', executionId: id,
      allowedModules: ['skill:packaged-proof'] }).run({source: `
        import {Project} from 'ts-morph'; import {format} from 'prettier';
        if(new Project({useInMemoryFileSystem:true}).getSourceFiles().length !== 0) throw Error('jsts runtime failed');
        if(!(await format('let n=1',{parser:'typescript'})).includes('let n = 1')) throw Error('jsts formatting failed');
        import value from 'installed-proof'; import {identity} from 'skill:packaged-proof';
        import {readFile} from 'node:fs/promises'; import {join} from 'node:path';
        const catalog=JSON.parse(await readFile(join(process.env.VELAROS_HOST_DIR,'index.json'),'utf8'));
        const pkg=catalog.packages.find(item=>item.name==='execa');
        const manifest=JSON.parse(await readFile(pkg.packageJson,'utf8'));
        if(manifest.version!==pkg.version || !(await readFile(pkg.readme,'utf8')).includes('execa')) throw Error('package references unavailable');
        if(!(await readFile(join(pkg.root,manifest.exports.types),'utf8')).includes('execa')) throw Error('package types unavailable');
        export default {value,identity:await identity()};
      `})
    const result = await run('allowed')
    assert.equal(result.checked, true)
    assert.equal(result.result.failed, undefined, JSON.stringify(result))
    assert.equal(result.rawValue.value, 42)
    assert.notEqual(result.rawValue.identity.pid, process.pid)
    assert.equal(result.rawValue.identity.node, `v${resolveStandardNodeVersion()}`)
    await reopened.remove('packaged-proof')
    const denied = await run('revoked')
    assert.equal(denied.checked, true)
    assert.match(denied.result.failed.message, /授权已失效/u)
    process.stdout.write('SCRIPT_PACKAGED_SKILLS_VERIFIED\n')
  } finally {
    await kernel?.dispose()
    await lease?.release()
    await host.dispose()
  }
}
