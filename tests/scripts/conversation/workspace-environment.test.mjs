// 用途：通过真实 Node 与模型请求验证基础会话、默认上下文与按需能力。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'

import { builtinSkillDirectories, createSkillRegistry } from '@velaros-ai/capabilities/skills'
import { createExclusiveSqliteLock } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'
import { resolveNodeRuntimeBinding } from '@velaros-ai/velaros/node'
import { nodeRuntimePackages } from '@velaros-ai/velaros/script'

const root = resolve(import.meta.dirname, '../../..')
await mkdir(join(root, '.velaros/workspace'), { recursive: true })
const directory = await mkdtemp(join(root, '.velaros/workspace/workspace-environment-test-'))
after(() => rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
const bundle = join(directory, 'entry.mjs')
const build = spawnSync(
  'bun',
  [
    'build',
    'tests/scripts/conversation/fixtures/workspaceEnvironmentEntry.ts',
    '--target=node',
    '--format=esm',
    '--packages=external',
    '--outfile',
    bundle,
  ],
  { cwd: root, encoding: 'utf8' }
)
assert.equal(build.status, 0, build.stderr)
const { WorkspaceSession, createShellHostRegistry, FeatureService, FeatureImport, PluginStore } =
  await import(pathToFileURL(bundle).href)

async function open(t, project = false, launchWorker = false, locateMarkItDown) {
  const work = await mkdtemp(join(directory, 'case-'))
  const cwd = join(work, 'files')
  const store = join(work, 'skills')
  await mkdir(cwd)
  await mkdir(store)
  await mkdir(join(work, 'state'))
  const registry = createSkillRegistry({
    directory: store,
    nodeVersion: process.versions.node,
    builtins: [
      ...builtinSkillDirectories().filter((directory) => basename(directory) === 'browser'),
      join(root, 'resources/skills/project'),
    ],
    packages: nodeRuntimePackages.defaults(),
    lock: createExclusiveSqliteLock(() => new DatabaseSync(join(store, 'lock.sqlite'))),
    installer: { install: async () => assert.fail('unexpected installation') },
  })
  const shells = createShellHostRegistry()
  const featureDirectory = join(work, 'features')
  const features = new FeatureService(
    registry,
    new FeatureImport(join(featureDirectory, 'staging')),
    new PluginStore(join(work, 'plugins'), join(root, 'resources/plugins')),
    {
      getPluginManifest: async () => assert.fail('unexpected distribution lookup'),
      fetchPluginArtifact: async () => assert.fail('unexpected download'),
    },
    { removeDefaultFeature: async () => assert.fail('unexpected uninstall') }
  )
  const frames = []
  const model = {
    id: 'workspace-environment-test',
    nativeTools: true,
    limits: { contextTokens: 128000, inputTokens: 110000, outputTokens: 12000 },
    estimate: async () => ({ tokens: 1000, precision: 'exact', basis: 'fixture' }),
    async *stream(request) {
      frames.push(request)
      if (launchWorker && frames.length === 1)
        yield {
          type: 'tool-call',
          value: {
            id: 'worker',
            name: 'exec',
            input: {
              code: `import {start,wait} from 'velaros:agents';const job=await start({title:'确认工作区',task:'确认当前工作区',profile:'worker'});console.log(JSON.stringify(await wait({id:job.id})));`,
            },
          },
        }
      else
        yield {
          type: 'tool-call',
          value: { id: 'finish', name: 'done', input: { message: '已检查' } },
        }
      yield { type: 'finish', reason: 'stop' }
    },
  }
  const host = new WorkspaceSession({
    shells,
    nodeExecutable: process.execPath,
    features,
    locateMarkItDown,
  })
  const handle = await host.open({
    assertCurrent: () => {},
    binding: await resolveNodeRuntimeBinding({
      cwd,
      executable: process.execPath,
      binding: { executionIdentity: work, authorizationScope: work },
    }),
    sessionId: 'session',
    resourcesDir: join(work, 'resources'),
    projects: project ? [cwd] : [],
    handoff: null,
    shellRoot: cwd,
    browser: {
      port: () => assert.fail('catalog discovery must not operate the browser'),
      environment: () => ({}),
    },
    model,
    dataDir: join(work, 'state'),
    signal: new AbortController().signal,
    confirmationMode: 'never-ask',
    showWidget: () => {},
    showCommandOutput: () => {},
  })
  t.after(async () => {
    await handle.close()
    await shells.dispose()
    await features.dispose()
  })
  await handle.session.context.append({ kind: 'user', body: '检查当前工作区环境' })
  return { handle, frames }
}

async function catalog(handle) {
  const result = await handle.session.execute({
    source: `import {readFile} from 'node:fs/promises';console.log(JSON.stringify(JSON.parse(await readFile(process.env.VELAROS_HOST_DIR+'/index.json','utf8')).capabilities.map(item=>item.module)));`,
  })
  assert.equal(result.result.failed, undefined, JSON.stringify(result))
  return JSON.parse(result.result.process.stdout)
}

test('基础会话挂载可用能力，不根据项目展示绑定追加工作方法', async (t) => {
  for (const project of [false, true]) {
    await t.test(project ? '绑定项目' : '基础会话', async (t) => {
      const { handle, frames } = await open(t, project)
      const modules = await catalog(handle)
      for (const id of [
        'velaros:features',
        'velaros:project',
        'velaros:browser',
        'velaros:sandbox',
        'velaros:office',
      ])
        assert(modules.includes(id), id)
      assert(!modules.includes('velaros:markitdown'))
      assert(!modules.includes('velaros:skills'))
      assert(!modules.includes('velaros:long-term-memory'))
      for await (const event of handle.session.submit('确认执行环境'))
        assert.notEqual(event.type, 'error', JSON.stringify(event))
      assert.match(frames[0].instructions, /Node.js ESM/)
      assert.doesNotMatch(
        JSON.stringify(frames[0]),
        /velaros:markitdown|desktop\.markitdown|toMarkdown/i
      )
      assert.match(JSON.stringify(frames[0]), /desktop\.sandbox\/rehearse/u)
      assert.doesNotMatch(
        frames[0].instructions,
        /import \{commit, inspect, undo\}|inspect\(\{maxTextChars:4000|rgPath|新增测试/
      )
    })
  }
})

test('只在可定位转换器时装配独立的 MarkItDown 模块', async (t) => {
  const { handle, frames } = await open(t, false, false, () => ({
    command: process.execPath,
    packageRoot: directory,
    version: 'fixture',
  }))
  assert((await catalog(handle)).includes('velaros:markitdown'))
  for await (const event of handle.session.submit('确认执行环境'))
    assert.notEqual(event.type, 'error')
  assert.match(JSON.stringify(frames[0]), /velaros:markitdown/)
})

test('Desktop exposes both PDF conversion operations to model scripts', async (t) => {
  const { handle } = await open(t)
  const receipt = await handle.session.execute({
    source: `import {wordToPdf, latexToPdf} from 'velaros:office'; console.log([typeof wordToPdf, typeof latexToPdf].join(','));`,
  })
  assert.equal(receipt.result.failed, undefined, JSON.stringify(receipt))
  assert.equal(receipt.result.process.stdout.trim(), 'function,function')
})

test('基础会话可按需加载浏览器能力，无需切换工作区', async (t) => {
  const { handle, frames } = await open(t)
  assert.equal((await catalog(handle)).includes('velaros:browser'), true)
  const loaded = await handle.session.execute({
    source: `import {load} from 'velaros:features';console.log(Boolean((await load({id:'@velaros-ai/skill-browser'})).instructions));`,
  })
  assert.equal(loaded.result.failed, undefined, JSON.stringify(loaded))
  assert.equal(loaded.result.process.stdout.trim(), 'true')
  assert.equal((await catalog(handle)).includes('velaros:browser'), true)
  for await (const event of handle.session.submit('继续日常任务'))
    assert.notEqual(event.type, 'error', JSON.stringify(event))
  assert.doesNotMatch(frames[0].instructions, /commit\(|新增测试|rgPath/)
})

test('基础会话直接使用 Project 的 JS/TS 语义诊断', async (t) => {
  const { handle } = await open(t)
  const result = await handle.session.execute({
    source: `
      import { writeFile } from 'node:fs/promises'
      import { query } from 'velaros:code'
      await writeFile('sample.ts', 'export const count: number = "wrong"')
      export default await query({ intent: 'diagnostics', path: 'sample.ts' })
    `,
  })
  assert.equal(result.result.failed, undefined, JSON.stringify(result))
  assert.match(JSON.stringify(result.rawValue), /2322/u)
})

test('引用默认能力时需要能力服务', async (t) => {
  const shells = createShellHostRegistry()
  t.after(() => shells.dispose())
  const host = new WorkspaceSession({ shells, nodeExecutable: process.execPath })
  for (const selection of [
    {
      person: {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Fixture',
        templateId: 'engineering',
        templateVersion: 1,
        createdAt: 1,
        configuration: {
          capabilities: ['example-feature'],
          instructions: '',
          preferences: { language: 'auto', responseStyle: 'concise' },
        },
      },
    },
  ]) {
    await assert.rejects(
      host.open({
        ...selection,
        assertCurrent: () => {},
        shellRoot: directory,
        binding: { executionIdentity: 'missing-features', authorizationScope: 'missing-features' },
        sessionId: 'missing-features',
        dataDir: join(directory, 'missing-features'),
        signal: new AbortController().signal,
        confirmationMode: 'never-ask',
        model: {
          id: 'must-not-run',
          limits: { contextTokens: 128000, inputTokens: 110000, outputTokens: 12000 },
          async *stream() {
            yield assert.fail('missing Features must fail before model execution')
          },
        },
        showWidget() {},
        showCommandOutput() {},
      }),
      (error) => error.code === 'UNAVAILABLE'
    )
  }
})

test('匿名子任务具有独立基础上下文，不继承项目工作方法', async (t) => {
  const { handle, frames } = await open(t, true, true)
  for await (const event of handle.session.submit('核实子任务上下文'))
    assert.notEqual(event.type, 'error', JSON.stringify(event))
  assert(frames.length >= 3)
  assert.doesNotMatch(
    frames[1].instructions,
    /当前是项目工作区|import \{commit, inspect, undo\}|当前是浏览器工作区/
  )
})
