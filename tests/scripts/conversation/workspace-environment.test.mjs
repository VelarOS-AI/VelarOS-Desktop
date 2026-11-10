// 用途：通过真实 Node 与模型请求验证工作区提示词、默认能力及按需加载边界。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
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
const {
  WorkspaceSession,
  createShellHostRegistry,
  spaceRegistry,
  FeatureService,
  FeatureStore,
  FeatureImport,
  PluginStore,
} = await import(pathToFileURL(bundle).href)

async function open(t, space, launchWorker = false) {
  const work = await mkdtemp(join(directory, 'case-'))
  const cwd = join(work, 'files')
  const store = join(work, 'skills')
  await mkdir(cwd)
  await mkdir(store)
  await mkdir(join(work, 'state'))
  const registry = createSkillRegistry({
    directory: store,
    nodeVersion: process.versions.node,
    builtins: builtinSkillDirectories(),
    packages: nodeRuntimePackages.defaults(),
    lock: createExclusiveSqliteLock(() => new DatabaseSync(join(store, 'lock.sqlite'))),
    installer: { install: async () => assert.fail('unexpected installation') },
  })
  const shells = createShellHostRegistry()
  const featureDirectory = join(work, 'features')
  const features = new FeatureService(
    registry,
    new FeatureStore(
      featureDirectory,
      createExclusiveSqliteLock(() => new DatabaseSync(join(featureDirectory, 'lock.sqlite')))
    ),
    new FeatureImport(join(featureDirectory, 'staging')),
    new PluginStore(join(work, 'plugins'), join(root, 'resources/plugins')),
    {
      getPluginManifest: async () => assert.fail('unexpected distribution lookup'),
      fetchPluginArtifact: async () => assert.fail('unexpected download'),
    }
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
              code: `import {start,wait} from 'velaros:agents';const job=await start({task:'确认当前工作区',profile:'worker'});console.log(JSON.stringify(await wait({agentId:job.id})));`,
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
  const host = new WorkspaceSession({ shells, nodeExecutable: process.execPath, features })
  const descriptor = spaceRegistry.get(space)
  const handle = await host.open({
    assertCurrent: () => {},
    binding: await resolveNodeRuntimeBinding({
      cwd,
      executable: process.execPath,
      binding: { executionIdentity: work, authorizationScope: work },
    }),
    sessionId: 'session',
    space,
    workspace: descriptor.binding === 'root' ? cwd : undefined,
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

test('three workspaces isolate default instructions while exposing authorized on-demand capabilities', async (t) => {
  for (const space of ['system', 'project', 'browser']) {
    await t.test(space, async (t) => {
      const { handle, frames } = await open(t, space)
      const modules = await catalog(handle)
      assert.equal(modules.includes('velaros:features'), true)
      assert.equal(modules.includes('velaros:skills'), false)
      assert.equal(modules.includes('velaros:person-memory'), false)
      assert.equal(modules.includes('velaros:project'), space === 'project')
      // 目录包含可按需激活的已授权模块；预设差异在实际装配的工作说明中核验。
      assert.equal(modules.includes('velaros:browser'), true)
      for await (const event of handle.session.submit('确认工作区'))
        assert.notEqual(event.type, 'error', JSON.stringify(event))
      const instructions = frames[0].instructions
      assert.match(instructions, /Node.js ESM/)
      assert.equal(instructions.includes('import {commit, inspect, undo}'), space === 'project')
      assert.equal(instructions.includes('inspect({maxTextChars:4000'), space === 'browser')
      assert.equal(instructions.includes('新增测试'), space === 'project')
      assert.equal(instructions.includes('rgPath'), space === 'project')
    })
  }
})

test('ordinary workspace loads browser explicitly without inheriting the project task prompt', async (t) => {
  const { handle, frames } = await open(t, 'system')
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

test('workspaces require the product service for explicit or default Features', async (t) => {
  const shells = createShellHostRegistry()
  t.after(() => shells.dispose())
  const host = new WorkspaceSession({ shells, nodeExecutable: process.execPath })
  for (const selection of [
    {
      space: 'system',
      person: {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Fixture',
        templateId: 'engineering',
        templateVersion: 1,
        createdAt: 1,
        configuration: {
          capabilities: ['example-feature'],
          tools: [],
          instructions: '',
          preferences: { language: 'auto', responseStyle: 'concise' },
        },
      },
    },
    { space: 'browser' },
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

test('registered Feature workspace preserves its environment identity in a real submission', async (t) => {
  const id = 'feature:research'
  const release = spaceRegistry.register({
    ...spaceRegistry.get('system'),
    id,
    defaultForBinding: false,
    environment: { modules: [], instructions: '当前是资料研究工作区。研究结果必须提供来源依据。' },
  })
  try {
    const { handle, frames } = await open(t, id)
    for await (const event of handle.session.submit('核实研究环境'))
      assert.notEqual(event.type, 'error', JSON.stringify(event))
    assert.match(frames[0].instructions, /当前是资料研究工作区/)
    assert.doesNotMatch(
      frames[0].instructions,
      /当前是日常工作区|当前是项目工作区|当前是浏览器工作区/
    )
    assert.equal((await catalog(handle)).includes('velaros:project'), false)
  } finally {
    release()
  }
})

test('worker inherits the workspace prompt and only the activated extension capabilities', async (t) => {
  const { handle, frames } = await open(t, 'project', true)
  for await (const event of handle.session.submit('核实子任务的工作区'))
    assert.notEqual(event.type, 'error', JSON.stringify(event))
  const worker = frames.find((frame) =>
    frame.instructions.includes('子任务只在本次分配范围内理解全貌')
  )
  assert.ok(worker, JSON.stringify(frames.map((frame) => frame.instructions)))
  assert.match(worker.instructions, /当前是项目工作区/)
  assert.match(worker.instructions, /import \{commit, inspect, undo\}/)
  assert.doesNotMatch(worker.instructions, /当前是浏览器工作区/)
})
