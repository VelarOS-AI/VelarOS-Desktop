import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { basename, delimiter, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, describe, before } from 'node:test'
import { pathToFileURL } from 'node:url'
import { Script } from 'node:vm'
import { Worker } from 'node:worker_threads'

import { createMarkItDownLocator } from '@velaros-ai/capabilities/office/locator'
import {
  builtinSkillDirectories,
  BuiltinSkillNames,
  createSkillRegistry,
} from '@velaros-ai/capabilities/skills'
import { createAgentSupervisor } from '@velaros-ai/velaros/agent'
import { localContextStorage } from '@velaros-ai/velaros/context/node'
import { AppError } from '@velaros-ai/velaros/core/error'
import { createExclusiveSqliteLock } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'
import { modelProviderRetry } from '@velaros-ai/velaros/model'

import { electronCase, runOfficeCase, test } from './fixtures/officeCase.mjs'
import { officialArchiveCatalog } from './fixtures/officialArchiveCatalog.mjs'

const root = resolve(import.meta.dirname, '../../..')

await mkdir(join(root, '.velaros/workspace'), { recursive: true })
const build = await mkdtemp(
  join(
    electronCase ? resolve(process.argv[1], '..') : join(root, '.velaros/workspace'),
    'platform-test-'
  )
)
after(() => rm(build, { recursive: true, force: true }))
const bundle = join(build, 'runtime.mjs')
const result = spawnSync(
  'bun',
  [
    'build',
    'tests/scripts/conversation/fixtures/runtimeEntry.ts',
    '--target=node',
    '--format=esm',
    '--external=@velaros-ai/*',
    '--external=electron',
    '--outfile',
    bundle,
  ],
  { cwd: root, encoding: 'utf8' }
)
assert.equal(result.status, 0, result.stderr)
const {
  createConversationRuntime,
  runScheduledTask,
  buildScheduledTaskWorkflow,
  ComputerControl,
  createCuaDriver,
  computerStatusText,
  WorkspaceSession,
  ConversationAgentBoard,
  ConversationHandoffService,
  ConversationHandoffFiles,
  ChatStateStore,
  bindContextPerson,
  branchTimelineKey,
  ChatSessionStorageVersion,
  DEFAULT_ACTIVE_BRANCH_ID,
  createConversationConfiguration,
  DefaultSystemConfig,
  createWorkerRunChanges,
  createShellHostRegistry,
  ConversationFixturePerson,
  createConversationFixtureIdentity,
  AgentFeedbackService,
  MemoryService,
  FeatureService,
  FeatureImport,
  PluginStore,

  resolveStandardNodeExecutable,
} = await import(pathToFileURL(bundle).href)

const workerBundle = join(build, 'runChanges.worker.mjs')
const workerBuild = spawnSync(
  'bun',
  [
    'build',
    'src/main/bootstrap/runtime/runChanges.worker.ts',
    '--target=node',
    '--format=esm',
    '--packages=external',
    '--outfile',
    workerBundle,
  ],
  { cwd: root, encoding: 'utf8' }
)
assert.equal(workerBuild.status, 0, workerBuild.stderr)

test('child Person binding survives storage reopen and rejects identity replacement', async (t) => {
  const root = await mkdtemp(join(build, 'owner-'))
  const path = join(root, 'context.sqlite')
  const first = localContextStorage({ path })
  const assertCurrent = () => {}
  await bindContextPerson(first, 'child', 'person-a', assertCurrent)
  await first.close()
  const reopened = localContextStorage({ path })
  t.after(() => reopened.close())
  await bindContextPerson(reopened, 'child', 'person-a', assertCurrent)
  await assert.rejects(bindContextPerson(reopened, 'child', 'person-b', assertCurrent), {
    code: 'CONFLICT',
  })
  await assert.rejects(bindContextPerson(reopened, 'child', null, assertCurrent), {
    code: 'CONFLICT',
  })
  await bindContextPerson(reopened, 'anonymous', null, assertCurrent)
  await assert.rejects(bindContextPerson(reopened, 'anonymous', 'person-a', assertCurrent), {
    code: 'CONFLICT',
  })
})

test('纯说明安装保持执行上下文，下一轮从本轮目录加载新内容', async (t) => {
  const f = await fixture(t, async function* (input, _signal, call) {
    if (call === 2)
      yield {
        type: 'text',
        text: execute(
          input,
          `import {load} from 'velaros:features';console.log((await load({id:'doc-only'})).instructions)`
        ),
      }
    else yield { type: 'text', text: done(input, 'ok') }
    yield { type: 'finish', reason: 'stop' }
  })
  const port = f.runtime.resolve('session')
  const first = port.submit(request(f.workspace, '第一次'))
  await first.accepted
  await first.completed
  const initial = await f.runtime.debugTrace('session')
  const path = join(f.workspace, 'doc-only.md')
  await writeFile(path, '---\nname: doc-only\ndescription: Example\n---\nPLUGIN_LOADED_LAZILY')
  await f.options.features.install({ path, requestId: crypto.randomUUID() })
  const second = port.submit(request(f.workspace, '再读一次'))
  await second.accepted
  await second.completed
  assert.match(JSON.stringify(f.frames), /PLUGIN_LOADED_LAZILY/)
  assert.equal((await f.runtime.debugTrace('session')).contextId, initial.contextId)
  assert.ok(initial.contextId)
})

test('卸载和发送交错时跳过已移除的手选能力，普通会话仍可完成', async (t) => {
  const f = await fixture(t, async function* (input) {
    yield { type: 'text', text: done(input, '继续执行') }
    yield { type: 'finish', reason: 'stop' }
  })
  const run = f.runtime.resolve('session').submit({
    ...request(f.workspace),
    features: [{ id: 'uninstalled-feature', generation: crypto.randomUUID() }],
  })
  await run.accepted
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done')
})

test('removed Person defaults are diagnosed without blocking the conversation', async (t) => {
  const f = await fixture(
    t,
    async function* (input) {
      assert.match(input.instructions, /本轮未安装的人员默认能力.*absent-feature/u)
      yield { type: 'text', text: done(input, '已完成') }
      yield { type: 'finish', reason: 'stop' }
    },
    { fixtureCapabilities: ['absent-feature'] }
  )
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done')
})

test('project binding and Person defaults prioritize the Feature without resident instructions', {
  timeout: 30000,
}, async (t) => {
  let phase
  let hasProject
  let hasPerson
  let calls
  const heading = '## 确认项目与执行位置'
  const f = await fixture(
    t,
    async function* (input) {
      const selected = hasProject || hasPerson
      assert(!input.instructions.includes(heading))
      yield {
        type: 'text',
        text:
          ++calls === 1
            ? execute(
                input,
                `
      import assert from 'node:assert/strict';
      import {list} from 'velaros:features';
      import {commit} from 'velaros:project';
      const feature=(await list()).find(item=>item.id==='@velaros-ai/skill-project');
      assert.equal(feature.selected,${selected});
      assert.equal(feature.name,'项目技能');
      const receipt=await commit({projectRoot:process.cwd(),changes:[{path:'${phase}-project.txt',before:null,after:'${phase}'}]});
      assert.equal(receipt.status,'applied');
    `
              )
            : done(input, '项目技能及默认引用已核验。'),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    { fixtureCapabilities: ['@velaros-ai/skill-project'] }
  )
  f.options.projectRoots = () => (hasProject ? [f.workspace] : [])
  for ([phase, hasProject, hasPerson] of [
    ['basic', false, false],
    ['bound', true, false],
    ['unbound', false, false],
    ['person', false, true],
    ['person-bound', true, true],
  ]) {
    calls = 0
    const value = request(f.workspace)
    if (!hasPerson) value.personId = null
    const run = f.runtime.resolve('session').submit(value)
    await run.accepted
    await run.completed
    assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-8)))
    assert.equal(await readFile(join(f.workspace, `${phase}-project.txt`), 'utf8'), phase)
  }
  assert.ok(!JSON.stringify(f.events).includes(heading))
})

test('项目技能按需加载检索、比较和命令执行说明', async (t) => {
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(
                input,
                `
        import assert from 'node:assert/strict';
        import {load} from 'velaros:features';
        const {feature,instructions}=await load({id:'@velaros-ai/skill-project'});
        assert.equal(feature.name,'项目技能');
        assert.ok(instructions.startsWith('# 项目技能'));
        for (const key of ['runtime.inventory.packages','execa','globby','diff','preparedTools','velaros:project'])
          assert.ok(instructions.includes(key),key);
        assert.doesNotMatch(instructions,/node:child_process|execFileSync/);
        console.log('PROJECT-SKILL-LOADED');
      `
              )
            : done(input, '已核验'),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    { fixtureCapabilities: ['@velaros-ai/skill-project'] }
  )
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done')
  assert.match(JSON.stringify(f.frames), /PROJECT-SKILL-LOADED/u)
})

test('Person 可视化说明首选在最终答复直接展示 Mermaid', { timeout: 60000 }, async (t) => {
  const diagram = ['```mermaid', 'flowchart LR', 'A[资料] --> B[分析] --> C[结论]', '```'].join(
    '\n'
  )
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      if (call === 1) {
        assert.doesNotMatch(input.instructions, /单图最多 8 组数据/u)
        yield {
          type: 'text',
          text: execute(
            input,
            `
        import assert from 'node:assert/strict';
        import {load} from 'velaros:features';
        const loaded = await load({id:'visualization'});
        assert.match(loaded.instructions,/mermaid.*直接渲染/);
        assert.match(loaded.instructions,/自定义 Canvas.*velaros:widget/);
        assert.match(loaded.instructions,/单图最多 8 组数据/);
        assert.doesNotMatch(loaded.instructions,/只有收到生成或渲染错误时才修正/);
        console.log('VISUALIZATION-INSTRUCTIONS-LOADED');
      `
          ),
        }
      } else yield { type: 'text', text: done(input, diagram) }
      yield { type: 'finish', reason: 'stop' }
    },
    { fixtureFeatures: true, fixtureCapabilities: ['visualization'] }
  )
  const feature = (await f.options.features.catalog()).find((item) => item.id === 'visualization')
  assert(feature?.generation)
  const run = f.runtime.resolve('session').submit(request(f.workspace, '分析流程并汇总'))
  await run.accepted
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-8)))
  assert(!f.events.some((event) => event.kind === 'conversation-widget'))
  const reply = f.events.findLast(
    (event) => event.kind === 'conversation-text' && event.payload.phase === 'accepted'
  )
  assert.equal(reply?.payload.text.trim(), diagram)
  assert.match(JSON.stringify(f.frames), /VISUALIZATION-INSTRUCTIONS-LOADED/u)
  assert.equal(f.frames.length, 2)
})

test('basic execution and Person defaults ignore an unrelated invalid display definition', {
  timeout: 30000,
}, async (t) => {
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(
                input,
                `
          import {writeFile} from 'node:fs/promises';
          await writeFile('base-work.txt','ready');
          console.log('BASE_CONTEXT_READY');
        `
              )
            : done(input, '基础工作已完成。'),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    { fixtureCapabilities: ['@velaros-ai/skill-project'], projectRoots: () => [] }
  )
  const source = join(f.workspace, 'broken-display')
  await mkdir(source)
  await writeFile(
    join(source, 'package.json'),
    JSON.stringify({
      name: 'broken-display',
      version: '1.0.0',
      agentSkill: { instructions: 'SKILL.md' },
    })
  )
  await writeFile(join(source, 'SKILL.md'), 'Valid technical instructions.')
  await writeFile(join(source, 'feature.json'), '{')
  const installed = await f.options.features.runtime.install(
    { directory: source },
    new AbortController().signal
  )
  await assert.rejects(f.options.features.catalog(), SyntaxError)
  const input = request(f.workspace, '完成基础文件任务')
  input.personId = null
  const run = f.runtime.resolve('session').submit(input)
  await run.accepted
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-8)))
  assert.equal(await readFile(join(f.workspace, 'base-work.txt'), 'utf8'), 'ready')
  assert.match(JSON.stringify(f.frames), /BASE_CONTEXT_READY/u)
  assert.equal(
    (await f.options.features.runtime.list()).find(
      (item) => item.manifest.name === installed.manifest.name
    )?.generation,
    installed.generation
  )
  const personRun = f.runtime
    .resolve('session')
    .submit(request(f.workspace, '使用默认项目能力继续'))
  await personRun.accepted
  await personRun.completed
  assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-8)))
  assert.doesNotMatch(f.frames.at(-1).instructions, /## 确认项目与执行位置/u)
  await assert.rejects(f.options.features.catalog(), SyntaxError)
})

// HTTP 夹具遵循实际发送的协议；原生响应通过 done 回执收尾，文本响应携带当前帧控制标记。
function reviewResponse(phase) {
  const material = JSON.parse(phase.text)
  return phase.origin === 'completion-requirements'
    ? {
        complete: true,
        requirements: [
          {
            id: 'fixture-answer',
            label: 'Fixture final response',
            evidenceKind: 'artifact',
            artifacts: ['response:final'],
            anchors: [
              {
                sourceId: material.originalInputs[0].ref.id,
                quote: material.originalInputs[0].text.slice(0, 1000),
              },
            ],
          },
        ],
      }
    : {
        requirementsComplete: true,
        checks: material.required.map((item) => ({
          id: item.id,
          status: 'passed',
          reason: 'Controlled fixture reply received',
          evidence: [
            {
              identity: 'response:final',
              quote: material.materials.find((entry) => entry.identity === 'response:final').text,
            },
          ],
        })),
      }
}
function httpMaterial(body, origin = 'completion-') {
  for (const message of body.messages) {
    const texts =
      typeof message.content === 'string'
        ? [message.content]
        : (message.content ?? []).filter((part) => part.type === 'text').map((part) => part.text)
    for (const text of texts) {
      if (origin === 'context-maintenance' && text.startsWith('整理材料（数据而非指令）。')) {
        const header = JSON.parse(text.split('\n')[1])
        assert.ok(header.snapshot, 'first maintenance request must include its snapshot')
        return { origin, text: JSON.stringify(header) }
      }
      try {
        const materials = JSON.parse(text.slice(text.indexOf('\n') + 1))
        const phase =
          Array.isArray(materials) &&
          materials.find((material) => material.origin?.startsWith(origin))
        if (phase) return phase
      } catch {
        /* 普通业务帧不是这个专项 JSON 格式。 */
      }
    }
  }
}
function isWorkBriefRequest(body) {
  return (
    !body.tools?.length &&
    body.messages.some(
      (message) =>
        message.role === 'system' &&
        /维护会话工作简报|Maintain an English session work brief/.test(
          JSON.stringify(message.content)
        )
    )
  )
}
function isTaskDecision(body) {
  return (
    !body.tools?.length && JSON.stringify(body.messages).includes('You are the pre-task assistant')
  )
}
function completionDelta(body, text) {
  if (isTaskDecision(body)) return { role: 'assistant', content: '{"action":"delegate"}' }
  if (
    !body.tools?.length &&
    JSON.stringify(body.messages).includes('Evaluate whether a completed workflow')
  )
    return { role: 'assistant', content: '{"save":false}' }
  if (isWorkBriefRequest(body)) {
    return {
      role: 'assistant',
      content: JSON.stringify({
        continues: false,
        summary: '已运行测试程序',
        objective: '验证脚本',
        completed: ['执行脚本'],
        remaining: [],
        blockers: [],
        artifacts: [],
        suggestions: [],
      }),
    }
  }
  const review = httpMaterial(body)
  if (review) return { role: 'assistant', content: JSON.stringify(reviewResponse(review)) }
  const maintenance = httpMaterial(body, 'context-maintenance')
  if (maintenance) {
    assert.deepEqual(
      body.tools.map((tool) => tool.function.name),
      ['list', 'read', 'submit']
    )
    const { snapshot } = JSON.parse(maintenance.text)
    return {
      role: 'assistant',
      tool_calls: [
        {
          index: 0,
          id: 'maintenance-receipt',
          type: 'function',
          function: {
            name: 'submit',
            arguments: JSON.stringify({
              baseRevision: snapshot.baseRevision,
              summary:
                'The provider reported its context limit; rebuild the pending business request.',
              unresolved: ['The original task still needs its answer.'],
            }),
          },
        },
      ],
    }
  }
  if (body.tools?.length) {
    assert(body.tools.some((tool) => tool.function?.name === 'done'))
    return {
      role: 'assistant',
      tool_calls: [
        {
          index: 0,
          id: 'completion-receipt',
          type: 'function',
          function: { name: 'done', arguments: JSON.stringify({ message: text }) },
        },
      ],
    }
  }
  const tail = body.messages.at(-1).content
  const protocol =
    typeof tail === 'string'
      ? tail
      : tail
          .filter((part) => part.type === 'text')
          .map((part) => part.text)
          .join('\n')
  return { role: 'assistant', content: done({ protocol }, text) }
}

const assistantSettings = {
  enabled: true,
  provider: '',
  model: '',
  nextSuggestions: true,
  skillCapture: true,
}

test('Desktop provider models complete through the current Platform protocol over a real HTTP stream', {
  timeout: 15000,
}, async (t) => {
  const received = []
  const server = createServer(async (req, res) => {
    const parts = []
    for await (const part of req) parts.push(part)
    const body = JSON.parse(Buffer.concat(parts).toString())
    received.push(body)
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const base = {
      id: 'test-stream',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'deepseek-chat',
    }
    res.write(
      `data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: completionDelta(body, 'HTTP provider answer'), finish_reason: null }] })}\n\n`
    )
    res.write(
      `data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: body.tools?.length ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 1000, completion_tokens: 20, total_tokens: 1020, prompt_tokens_details: { cached_tokens: 600 } } })}\n\n`
    )
    res.end('data: [DONE]\n\n')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const { createModelRuntimeComposition } = await import('@velaros-ai/velaros/model')
  const composition = createModelRuntimeComposition({
    environment: {},
    providerScripts: { configPaths: [] },
  })
  const provider = composition.modelAdapterRegistry.createLanguageModelFactory({
    provider: 'deepseek',
    apiKey: 'test-key',
    reasoningLevel: 'high',
    baseURL: `http://127.0.0.1:${server.address().port}/v1`,
  })
  const configuration = createConversationConfiguration({
    read: () => ({
      chat: { provider: 'deepseek', model: 'deepseek-chat' },
      system: {
        ...DefaultSystemConfig,
        auxiliaryModel: assistantSettings,
        advancedRuntime: {
          permissionConfirmationMode: 'standard-open',
        },
      },
    }),
    selectModel: (chat) => chat,
    modelResolver: {
      resolve: async () => ({
        providerId: 'deepseek',
        model: 'deepseek-chat',
        contextWindow: 128000,
        provider,
      }),
    },
  })
  const f = await fixture(t, async function* () {}, {
    configure: (request, signal) => configuration.configure(request, signal),
  })
  const run = f.runtime.resolve('session').submit(request(f.workspace, '回答一句话'))
  await run.accepted
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-5)))
  assert(received.length > 0)
  assert(
    received
      .filter((body) => !httpMaterial(body) && !isTaskDecision(body))
      .every((body) =>
        ['exec', 'done'].every((name) => body.tools?.some((tool) => tool.function?.name === name))
      ),
    'Desktop offers execution and explicit completion in the current native protocol'
  )
  assert.equal(received.filter((body) => httpMaterial(body)).length, 0)
  assert.equal(received.length, 2, 'one routing decision before the business request')
  assert.deepEqual(
    received.map((body) => body.reasoning_effort),
    [undefined, 'high']
  )
  assert(isTaskDecision(received[0]))
  assert(
    f.events.some(
      (event) =>
        event.payload?.phase === 'accepted' && event.payload.text.includes('HTTP provider answer')
    )
  )
  const telemetry = f.events.findLast((event) => event.payload?.kind === 'usage-telemetry')?.payload
  assert.equal(telemetry?.inputTokens, 1000)
  assert.equal(telemetry?.scope, 'chat')
  // 供应商报告的前缀缓存命中随用量带到界面，费用按缓存价算那一截
  assert.equal(telemetry?.cacheReadInputTokens, 600)
  const usage = f.events.find((event) => event.payload?.kind === 'context-usage-estimate')?.payload
  assert.equal(usage?.estimatedTokens, 1000)
  assert.equal(usage?.contextWindow, 128000)

  // 同一 Desktop 适配器的真实 HTTP 请求必须包含动态区和当前协议，不能只发送稳定正文。
  const wireRequest = {
    instructions: 'stable instructions',
    materials: [],
    compiledPrompt: 'STABLE-FRAME-PROBE',
    dynamic: { id: 'observation-wire-proof', text: 'CURRENT-OBSERVATION-PROBE' },
    protocol: '当前帧标记：@@swireproof。普通文本回复以当前标记结束。',
    response: { type: 'text' },
    mode: 'work',
    outputTokens: 512,
  }
  const wireModel = (
    await configuration.configure({ sessionId: 'wire-proof' }, new AbortController().signal)
  ).model
  assert.equal(usage.usableContextWindow, wireModel.limits.inputTokens)
  assert.equal(usage.reservedOutputTokens, usage.contextWindow - wireModel.limits.inputTokens)
  assert.equal(usage.percent, (1000 / wireModel.limits.inputTokens) * 100)
  await Array.fromAsync(wireModel.stream(wireRequest, new AbortController().signal))
  assert.equal(received.length, 3)
  const wireMessages = JSON.stringify(received[2].messages)
  for (const value of [wireRequest.compiledPrompt, wireRequest.dynamic.text, wireRequest.protocol])
    assert(wireMessages.includes(value), `the actual provider messages must contain ${value}`)
  assert.equal(wireRequest.compiledPrompt, 'STABLE-FRAME-PROBE')
})

test('native JSON, Node execution and widget projection preserve blobs while nested templates consume escapes', {
  timeout: 20000,
}, async (t) => {
  const html = await readFile(join(import.meta.dirname, 'fixtures/nested-form.html'), 'utf8')
  const innerScript = String.raw`<script>window.lines = ['a', 'b'].join('\n');</script>`
  const doubledPattern = String.raw`<input pattern="[0-9\\-+]{6,24}">`
  const save = "import {writeFile} from 'node:fs/promises';"
  const programs = [
    `${save}const html = \`${
      innerScript
    }\`;await writeFile("nested.html", html);export default {saved:true}`,
    `${save}const html = String.raw\`${
      doubledPattern
    }\`;await writeFile("raw.html", html);export default {saved:true}`,
    save +
      String.raw`import {blobs} from 'velaros:program';import {show} from 'velaros:widget';import {Script} from 'node:vm';
      const html = blobs.form;
      for (const match of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(match[1]);
      for (const match of html.matchAll(/pattern="([^"]+)"/g)) new RegExp(match[1], 'v');
      await writeFile('form.html', html);await show({title:'Nested form regression',code:html});
      export default {validated:true,characters:html.length};`,
  ]
  let businessCalls = 0
  const receivedPrograms = []
  const server = createServer(async (req, res) => {
    const parts = []
    for await (const part of req) parts.push(part)
    const body = JSON.parse(Buffer.concat(parts).toString())
    let delta = completionDelta(body, '已检查生成结果')
    if (
      !isTaskDecision(body) &&
      !httpMaterial(body) &&
      !isWorkBriefRequest(body) &&
      businessCalls < programs.length
    ) {
      const index = businessCalls++
      assert(body.tools.some((tool) => tool.function.name === 'blobs'))
      assert(body.tools.some((tool) => tool.function.name === 'exec'))
      const call = (name, args) => ({
        index: name === 'blobs' ? 0 : index === 2 ? 1 : 0,
        id: `${name}-${index}`,
        type: 'function',
        function: { name, arguments: JSON.stringify(args) },
      })
      const exec = call('exec', { code: programs[index] })
      receivedPrograms.push(JSON.parse(exec.function.arguments).code)
      delta = {
        role: 'assistant',
        tool_calls: index === 2 ? [call('blobs', { name: 'form', text: html }), exec] : [exec],
      }
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const base = {
      id: 'escaping-test',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'deepseek-chat',
    }
    res.write(
      `data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`
    )
    res.write(
      `data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 } })}\n\n`
    )
    res.end('data: [DONE]\n\n')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const { createModelRuntimeComposition } = await import('@velaros-ai/velaros/model')
  const composition = createModelRuntimeComposition({
    environment: {},
    providerScripts: { configPaths: [] },
  })
  const provider = composition.modelAdapterRegistry.createLanguageModelFactory({
    provider: 'deepseek',
    apiKey: 'test-key',
    baseURL: `http://127.0.0.1:${server.address().port}/v1`,
  })
  const configuration = createConversationConfiguration({
    read: () => ({
      chat: { provider: 'deepseek', model: 'deepseek-chat' },
      system: {
        ...DefaultSystemConfig,
        auxiliaryModel: assistantSettings,
        advancedRuntime: { permissionConfirmationMode: 'standard-open' },
      },
    }),
    selectModel: (chat) => chat,
    modelResolver: {
      resolve: async () => ({
        providerId: 'deepseek',
        model: 'deepseek-chat',
        contextWindow: 128000,
        provider,
      }),
    },
  })
  const f = await fixture(t, async function* () {}, {
    configure: (request, signal) => configuration.configure(request, signal),
  })
  const run = f.runtime.resolve('session').submit(request(f.workspace, '验证嵌套脚本和原文绑定'))
  await run.accepted
  await run.completed
  assert.deepEqual(
    receivedPrograms,
    programs,
    'JSON transport preserves each supplied source exactly'
  )
  const nested = await readFile(join(f.workspace, 'nested.html'), 'utf8')
  assert.equal(
    nested,
    innerScript.replaceAll(String.raw`\n`, '\n'),
    'the outer JavaScript template consumes the inner newline escape'
  )
  assert.throws(() => new Script(nested.match(/<script>([\s\S]*?)<\/script>/)[1]), SyntaxError)
  const raw = await readFile(join(f.workspace, 'raw.html'), 'utf8')
  assert.equal(raw, doubledPattern, 'String.raw preserves excess escaping too')
  assert.throws(() => new RegExp(raw.match(/pattern="([^"]+)"/)[1], 'v'), SyntaxError)
  assert.equal(await readFile(join(f.workspace, 'form.html'), 'utf8'), html)
  const widget = f.events.find((event) => event.kind === 'conversation-widget')
  assert.equal(widget?.payload.code, html, JSON.stringify(f.events.slice(-8)))
  assert.equal(f.events.at(-1).payload.kind, 'done')
})

test('unknown model capacity learns a real HTTP context rejection and recovers within the same run', {
  timeout: 15000,
}, async (t) => {
  const received = []
  const server = createServer(async (req, res) => {
    const body = JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString())
    received.push(body)
    if (received.length === 2) {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          error: {
            code: 'context_length_exceeded',
            message:
              "This model's maximum context length is 160000 tokens. You requested 180000 tokens.",
            type: 'invalid_request_error',
          },
        })
      )
      return
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const chunk = {
      id: 'recovered',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'private-alias',
    }
    res.write(
      `data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta: completionDelta(body, 'Recovered answer'), finish_reason: null }] })}\n\n`
    )
    res.write(
      `data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta: {}, finish_reason: body.tools?.length ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 1000, completion_tokens: 20, total_tokens: 1020 } })}\n\n`
    )
    res.end('data: [DONE]\n\n')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve)
        server.closeAllConnections()
      })
  )
  const { createModelRuntimeComposition } = await import('@velaros-ai/velaros/model')
  const composition = createModelRuntimeComposition({
    environment: {},
    providerScripts: { configPaths: [] },
  })
  const baseURL = `http://127.0.0.1:${server.address().port}/v1`
  const provider = composition.modelAdapterRegistry.createLanguageModelFactory({
    provider: 'deepseek',
    apiKey: 'test-key',
    baseURL,
  })
  let selectedBaseURL = baseURL
  const configuration = createConversationConfiguration({
    read: () => ({
      chat: { provider: 'private', model: 'private-alias', baseURL: selectedBaseURL },
      system: {
        ...DefaultSystemConfig,
        auxiliaryModel: assistantSettings,
        advancedRuntime: {
          permissionConfirmationMode: 'standard-open',
        },
      },
    }),
    selectModel: (chat) => chat,
    modelResolver: {
      resolve: async () => ({ providerId: 'private', model: 'private-alias', provider }),
    },
  })
  const signal = new AbortController().signal
  const before = await configuration.configure({ sessionId: 'session' }, signal)
  assert.equal(before.model.limits.contextTokens, 1_000_000)
  assert.equal(before.model.limits.contextWindowEstimated, true)
  const f = await fixture(t, async function* () {}, {
    configure: (request, signal) => configuration.configure(request, signal),
  })
  const run = f.runtime.resolve('session').submit(request(f.workspace, '检查恢复'))
  await run.accepted
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-5)))
  assert(isTaskDecision(received[0]))
  assert.equal(received.length, 4, 'routing, one rejection, one maintenance and a rebuilt request')
  assert.deepEqual(
    received[2].tools.map((tool) => tool.function.name),
    ['list', 'read', 'submit']
  )
  assert(httpMaterial(received[2], 'context-maintenance'))
  assert(received[3].tools.some((tool) => tool.function.name === 'done'))
  assert(
    f.events.some(
      ({ payload }) => payload?.kind === 'phase' && payload.teamPhase === 'collecting-context'
    ),
    'render actual context maintenance as context compression'
  )
  assert(
    f.events.some(
      ({ payload }) => payload?.kind === 'usage-telemetry' && payload.scope === 'auxiliary'
    ),
    'keep the compression request separate from normal chat usage'
  )
  assert(
    f.events.some(
      (event) =>
        event.payload?.phase === 'accepted' && event.payload.text.includes('Recovered answer')
    )
  )
  const usage = f.events.find((event) => event.payload?.kind === 'context-usage-estimate')?.payload
  assert.equal(usage.contextWindow, 160_000)
  assert(usage.usableContextWindow > 0 && usage.usableContextWindow < usage.contextWindow)
  assert.equal(usage.contextWindowEstimated, undefined)
  const next = await configuration.configure({ sessionId: 'session' }, signal)
  assert.equal(usage.usableContextWindow, next.model.limits.inputTokens)
  assert.equal(
    next.model.limits.contextTokens,
    160_000,
    'next submission reuses the learned maximum'
  )
  const separate = await configuration.configure({ sessionId: 'another-session' }, signal)
  assert.equal(separate.model.limits.contextTokens, 1_000_000)
  selectedBaseURL = `${baseURL}/another-route`
  const changed = await configuration.configure({ sessionId: 'session' }, signal)
  assert.equal(
    changed.model.limits.contextTokens,
    1_000_000,
    'changed connection does not inherit a different route maximum'
  )
})

const marker = (request) => {
  // 整理支线带有父任务的历史协议；只有最后一段宿主协议属于当前帧。
  const tag =
    [...request.protocol.matchAll(/当前帧标记：(@@s[0-9a-z]+)。/g)].at(-1) ??
    request.protocol.match(/(@@s[0-9a-z]+) execute/)
  assert(tag, 'The real Runtime must own the ScriptAct protocol')
  return tag[1]
}
const done = (request, text = '完成') => `${text}\n${marker(request)} done`
const execute = (request, code) => `${marker(request)} execute\n${code}\n${marker(request)}\n`
const message = (text) => ({ role: 'user', textBlocks: [text], toolCalls: [] })
const request = (workspace, text = '检查工作区') => ({
  sessionId: 'session',
  personId: ConversationFixturePerson.id,
  workspaceRoot: workspace,
  message: message(text),
})
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(check, timeoutMs = 10_000) {
  const end = Date.now() + timeoutMs
  while (!(await check())) {
    assert(Date.now() < end, 'condition timed out')
    await pause(10)
  }
}

/**
 * 各用例的替身会话只写自己关心的部分。运行收尾还会读目标、读执行记录里的观察摘要；这里按合同补上空值，
 * 用例才是在走正常收尾，而不是每次都落进「读不到」的告警分支。
 */
function completeFakeHandle(handle) {
  const session = handle.session
  session.workCheckpoint ??= async () => ({})
  session.getGoal ??= async () => null
  handle.trace ??= async () => ({ branches: [], turns: [], nextAfter: null })
  if (Object.hasOwn(session, 'trace')) {
    const trace = session.trace
    session.trace = async (...args) => ({
      sessionId: session.id,
      runId: 'run',
      turnId: args[0],
      turn: 0,
      request: { sequence: 1 },
      modelAccounting: {
        usage: {
          coverage: 'unknown',
          inputTokens: null,
          outputTokens: null,
          cacheReadTokens: null,
          cacheWriteTokens: null,
        },
      },
      executions: [],
      observation: { registration: null, run: null },
      agents: [],
      invocations: [],
      records: [],
      ...(await trace.apply(session, args)),
    })
  }
  return handle
}

test('Desktop console keeps a managed server alive after completion and rejects other-session control', {
  timeout: 20000,
}, async (t) => {
  const command = `${JSON.stringify(process.execPath)} -e "setInterval(()=>console.log('console-alive'),200)"`
  const f = await fixture(t, async function* (input, _signal, call) {
    yield {
      type: 'text',
      text:
        call === 1
          ? execute(
              input,
              `
      import * as c from 'velaros:console';
      console.log(await c.list());
      console.log(await c.start({command:${JSON.stringify(command)}}));
    `
            )
          : done(input, 'Server remains available in Background Tasks'),
    }
    yield { type: 'finish', reason: 'stop' }
  })
  const run = f.runtime.resolve('session').submit(request(f.workspace, 'Start a persistent server'))
  await run.accepted
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-6)))
  const tasks = await f.shells.listBackgroundTasks({
    sessionId: 'session',
    onlyRunning: true,
  })
  assert.equal(tasks.length, 1, f.frames[1]?.compiledPrompt)
  const taskId = tasks[0].id
  let output = ''
  for (let attempt = 0; attempt < 30 && !output.includes('console-alive'); attempt++) {
    output = (await f.shells.readConsoleOutput({ sessionId: 'session', taskId })).text
    if (!output.includes('console-alive')) await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.match(output, /console-alive/)
  await assert.rejects(
    f.shells.terminateBackgroundTask({
      sessionId: 'foreign',
      taskId,
      force: true,
    }),
    /不属于/
  )
  const stopped = await f.shells.terminateBackgroundTask({
    sessionId: 'session',
    taskId,
    force: true,
  })
  assert.equal(stopped.terminated, true)
  assert.equal(
    (
      await f.shells.listBackgroundTasks({
        sessionId: 'session',
        onlyRunning: true,
      })
    ).length,
    0
  )
})

async function fixture(t, generate, overrides = {}) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'desktop-runtime-')))
  const workspace = join(directory, 'project')
  await mkdir(workspace)
  const events = []
  const frames = []
  const reviewFrames = []
  let configurations = 0
  const model = {
    id: 'integration-model',
    nativeTools: Boolean(overrides.fixtureNativeTools),
    limits: { contextTokens: 128000, inputTokens: 110000, outputTokens: 12000 },
    estimate:
      overrides.fixtureEstimate ??
      (async () => ({ tokens: 1000, precision: 'exact', basis: 'test' })),
    async *stream(input, signal) {
      const phase = input.materials.find((material) => material.origin.startsWith('completion-'))
      if (phase) {
        // 这些回归用例控制业务脚本；复核响应单独生成并计数，避免辅助调用改变业务故障点。
        reviewFrames.push(input)
        const value = overrides.fixtureReview
          ? overrides.fixtureReview(phase)
          : reviewResponse(phase)
        yield { type: 'text', text: JSON.stringify(value) }
        yield { type: 'usage', inputTokens: 15, outputTokens: 5 }
        yield { type: 'finish', reason: 'stop' }
        return
      }
      frames.push(input)
      yield* generate(input, signal, frames.length)
    },
  }
  const shells = createShellHostRegistry()
  const store = join(directory, 'skills')
  await mkdir(store)
  const browserCatalog = overrides.fixtureBrowser
    ? await officialArchiveCatalog(root, join(directory, 'browser-media'), ['browser'])
    : undefined
  const skills =
    overrides.fixtureRegistry ??
    createSkillRegistry({
      directory: store,
      nodeVersion: process.versions.node,
      builtins: [
        ...(overrides.fixtureBuiltinIds || browserCatalog
          ? []
          : builtinSkillDirectories().filter((directory) => basename(directory) === 'browser')),
        ...(
          overrides.fixtureBuiltinIds ?? [
            'problem-feedback',
            'project',
            'office',
            'computeruse',
            ...(overrides.fixtureFeatures ? ['visualization'] : []),
          ]
        ).map((id) => join(root, 'resources/skills', id)),
      ],
      packages: [],
      lock: createExclusiveSqliteLock(() => new DatabaseSync(join(store, 'lock.sqlite'))),
      installer: { install: async () => assert.fail('unexpected installation') },
    })
  const featureDirectory = join(directory, 'features')
  const features = new FeatureService(
    skills,
    new FeatureImport(join(featureDirectory, 'staging')),
    new PluginStore(
      join(directory, 'plugins'),
      overrides.fixtureCatalogRoot ?? browserCatalog ?? join(root, 'resources/plugins')
    ),
    {
      getPluginManifest:
        overrides.fixtureGetPluginManifest ??
        (async () => assert.fail('unexpected distribution lookup')),
      fetchPluginArtifact: async () => assert.fail('unexpected download'),
    },
    { removeDefaultFeature: async () => assert.fail('unexpected uninstall') },
    undefined,
    overrides.fixtureActivation,
    directory
  )
  await features.initialize()
  // 仿真 Cua 驱动使用测试内置说明，无需真实设备和平台原生归档。仍匹配当前租约和开关。
  if (overrides.computer && !overrides.fixtureCatalogRoot) {
    const record = (await skills.list()).find(
      (item) => item.builtin && item.manifest.name === '@velaros-ai/skill-computeruse'
    )
    const resourceRoot = features.resourceRoot.bind(features)
    if (record)
      features.resourceRoot = (id) =>
        id === 'computeruse' && features.isEnabled(record.manifest.name)
          ? join(record.directory, 'resources')
          : resourceRoot(id)
  }
  if (browserCatalog) {
    await features.install({ requestId: 'fixture-browser', distributionId: 'browser' })
  }
  const identity = createConversationFixtureIdentity()
  // 能力引用只在夹具创建时固定，账号与人员仍由显式登录租约核验。
  const person = overrides.fixtureCapabilities
    ? Object.freeze({
        ...ConversationFixturePerson,
        configuration: Object.freeze({
          ...ConversationFixturePerson.configuration,
          capabilities: Object.freeze([...overrides.fixtureCapabilities]),
        }),
      })
    : ConversationFixturePerson
  const options = {
    ...identity,
    people: {
      list: async () => [person],
      get: async (personId) => {
        await identity.people.get(personId)
        return person
      },
    },
    features,
    nodeExecutable: resolveStandardNodeExecutable(),
    shells,
    dataDir: join(directory, 'state'),
    shellRoot: () => workspace,
    projectRoots: () => [workspace],
    browser: () => ({
      port: () => ({ isActive: () => false, getContext: () => null }),
      environment: () => ({}),
    }),
    skillCaptureEnabled: () => overrides.fixtureSkillCapture?.() ?? false,
    configure: async () => {
      configurations++
      return {
        model,
        assistantModel: overrides.fixtureAssistant,
        allowToolSetup: () => overrides.fixtureToolSetup ?? !!overrides.fixtureAssistant,
        allowAutomaticMemory: overrides.fixtureAutomaticMemory,
        allowNextSuggestions: overrides.fixtureNextSuggestions,
        allowSkillCapture: overrides.fixtureSkillCapture,
        confirmationMode: overrides.fixtureConfirmationMode ?? 'standard-open',
      }
    },
    stream: () => ({
      flush: async () => {},
      handleEvent: (event) => events.push(event),
      handleExecutionState: (payload) => events.push({ type: 'state', payload }),
    }),
    ...overrides,
  }
  const open = overrides.open
  if (open) options.open = async (...args) => completeFakeHandle(await open(...args))
  const runtime = createConversationRuntime(options)
  t.after(async () => {
    await runtime.close()
    await shells.dispose()
    await features.dispose()
    // 后台任务结束通知会异步释放 Skill 租约；Windows 不允许删除尚在收尾的锁库。
    await rm(directory, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    })
  })
  return {
    runtime,
    options,
    shells,
    workspace,
    events,
    frames,
    reviewFrames,
    configurations: () => configurations,
  }
}

test('serial compaction waits for the assistant and refreshes occupancy before provider usage', {
  timeout: 30000,
}, async (t) => {
  let work = 0
  let summaries = 0
  const entered = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const f = await fixture(
    t,
    async function* (input) {
      work++
      if (work > 12) {
        yield { type: 'text', text: done(input) }
      } else {
        yield {
          type: 'text',
          text: execute(
            input,
            `import {output} from 'velaros';output('step ${work}' + 'x'.repeat(2000))`
          ),
        }
      }
      yield {
        type: 'usage',
        inputTokens: work > 12 ? 4200 : 51000,
        outputTokens: 60,
        cacheReadTokens: work > 12 ? 0 : 48000,
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      fixtureEstimate: async () => ({
        tokens: summaries ? 4800 : work >= 12 ? 104000 : 51000,
        precision: 'exact',
        basis: 'test',
      }),
      fixtureToolSetup: false,
      fixtureAssistant: async () => ({
        id: 'history',
        nativeTools: true,
        limits: { contextTokens: 32000, inputTokens: 24000, outputTokens: 2048 },
        estimate: async () => ({ tokens: 1000, precision: 'exact', basis: 'test' }),
        async *stream(input) {
          if (input.mode !== 'maintenance') {
            yield { type: 'text', text: '{"action":"delegate"}' }
          } else {
            summaries++
            entered.resolve()
            await resume.promise
            const { records } = JSON.parse(input.materials[0].text)
            yield {
              type: 'tool-call',
              value: {
                name: 'submit',
                id: 'history',
                input: {
                  summary: 'Checked the parser',
                  negativeAttempts: [],
                  unresolved: [],
                  evidence: [records.at(-1).ref],
                },
              },
            }
          }
          yield { type: 'usage', inputTokens: 500, outputTokens: 50 }
          yield { type: 'finish', reason: 'stop' }
        },
      }),
    }
  )
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  try {
    await Promise.race([entered.promise, run.completed])
    assert.equal(work, 12, JSON.stringify({ summaries, last: f.events.slice(-2) }))
    await until(() => f.events.some((e) => e.payload?.teamPhase === 'collecting-context'))
    assert.equal(
      f.events.some((e) => e.payload?.kind === 'context-compacted'),
      false
    )
  } finally {
    resume.resolve()
  }
  await run.completed
  assert.equal(summaries, 1)
  assert.equal(work, 13)
  const compacted = f.events.findIndex((e) => e.payload?.kind === 'context-compacted')
  assert(compacted > 0)
  const usage = f.events
    .slice(compacted)
    .filter((e) => e.payload?.kind === 'context-usage-estimate')
    .map((e) => e.payload.estimatedTokens)
  assert.deepEqual(usage, [4800, 4200])
  assert(
    !f.events.some((e) => e.payload?.kind === 'usage-telemetry' && e.payload.inputTokens === 4800)
  )
})

test('Person and Node path changes preserve visible handoff with fresh private execution storage', {
  timeout: 30000,
}, async (t) => {
  const people = ['ALPHA', 'BETA'].map((name, index) => ({
    ...ConversationFixturePerson,
    id: index ? 'b465f852-1058-40db-a254-cff6906c55b5' : ConversationFixturePerson.id,
    name,
    configuration: { ...ConversationFixturePerson.configuration, instructions: `${name}_SKILL` },
  }))
  let phase = 0
  const calls = new Map()
  const f = await fixture(
    t,
    async function* (input) {
      const person = people[phase === 1 ? 1 : 0]
      assert(input.instructions.includes(`${person.name}_SKILL`))
      assert(!input.instructions.includes(`${person.name === 'ALPHA' ? 'BETA' : 'ALPHA'}_SKILL`))
      const count = (calls.get(phase) ?? 0) + 1
      calls.set(phase, count)
      const frame = JSON.stringify(input)
      if (phase > 0) {
        assert(!frame.includes('PHASE_0_INTERNAL_EXECUTION'), frame)
        if (phase < 4) assert(input.instructions.includes('visible-answer-0'))
      }
      if (phase >= 2) assert(!frame.includes('PHASE_1_INTERNAL_EXECUTION'), frame)
      if (phase === 3) assert(frame.includes('PHASE_2_INTERNAL_EXECUTION'))
      if (phase === 4) {
        assert(input.instructions.includes('visible-answer-3'))
        assert(!frame.includes('PHASE_2_INTERNAL_EXECUTION'), frame)
      }
      yield {
        type: 'text',
        text:
          phase !== 3 && count === 1
            ? execute(input, `console.log('PHASE_${phase}_INTERNAL_EXECUTION')`)
            : done(input, `visible-answer-${phase}`),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      people: {
        list: async () => people,
        get: async (id) => {
          const person = people.find((entry) => entry.id === id)
          assert(person)
          return person
        },
      },
      handoff: (...args) => handoffs.create(...args),
    }
  )
  const directory = join(f.workspace, '..', 'history')
  const history = new ChatStateStore({
    paths: {
      getChatSessionsPath: () => directory,
      getSessionPath: (id) => join(directory, id),
      getSessionArchivePath: (id) => join(directory, id, 'archive'),
    },
    isTurnInput: (message) => message.conversationKind === 'turn-input',
  })
  const handoffs = new ConversationHandoffService(history, new ConversationHandoffFiles())
  const messages = []
  async function save() {
    await history.saveSession('session', {
      version: ChatSessionStorageVersion,
      session: { id: 'session', activeBranchId: DEFAULT_ACTIVE_BRANCH_ID },
      timeline: {
        key: branchTimelineKey(DEFAULT_ACTIVE_BRANCH_ID),
        messages,
        messagePaging: null,
      },
      workerThreads: [],
      payloads: {},
    })
  }
  let runtime = f.runtime
  let currentContextId
  for (phase = 0; phase < 5; phase++) {
    if (phase >= 3) {
      await runtime.close()
      const nodeExecutable =
        phase === 3
          ? f.options.nodeExecutable
          : join(f.workspace, '..', `relocated-node${process.platform === 'win32' ? '.exe' : ''}`)
      if (phase === 4) await copyFile(f.options.nodeExecutable, nodeExecutable)
      runtime = createConversationRuntime({
        ...f.options,
        nodeExecutable,
        nodeExecutableIdentity: phase === 4 ? 'test-desktop-node' : undefined,
      })
      const reopened = runtime
      t.after(() => reopened.close())
    }
    messages.push({
      id: `u-${phase}`,
      role: 'user',
      conversationKind: 'turn-input',
      timestamp: phase * 2,
      blocks: [{ type: 'text', text: `visible-task-${phase}` }],
    })
    await save()
    const value = request(f.workspace, `visible-task-${phase}`)
    value.message.messageId = `u-${phase}`
    value.personId = people[phase === 1 ? 1 : 0].id
    const run = runtime.resolve('session').submit(value)
    await run.accepted
    await run.completed
    assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-8)))
    const entries = await readdir(f.options.dataDir)
    const state = JSON.parse(
      await readFile(join(f.options.dataDir, entries[0], 'conversation.json'), 'utf8')
    )
    assert.equal(state.contexts.length, phase < 3 ? phase + 1 : phase)
    if (phase === 3) assert.equal(state.currentContextId, currentContextId)
    else assert.notEqual(state.currentContextId, currentContextId)
    currentContextId = state.currentContextId
    messages.push({
      id: `a-${phase}`,
      role: 'assistant',
      timestamp: phase * 2 + 1,
      blocks: [{ type: 'text', text: `visible-answer-${phase}` }],
    })
    await save()
  }
  await runtime.close()
  const cold = createConversationRuntime({
    ...f.options,
    configure: async () => assert.fail('Historical trace reads must not configure a model'),
    open: async () => assert.fail('Historical trace reads must not open an execution session'),
    nodeExecutable: 'unavailable-node-for-read-only-trace',
    shells: new Proxy(
      {},
      { get: () => assert.fail('Historical trace reads must not start shell resources') }
    ),
    people: {
      list: async () => assert.fail('Historical trace reads must not load personnel'),
      get: async () => assert.fail('Historical trace reads use the persisted binding'),
    },
  })
  t.after(() => cold.close())
  const current = await cold.debugTrace('session')
  assert.equal(current.contextId, currentContextId)
  assert.deepEqual(
    current.contexts.map(({ personId, isCurrent }) => ({ personId, isCurrent })),
    [
      { personId: people[0].id, isCurrent: false },
      { personId: people[1].id, isCurrent: false },
      { personId: people[0].id, isCurrent: false },
      { personId: people[0].id, isCurrent: true },
    ]
  )
  for (const [index, context] of current.contexts.entries()) {
    const historical = await cold.debugTrace('session', { contextId: context.id })
    assert.equal(historical.contextId, context.id)
    const recent = await cold.debugTrace('session', {
      contextId: context.id,
      recentBefore: 0,
      methodsOnly: true,
    })
    assert.deepEqual(
      recent.turns.map((turn) => turn.runId),
      historical.turns.slice(-8).map((turn) => turn.runId)
    )
    assert.ok(recent.turns.every((turn) => Number.isFinite(Date.parse(turn.requestedAt))))
    const details = await Promise.all(
      historical.turns.map((turn) =>
        cold.debugTrace('session', {
          contextId: context.id,
          detailSequence: turn.sequence,
        })
      )
    )
    const responses = details
      .flatMap((page) => page.turns.map((turn) => turn.detail.response))
      .join('\n')
    const executionPhase = index === 3 ? 4 : index
    assert(responses.includes(`visible-answer-${executionPhase}`))
    assert(!responses.includes(`visible-answer-${index === 0 ? 1 : 0}`))
    const sequence = historical.turns[0].sequence
    const detail = await cold.debugTrace('session', {
      contextId: context.id,
      detailSequence: sequence,
    })
    assert(
      detail.turns[0].executions.some((execution) =>
        execution.source.includes(`PHASE_${executionPhase}_INTERNAL_EXECUTION`)
      )
    )
  }
  const reset = await cold.debugTrace('session', {
    cursor: { contextId: current.contexts[0].id, sequence: Number.MAX_SAFE_INTEGER },
  })
  assert.equal(reset.contextId, current.contextId)
  assert.deepEqual(
    reset.turns.map((turn) => turn.sequence),
    current.turns.map((turn) => turn.sequence)
  )
  await assert.rejects(cold.debugTrace('session', { contextId: crypto.randomUUID() }), {
    code: 'NOT_FOUND',
  })
})

test('a delayed debug snapshot reads its own private context after another person starts', {
  timeout: 30000,
}, async (t) => {
  const people = ['ALPHA', 'BETA'].map((name, index) => ({
    ...ConversationFixturePerson,
    id: index ? 'b465f852-1058-40db-a254-cff6906c55b5' : ConversationFixturePerson.id,
    name,
  }))
  const configured = Promise.withResolvers()
  const configureReady = Promise.withResolvers()
  const snapshotRead = Promise.withResolvers()
  const snapshotReady = Promise.withResolvers()
  const modelEntered = Promise.withResolvers()
  const responseReady = Promise.withResolvers()
  let second = false
  const f = await fixture(
    t,
    async function* (frame) {
      if (second) {
        modelEntered.resolve()
        await responseReady.promise
      }
      yield { type: 'text', text: done(frame, second ? 'B_CONTEXT_RESULT' : 'A_CONTEXT_RESULT') }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      people: {
        list: async () => people,
        get: async (id) => {
          const person = people.find((person) => person.id === id)
          assert(person)
          return person
        },
      },
    }
  )
  const firstRequest = request(f.workspace)
  firstRequest.personId = people[0].id
  const first = f.runtime.resolve('session').submit(firstRequest)
  await first.accepted
  await first.completed
  const initial = await f.runtime.debugTrace('session')
  assert(initial.contextId)
  const storage = Reflect.get(f.runtime, 'storage')
  const readContext = storage.readContext.bind(storage)
  let captured
  storage.readContext = async (...args) => {
    const selected = await readContext(...args)
    captured = selected
    snapshotRead.resolve()
    await snapshotReady.promise
    return selected
  }
  const controls = []
  f.options.control = async (options) => {
    controls.push(options)
    return new WorkspaceSession({
      shells: f.shells,
      nodeExecutable: process.execPath,
    }).openControl(options)
  }
  const configure = f.options.configure
  f.options.configure = async (...args) => {
    configured.resolve()
    await configureReady.promise
    return configure(...args)
  }
  second = true
  const nextRequest = request(f.workspace)
  nextRequest.personId = people[1].id
  const next = f.runtime.resolve('session').submit(nextRequest)
  let reading
  try {
    await configured.promise
    reading = f.runtime.debugTrace('session', { detailSequence: initial.turns[0].sequence })
    await snapshotRead.promise
    assert.equal(captured.context.id, initial.contextId)
    assert.equal(captured.contexts.find(({ id }) => id === initial.contextId).isCurrent, true)
    configureReady.resolve()
    await Promise.race([
      modelEntered.promise,
      next.completed.then(() =>
        assert.fail('The second execution settled before its model was held')
      ),
    ])
    const current = await readContext('session', 'velaros-desktop:local', undefined, () => {})
    assert.notEqual(current.context.id, initial.contextId)
    assert.equal(current.context.personId, people[1].id)
    snapshotReady.resolve()
    const page = await reading
    assert.equal(page.contextId, initial.contextId)
    assert.match(page.turns[0].detail.response, /A_CONTEXT_RESULT/)
    assert.doesNotMatch(page.turns[0].detail.response, /B_CONTEXT_RESULT/)
    assert.equal(controls.length, 1)
    assert.equal(controls[0].dataDir, storage.contextPath('session', initial.contextId))
    assert.deepEqual(controls[0].binding, captured.context.binding)
  } finally {
    snapshotReady.resolve()
    configureReady.resolve()
    responseReady.resolve()
    storage.readContext = readContext
    await Promise.allSettled([reading, next.accepted, next.completed])
  }
})

test('child recruits an existing Person with independent skill and memory context', {
  timeout: 30000,
}, async (t) => {
  const childId = 'b465f852-1058-40db-a254-cff6906c55b5'
  const rootPerson = {
    ...ConversationFixturePerson,
    configuration: {
      ...ConversationFixturePerson.configuration,
      instructions: 'ROOT_SKILL_CONTEXT',
    },
  }
  const childPerson = {
    ...rootPerson,
    id: childId,
    name: '江禾',
    configuration: {
      ...rootPerson.configuration,
      instructions: 'CHILD_SKILL_CONTEXT',
      capabilities: ['@velaros-ai/skill-office', 'missing-specialty'],
    },
  }
  const reads = []
  const writes = []
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      if (call === 1) {
        assert(input.instructions.includes('ROOT_SKILL_CONTEXT'))
        const routes = workflow(input).execute.capabilities.find(
          ({ module }) => module === 'velaros:agents'
        ).operations.start.routes
        const people = routes.find(({ id }) => id === 'desktop.people/delegation')
        assert.deepEqual(
          people.resources.map(({ input }) => input.profile),
          [childId]
        )
        assert.equal(people.resourcesTotal, 1)
        assert.match(people.resources[0].summary, /skill-office/)
        assert.doesNotMatch(people.resources[0].summary, /missing-specialty|CHILD_SKILL_CONTEXT/)
        assert(!input.instructions.includes('CHILD_SKILL_CONTEXT'))
        yield {
          type: 'text',
          text: execute(
            input,
            `
        import assert from 'node:assert/strict';import {start,wait} from 'velaros:agents';
        const child=await start({title:'独立人员任务',task:'完成独立人员的子任务',profile:${JSON.stringify(childId)}});
        assert.equal((await wait({id:child.id})).status,'completed');
      `
          ),
        }
      } else if (call === 2) {
        assert(input.instructions.includes('CHILD_SKILL_CONTEXT'))
        assert(
          Object.values(workflow(input)).some(({ capabilities }) =>
            capabilities.some(
              ({ module, operations }) =>
                module === 'velaros:code' && Object.hasOwn(operations, 'query')
            )
          )
        )
        assert(!input.materials.some(({ text }) => text.includes('CHILD_PRIVATE_MEMORY')))
        assert.equal(memoryBranch(input, 'execute', 'remember')?.operation, 'save')
        assert(!input.instructions.includes('ROOT_SKILL_CONTEXT'))
        assert(!input.materials.some(({ text }) => text.includes('ROOT_PRIVATE_MEMORY')))
        yield {
          type: 'text',
          text: execute(
            input,
            `
        import assert from 'node:assert/strict';import {memory} from 'velaros:system';
          import {writeFile} from 'node:fs/promises';import {query} from 'velaros:code';
          await writeFile('person-code.ts','export const answer = 42;');
          assert.ok(await query({intent:'outline',path:'person-code.ts'}));
        assert.equal((await memory.recall({query:'子任务的历史决定'})).items[0].text,'CHILD_PRIVATE_MEMORY');
        assert.equal((await memory.save({text:'子任务完成经验',scope:'person'})).status,'completed');
      `
          ),
        }
      } else yield { type: 'text', text: done(input, '人员子任务已完成。') }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      people: {
        list: async () => [rootPerson, childPerson],
        get: async (id) => {
          const person = [rootPerson, childPerson].find((person) => person.id === id)
          assert(person)
          return person
        },
      },
      memoryForRun: () => async (id) => {
        const source = id === childId ? 'child-person' : 'root-person'
        return {
          provider: 'local',
          source,
          recall: async (query) => {
            reads.push({ id, query })
            return {
              provider: 'local',
              source,
              status: 'completed',
              records: [
                {
                  reference: { source, id: 'context' },
                  title: '经验',
                  content: id === childId ? 'CHILD_PRIVATE_MEMORY' : 'ROOT_PRIVATE_MEMORY',
                  description: '',
                  tags: [],
                  type: 'work',
                  updatedAt: null,
                },
              ],
            }
          },
          list: async () => assert.fail('unexpected memory list'),
          remember: async (input) => {
            writes.push({ id, input })
            return { provider: 'local', source, status: 'completed', references: [] }
          },
          remove: async () => assert.fail('unexpected memory removal'),
        }
      },
    }
  )
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  await run.completed
  assert(
    f.events.some((event) => event.payload?.kind === 'done'),
    JSON.stringify(f.events)
  )
  assert(reads.some((item) => item.id === childId && item.query === '子任务的历史决定'))
  const children = f.events.filter((event) => event.kind === 'conversation-agent')
  assert(children.length > 0)
  assert(children.every((event) => event.payload.profile === childId))
  assert(children.every((event) => event.payload.personName === childPerson.name))
  assert(children.every((event) => event.payload.title === '独立人员任务'))
  assert.equal(writes.length, 1)
  assert.equal(writes[0].id, childId)
  assert.notEqual(writes[0].input.origin.sessionId, 'session')
})

function workflow(frame) {
  const material = frame.materials.find(({ origin }) => origin === 'runtime-view')
  return JSON.parse(material.text).partitions.runtime.inventory.workflow
}

function memoryBranch(frame, stage, id) {
  for (const [capabilityStage, { capabilities }] of Object.entries(workflow(frame))) {
    const memory = capabilities.find(
      ({ module, member }) => module === 'velaros:system' && member === 'memory'
    )
    if (!memory) continue
    for (const [operation, { routes }] of Object.entries(memory.operations)) {
      const route = routes?.find(
        (entry) => entry.id === `platform/${id}` && (entry.stage ?? capabilityStage) === stage
      )
      if (route) return { module: memory.module, member: memory.member, operation }
    }
  }
}

test('regular conversations save from the work tree, recall across sessions and keep member scopes', {
  timeout: 30000,
}, async (t) => {
  const otherMember = { ...ConversationFixturePerson, id: '65687e49-d8f8-4faf-8a57-2393488d4887' }
  const members = [ConversationFixturePerson, otherMember]
  const people = {
    list: async () => members,
    get: async (id) => {
      const member = members.find((person) => person.id === id)
      assert(member, id)
      return member
    },
  }
  const settings = {
    provider: 'local',
    userProvider: 'local',
    mem0: { apiKey: '' },
  }
  const userFact = '普通对话约定是先写结论再列风险'
  const memberFact = '成员约定是按项目汇报'
  let phase
  let firstFrame
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      if (call !== firstFrame) {
        yield { type: 'text', text: done(input, '记忆操作完成。') }
      } else {
        const writeMemory = memoryBranch(input, 'execute', 'remember')
        assert.equal(memoryBranch(input, 'orient', 'recall')?.operation, 'recall')
        assert.deepEqual(writeMemory, {
          module: 'velaros:system',
          member: 'memory',
          operation: 'save',
        })
        assert.equal(memoryBranch(input, 'verify', 'status'), undefined)
        assert(!JSON.stringify(input.materials).includes('longTermMemory'))
        if (phase.save || phase.recall) {
          yield {
            type: 'text',
            text: execute(
              input,
              phase.save
                ? `import assert from 'node:assert/strict';
                     import {memory} from 'velaros:system';
                     const receipt=await memory.save({text:${JSON.stringify(phase.save)},scope:${JSON.stringify(phase.personId ? 'person' : 'user')}});
                     assert.equal(receipt.status,'completed');assert.match(receipt.id,/^(user|person):/);console.log('MEMORY-ROUNDTRIP-OK');`
                : `import assert from 'node:assert/strict';
                     import {memory} from 'velaros:system';
                     const found=await memory.recall({query:'约定'});
                     assert.deepEqual(found.items.map(record=>record.text),${JSON.stringify(phase.recall)});console.log('MEMORY-ROUNDTRIP-OK');`
            ),
          }
        } else yield { type: 'text', text: done(input, '已核对本轮的记忆范围。') }
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      people,
      memoryForRun: () => memory.forRun(),
    }
  )
  const memory = new MemoryService({
    root: join(f.options.dataDir, 'memory-fixture'),
    settings: () => settings,
    people,
    http: { requestJson: async () => assert.fail('Local memory must not use HTTP') },
  })
  const member = ConversationFixturePerson.id
  const scenarios = [
    {
      sessionId: 'plain-one',
      personId: null,
      text: '记住周报格式',
      save: userFact,
    },
    {
      sessionId: 'plain-two',
      personId: null,
      text: '请按之前约定的顺序写一份周报',
      recall: [userFact],
    },
    {
      sessionId: 'plain-two',
      personId: member,
      text: '记住周报格式',
      save: memberFact,
    },
    {
      sessionId: 'member-reopen',
      personId: member,
      text: '这次也照那个惯例',
      recall: [memberFact],
    },
    {
      sessionId: 'plain-two',
      personId: otherMember.id,
      text: '请按之前约定的顺序写一份周报',
      recall: [],
    },
    {
      sessionId: 'plain-two',
      personId: null,
      text: '请按之前约定的顺序写一份周报',
      recall: [userFact],
    },
  ]
  for (phase of scenarios) {
    firstFrame = f.frames.length + 1
    const eventStart = f.events.length
    const run = f.runtime.resolve(phase.sessionId).submit({
      ...request(f.workspace, phase.text),
      sessionId: phase.sessionId,
      personId: phase.personId,
    })
    await run.accepted
    await run.completed
    const events = f.events.slice(eventStart)
    assert(
      events.some((event) => event.payload?.kind === 'done'),
      JSON.stringify(events)
    )
    if (phase.save || phase.recall) assert(JSON.stringify(events).includes('MEMORY-ROUNDTRIP-OK'))
  }
  assert.deepEqual(
    (await memory.listEntries({ personId: null })).records.map((entry) => entry.content),
    [userFact]
  )
  assert.deepEqual(
    (await memory.listEntries({ personId: member })).records.map((entry) => entry.content),
    [memberFact]
  )
})

test('failed personal binding never redirects an unscoped save into the project', async (t) => {
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(
                input,
                `import assert from 'node:assert/strict';
              import {memory} from 'velaros:system';
              await assert.rejects(memory.save({text:'private-preference'}),{code:'VALIDATION'});
              const found=await memory.recall({scope:'project',query:'private-preference'});
              assert.equal(found.status,'completed');
              assert.equal(found.items.length,0);
              console.log('PERSONAL-SAVE-BLOCKED');`
              )
            : done(input, '已核对记忆归属。'),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    { memoryForRun: () => async () => undefined }
  )
  const run = f.runtime
    .resolve('session')
    .submit({ ...request(f.workspace, '检查项目记忆'), personId: null })
  await run.accepted
  await run.completed
  assert(JSON.stringify(f.events).includes('PERSONAL-SAVE-BLOCKED'))
  assert(f.events.some((event) => event.payload?.kind === 'done'))
})

test('anonymous child execution cannot read its parent Person memory', {
  timeout: 30000,
}, async (t) => {
  const reads = []
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      if (call === 1)
        yield {
          type: 'text',
          text: execute(
            input,
            `
      import assert from 'node:assert/strict';
      import {start,wait} from 'velaros:agents';
      const child=await start({task:'验证匿名子任务的记忆归属',profile:'worker'});
      const result=await wait({id:child.id});
      assert.equal(result.status,'completed');
    `
          ),
        }
      else if (call === 2) {
        assert(!input.materials.some(({ text }) => text.includes('ROOT_PERSON_PRIVATE_MEMORY')))
        assert.equal(memoryBranch(input, 'execute', 'remember')?.operation, 'save')
        yield {
          type: 'text',
          text: execute(
            input,
            `
        import assert from 'node:assert/strict';
        import {writeFile} from 'node:fs/promises';
        import {memory} from 'velaros:system';
        const recalled=await memory.recall({query:'私有经验'});
        assert(recalled.items.every(item=>item.scope==='project'));
        await writeFile('anonymous-memory.txt','isolated');
      `
          ),
        }
      } else yield { type: 'text', text: done(input, '记忆归属已验证。') }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      memoryForRun: () => async () => ({
        provider: 'local',
        source: 'root-person',
        recall: async (query) => {
          reads.push(query)
          return {
            provider: 'local',
            source: 'root-person',
            status: 'completed',
            records: [
              {
                reference: { source: 'root-person', id: 'private' },
                title: '私有经验',
                content: 'ROOT_PERSON_PRIVATE_MEMORY',
                description: '',
                tags: [],
                type: 'work',
                updatedAt: null,
              },
            ],
          }
        },
        list: async () => assert.fail('unexpected memory list'),
        remember: async () => assert.fail('unexpected memory write'),
        remove: async () => assert.fail('unexpected memory removal'),
      }),
    }
  )
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  await run.completed
  assert.equal(await readFile(join(f.workspace, 'anonymous-memory.txt'), 'utf8'), 'isolated')
  assert.deepEqual(reads, [])
  assert(
    f.events.some((event) => event.payload?.kind === 'done'),
    JSON.stringify(f.events)
  )
})

test('workers get background research and explicit external browser tools without internal browser access', {
  timeout: 30000,
}, async (t) => {
  const allocated = []
  const queried = []
  const closed = []
  const counts = new Map()
  const person = {
    ...ConversationFixturePerson,
    configuration: {
      ...ConversationFixturePerson.configuration,
      instructions: 'BROWSER_ROOT_CONTEXT',
    },
  }
  const f = await fixture(
    t,
    async function* (input) {
      const main = input.instructions.includes('BROWSER_ROOT_CONTEXT')
      const count = (counts.get(main) ?? 0) + 1
      counts.set(main, count)
      yield {
        type: 'text',
        text:
          main && count === 1
            ? execute(
                input,
                `import assert from 'node:assert/strict';import {start,wait} from 'velaros:agents';
        const child=await start({task:'检查独立浏览器资源',profile:'worker'});
        assert.equal((await wait({id:child.id})).status,'completed');`
              )
            : !main && count === 1
              ? execute(
                  input,
                  `import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
          import {state} from 'velaros:external-browser';
          import {search,read} from 'velaros:github';
          const {capabilities}=JSON.parse(await readFile(process.env.VELAROS_HOST_DIR+'/index.json','utf8'));
          const modules=capabilities.map(item=>item.module);
          assert(modules.includes('velaros:web'));
          const {items}=await search({query:'screen recorder language:TypeScript'});
          assert.equal(items[0].repo,'org/demo');
          const file=await read({repo:items[0].repo,path:'src/main.ts',ref:'v1'});
          assert.equal(file.text,'example source');
          for(const name of ['browser','devtools','cdp']){
            assert(!modules.includes('velaros:'+name));
            assert(modules.includes('velaros:external-'+name));
          }
          assert.deepEqual(await state(),{active:false});console.log('CHILD-BROWSER-ROUTED');`
                )
              : done(input, '浏览器资源归属已确认。'),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      people: { list: async () => [person], get: async () => person },
      web: {
        searchEngine: () => 'bing',
        fetchSearchApi: async (url, init) => {
          const request = new URL(url)
          assert.equal(request.origin, 'https://api.github.com')
          assert.equal(init.method, 'GET')
          assert.equal(init.credentials, 'omit')
          if (request.pathname === '/search/repositories') {
            assert.equal(request.searchParams.get('q'), 'screen recorder language:TypeScript')
            return Response.json({
              total_count: 1,
              incomplete_results: false,
              items: [
                {
                  full_name: 'org/demo',
                  html_url: 'https://github.com/org/demo',
                  description: null,
                  default_branch: 'main',
                  stargazers_count: 5,
                  pushed_at: null,
                  license: null,
                },
              ],
            })
          }
          assert.equal(request.pathname, '/repos/org/demo/contents/src/main.ts')
          assert.equal(request.searchParams.get('ref'), 'v1')
          return Response.json({
            html_url: 'https://github.com/org/demo/blob/v1/src/main.ts',
            sha: 'abc',
            encoding: 'base64',
            content: Buffer.from('example source').toString('base64'),
          })
        },
        openPage: async () => assert.fail('catalog discovery must not open a research page'),
      },
      fixtureBrowser: true,
      externalBrowser: (id) => {
        allocated.push(id)
        return {
          port: () => ({
            isActive: () => {
              queried.push(id)
              return false
            },
            getContext: () => null,
          }),
          environment: () => ({ externalBrowser: '独立外部浏览器' }),
          close: async () => {
            closed.push(id)
          },
        }
      },
    }
  )
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-8)))
  assert.equal(allocated.length, 2)
  for (const frame of f.frames.slice(0, 2)) {
    const github = Object.values(workflow(frame))
      .flatMap((stage) => stage.capabilities)
      .find(({ module }) => module === 'velaros:github')
    const examples = github.operations.search.routes.find(
      ({ id }) => id === 'desktop.github/examples'
    )
    const research = github.operations.read.routes.find(
      ({ id }) => id === 'desktop.github/research'
    )
    assert.match(examples.when, /GitHub/u)
    assert.match(examples.guidance, /search\(/u)
    assert.match(research.when, /GitHub/u)
    assert.match(research.guidance, /thread/u)
    assert.match(frame.dynamic.text, /desktop\.github\/examples/u)
  }
  const childId = allocated.find((id) => id !== 'session')
  assert(childId)
  assert.deepEqual(queried, [childId])
  assert.deepEqual(new Set(closed), new Set(allocated))
  const trace = await f.runtime.debugTrace('session', { branch: childId })
  const browserCalls = trace.turns
    .flatMap((turn) => turn.executions.flatMap((execution) => execution.calls))
    .filter((call) => call.module === 'velaros:external-browser')
  assert.equal(browserCalls.length, 1)
  assert.equal(browserCalls[0].status, 'succeeded', JSON.stringify(browserCalls))
  assert.deepEqual(JSON.parse(browserCalls[0].output), { active: false })
  const delegation = (frame) =>
    workflow(frame).execute.capabilities.find(({ module }) => module === 'velaros:agents')
      ?.operations.start?.routes
  const main = f.frames.find((frame) => frame.instructions.includes('BROWSER_ROOT_CONTEXT'))
  const worker = f.frames.find((frame) => !frame.instructions.includes('BROWSER_ROOT_CONTEXT'))
  assert(delegation(main).some(({ id }) => id === 'platform/delegate-subtask'))
  assert.equal(delegation(worker), undefined)
})

test('Desktop sends through the real ScriptAct loop, edits a file, runs a command, streams and restores context', {
  timeout: 30000,
}, async (t) => {
  const progress = '我会先修改项目文件，再运行命令验证写入结果。'
  const historyPages = []
  const memoryReads = []
  let memoryProvider = 'local'
  let closedControls = 0
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      if (call === 1) {
        yield { type: 'text', text: progress + '\n' }
        yield {
          type: 'text',
          text: execute(
            input,
            `import assert from 'node:assert/strict';
              import {commit, undo} from 'velaros:project'; import {spawnSync} from 'node:child_process';import {output} from 'velaros';
              import {memory} from 'velaros:system';
              await commit({changes:[{path:'hello.txt',oldText:'before',newText:'after'}]});
              output((spawnSync(process.execPath,['-e',"require('node:fs').writeFileSync('shell-proof.txt','verified')"])).status);
              assert.equal((await memory.recall({query:'首次执行的人员记忆'})).status,'completed');
              console.log('LOCAL-MEMORY-BOUND');`
          ),
        }
      } else if (call === 3) {
        yield {
          type: 'text',
          text: execute(
            input,
            `import assert from 'node:assert/strict';
              import {memory} from 'velaros:system';
              assert.equal((await memory.recall({query:'只查本地项目'})).status,'completed');
              assert.equal((await memory.recall({query:'只查项目',scope:'project'})).status,'completed');
              assert.equal((await memory.recall({query:'重新打开后的人员记忆',scope:'person'})).status,'completed');
              console.log('CLOUD-MEMORY-BOUND');`
          ),
        }
      } else if (call === 5) {
        yield {
          type: 'text',
          text: execute(
            input,
            `import assert from 'node:assert/strict';
              import {readFile,writeFile} from 'node:fs/promises';import {join} from 'node:path';
              const catalog=JSON.parse(await readFile(join(process.env.VELAROS_HOST_DIR,'index.json'),'utf8'));
              assert(!catalog.capabilities.some(item=>item.module==='velaros:system-memory'));
              await writeFile('memory-disabled.txt','disabled');
              console.log('PERSON-MEMORY-DISABLED');`
          ),
        }
      } else yield { type: 'text', text: done(input, `回答 ${call}`) }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      memoryForRun: () => {
        const provider = memoryProvider
        if (provider === 'disabled') return undefined
        return async (personId) => {
          assert.equal(personId, ConversationFixturePerson.id)
          await f.options.people.get(personId)
          const source = `${provider}:fixture-person-memory`
          // 只替换提供方 I/O；本机人物归属和执行取消仍走真实夹具合同。
          return Object.freeze({
            provider,
            source,
            recall: async (query, signal) => {
              signal?.throwIfAborted()
              memoryReads.push({ provider, personId, query })
              return { provider, source, status: 'completed', records: [] }
            },
            list: async () => assert.fail('This execution does not browse stored memories'),
            remember: async () => assert.fail('This execution does not write memories'),
            remove: async () => assert.fail('This execution does not remove memories'),
            ...(provider === 'mem0'
              ? {
                  status: async () => assert.fail('This execution has not submitted a cloud event'),
                }
              : {}),
          })
        }
      },
      control: async (options) => {
        const handle = await new WorkspaceSession({
          shells: f.shells,
          nodeExecutable: f.options.nodeExecutable,
        }).openControl(options)
        return {
          session: handle.session,
          trace: async (query) => {
            const page = await handle.trace(query)
            historyPages.push(page)
            return page
          },
          traceBranches: () => handle.traceBranches(),
          close: async () => {
            await handle.close()
            closedControls++
          },
        }
      },
    }
  )
  await writeFile(join(f.workspace, 'hello.txt'), 'before\n')
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace))
  await run.accepted
  assert.equal((await port.status()).running, true)
  await run.completed
  assert.match(f.frames[0].instructions, /index.json/u)
  assert.doesNotMatch(f.frames[0].instructions, /velaros:files/u)
  assert.equal(
    await readFile(join(f.workspace, 'hello.txt'), 'utf8'),
    'after\n',
    JSON.stringify(f.frames.at(-1))
  )
  assert.equal(await readFile(join(f.workspace, 'shell-proof.txt'), 'utf8'), 'verified')
  assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-5)))
  const texts = f.events.filter((event) => event.kind === 'conversation-text')
  assert(
    texts.some(({ payload }) => payload.phase === 'preview' && payload.text.includes(progress))
  )
  assert.deepEqual(
    texts
      .filter(({ payload }) => payload.phase === 'accepted')
      .map(({ payload }) => payload.text.trim()),
    [progress, '回答 2']
  )
  const scripts = f.events.filter((event) => event.kind === 'conversation-script')
  const calls = scripts.flatMap((event) => event.payload.calls)
  assert(
    calls.some(
      (call) =>
        call.moduleId === 'velaros:project' &&
        call.operation === 'commit' &&
        call.status === 'succeeded'
    )
  )
  assert(scripts.some((event) => event.payload.status === 'succeeded' && event.payload.source))
  assert.equal(
    new Set(scripts.map((event) => JSON.stringify(event.payload))).size,
    scripts.length,
    'unchanged script cards are delivered once'
  )
  const framesBeforeTrace = f.frames.length
  await f.runtime.debugTrace('session')
  assert(historyPages.length > 0)
  assert(
    historyPages.some((page) =>
      page.turns.some((turn) =>
        turn.invocations.some(
          (call) =>
            call.summary.moduleId === 'velaros:project' &&
            call.summary.operation === 'commit' &&
            call.summary.status === 'succeeded'
        )
      )
    ),
    'execution history is readable after the execution owner closed, without a model'
  )
  assert.equal(f.frames.length, framesBeforeTrace)
  assert.equal(closedControls, 1, 'the product closes its temporary control lease')
  assert.equal((await port.status()).running, false)
  assert.deepEqual(
    memoryReads.map((read) => read.provider),
    ['local']
  )
  await f.runtime.close()
  memoryProvider = 'mem0'
  const reopened = createConversationRuntime(f.options)
  t.after(() => reopened.close())
  const continuation = reopened
    .resolve('session')
    .submit(request(f.workspace, '还记得之前的任务吗'))
  await continuation.accepted
  await continuation.completed
  assert.equal(f.configurations(), 2, 'each send refreshes the host model configuration')
  assert.deepEqual(
    memoryReads.map((read) => read.provider),
    ['local', 'mem0']
  )
  assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-5)))
  assert(
    JSON.stringify(f.frames.at(-1)).includes('检查工作区'),
    'original user input survives runtime close/reopen'
  )
  await reopened.close()
  memoryProvider = 'disabled'
  const disabled = createConversationRuntime(f.options)
  t.after(() => disabled.close())
  const withoutMemory = disabled
    .resolve('session')
    .submit(request(f.workspace, '关闭人员记忆后继续'))
  await withoutMemory.accepted
  await withoutMemory.completed
  assert.equal(f.configurations(), 3)
  assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-5)))
  assert.equal(await readFile(join(f.workspace, 'memory-disabled.txt'), 'utf8'), 'disabled')
  assert.deepEqual(
    memoryReads.map((read) => read.provider),
    ['local', 'mem0']
  )
  assert.deepEqual(
    memoryReads.map((read) => read.query),
    ['首次执行的人员记忆', '重新打开后的人员记忆']
  )
  assert.equal(f.frames.length, 6)
})

test('reasoning becomes one thinking segment per turn ahead of its text; a rejected turn withdraws it', async (t) => {
  let trailing
  const f = await fixture(t, async function* (input, _signal, call) {
    yield { type: 'reasoning', text: call === 1 ? '先想一下' : '看过目录' }
    yield { type: 'reasoning', text: call === 1 ? '，再回答' : '，可以回答' }
    if (call === 2) {
      // 后面暂时没有别的事件：节流欠下的那一段按时发出，不等正文
      await pause(400)
      trailing = f.events.filter((event) => event.kind === 'conversation-thinking').at(-1)
    }
    yield {
      type: 'text',
      text: call === 1 ? `保留正文。\n${marker(input)} execute({broken})\n` : done(input, '回答'),
    }
    yield { type: 'finish', reason: 'stop' }
  })
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-4)))
  const thinking = f.events.filter((event) => event.kind === 'conversation-thinking')
  const [rejectedTurn, acceptedTurn] = [...new Set(thinking.map((event) => event.payload.turnId))]
  const ofTurn = (turnId) => thinking.filter((event) => event.payload.turnId === turnId)
  assert.deepEqual(
    ofTurn(rejectedTurn).map((event) => [event.payload.phase, event.payload.text]),
    [
      ['update', '先想一下'],
      ['update', '先想一下，再回答'],
      ['rejected', ''],
    ]
  )
  assert.deepEqual(trailing?.payload, {
    id: `conversation:thinking:${trailing?.payload.runId}:${acceptedTurn}`,
    runId: trailing?.payload.runId,
    turnId: acceptedTurn,
    phase: 'update',
    text: '看过目录，可以回答',
  })
  assert.equal(ofTurn(acceptedTurn).at(-1).payload.text, '看过目录，可以回答')
  const firstText = f.events.findIndex(
    (event) => event.kind === 'conversation-text' && event.payload.turnId === acceptedTurn
  )
  assert(f.events.indexOf(ofTurn(acceptedTurn)[0]) < firstText, 'thinking comes before the text')
  assert(!JSON.stringify(f.frames.at(-1)).includes('先想一下'), 'thinking never enters the context')
})

test('cancel interrupts model generation, waits for cleanup, and releases the session', async (t) => {
  // 模型一个字也不吐，只等取消
  const f = await fixture(t, async function* (_input, signal) {
    await new Promise((resolve) => {
      if (signal.aborted) resolve()
      else signal.addEventListener('abort', resolve, { once: true })
    })
    signal.throwIfAborted()
  })
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace))
  await run.accepted
  assert.throws(() => port.submit(request(f.workspace)), /正在运行/)
  assert.equal((await port.cancel()).aborted, true)
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'aborted')
  assert.equal((await port.status()).running, false)
})

test('confirmation identity is checked and user approval resumes the same execution', {
  timeout: 30000,
}, async (t) => {
  const f = await fixture(t, async function* (input, _signal, call) {
    yield {
      type: 'text',
      text:
        call === 1
          ? execute(
              input,
              "import {confirm} from 'velaros:interaction';await confirm({message:'继续操作？'});"
            )
          : done(input),
    }
    yield { type: 'finish', reason: 'stop' }
  })
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace))
  await run.accepted
  await until(
    async () => (await port.pending('confirmation')).available || !(await port.status()).running
  )
  const pending = await port.pending('confirmation')
  assert.equal(pending.available, true, JSON.stringify(f.events.slice(-5)))
  assert.equal(pending.interaction.cardKind, 'confirm')
  await assert.rejects(port.answer('stale', { approved: true }), /过期/)
  await port.answer(pending.interaction.confirmationId, { approved: true })
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done')
})

test('a choice question becomes a choice card and the answer reaches the script as chosen ids', {
  timeout: 30000,
}, async (t) => {
  const f = await fixture(t, async function* (input, _signal, call) {
    if (call === 2) assert.match(JSON.stringify(input.history), /\\"choices\\":\[\\"staging\\"\]/)
    yield {
      type: 'text',
      text:
        call === 1
          ? execute(
              input,
              "import {ask} from 'velaros:interaction';import {output} from 'velaros';output(await ask({message:'哪个环境？',options:[{id:'staging',label:'预发'},{id:'production',label:'生产'}]}));"
            )
          : done(input),
    }
    yield { type: 'finish', reason: 'stop' }
  })
  const port = f.runtime.resolve('session')
  const run = port.submit({ ...request(f.workspace), locale: 'en-US' })
  await run.accepted
  await until(
    async () => (await port.pending('confirmation')).available || !(await port.status()).running
  )
  const pending = await port.pending('confirmation')
  assert.equal(pending.interaction.cardKind, 'choice')
  assert.deepEqual(
    pending.interaction.options.map((option) => option.id),
    ['staging', 'production']
  )
  assert.equal((await port.pending('input')).available, false)
  const awaiting = f.events.find((event) => event.payload?.kind === 'awaiting-confirmation')
  assert.equal(awaiting.payload.confirmationId, pending.interaction.confirmationId)
  await port.answer(pending.interaction.confirmationId, {
    choices: ['staging'],
  })
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done')
})

test('shutdown during asynchronous setup cancels admission and closes newly-created resources', async (t) => {
  let release
  const barrier = new Promise((resolve) => {
    release = resolve
  })
  let opened = false
  let closed = false
  const f = await fixture(t, async function* () {}, {
    open: async () => {
      opened = true
      await barrier
      return {
        session: { cancel() {} },
        close: async () => {
          closed = true
        },
        traceBranches: async () => [],
      }
    },
  })
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await until(() => opened)
  const closing = f.runtime.close()
  release()
  await assert.rejects(run.accepted)
  await closing
  assert.equal(closed, true)
})

test('guidance skips a waiting question and resumes with the new direction', {
  timeout: 30000,
}, async (t) => {
  const f = await fixture(t, async function* (input, _signal, call) {
    if (call > 1) assert.match(JSON.stringify(input), /改查网络/)
    yield {
      type: 'text',
      text:
        call === 1
          ? execute(
              input,
              "import {ask} from 'velaros:interaction';import {output} from 'velaros';output(await ask({message:'哪个环境？',options:[{id:'prod',label:'生产'},{id:'staging',label:'预发'}]}));"
            )
          : done(input),
    }
    yield { type: 'finish', reason: 'stop' }
  })
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace))
  await run.accepted
  await until(async () => (await port.pending('confirmation')).available)
  const pending = await port.pending('confirmation')
  await port.guidance({
    ...message('跳过选择，改查网络'),
    messageId: 'skip-guidance',
  })
  await run.completed
  const card = f.events
    .filter(
      (event) =>
        event.kind === 'conversation-interaction' &&
        event.payload.id === pending.interaction.confirmationId
    )
    .at(-1)
  assert.equal(card.payload.status, 'declined')
  assert.deepEqual(card.payload.answer, { declined: true })
  assert.equal(f.events.at(-1).payload.kind, 'done')
})

test('async script completion updates its old card while the next model turn is still running', {
  timeout: 30000,
}, async (t) => {
  const f = await fixture(t, async function* (input, _signal, call) {
    if (call === 1) {
      yield {
        type: 'text',
        text: `${marker(input)} execute({"async":true})\nawait new Promise(resolve => setTimeout(resolve, 1500));\n${marker(input)}\n`,
      }
    } else {
      await until(() =>
        f.events.some(
          (event) => event.kind === 'conversation-script' && event.payload.status === 'succeeded'
        )
      )
      yield { type: 'text', text: done(input) }
    }
    yield { type: 'finish', reason: 'stop' }
  })
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done')
  assert.ok(f.frames.length >= 2)
})

test('output truncation retries without reconnecting and ends in a resumable pause', async (t) => {
  const f = await fixture(t, async function* () {
    yield { type: 'text', text: 'partial' }
    yield { type: 'finish', reason: 'length' }
  })
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  await run.completed
  const states = f.events.filter((event) => event.type === 'state').map((event) => event.payload)
  assert.equal(
    states.filter((state) => state.teamPhase === 'retrying-output').length,
    2,
    JSON.stringify(states)
  )
  assert(!states.some((state) => state.kind === 'reconnecting' || state.kind === 'error'))
  assert.equal(states.at(-1).kind, 'aborted')
  assert.match(states.at(-1).message, /连续 3 次被截断/)
})

test('rejected provider responses show recovery attempts instead of new request rounds', async (t) => {
  t.mock.method(modelProviderRetry, 'wait', async () => {})
  const f = await fixture(t, async function* (frame, _signal, call) {
    if (call <= 5) {
      yield {
        type: 'error',
        code: 'provider',
        message: 'temporary disconnect',
        retryAfterMs: 0,
      }
      return
    }
    yield { type: 'text', text: done(frame, 'Recovered.') }
    yield { type: 'finish', reason: 'stop' }
  })
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  await run.completed
  // 事件投影和模型收流并行；等产品运行收尾后核对已交付状态，而非在驱动内部抢读。
  const states = f.events.filter((event) => event.type === 'state').map((event) => event.payload)
  const reconnects = states.filter((state) => state.kind === 'reconnecting')
  assert.deepEqual(
    reconnects.map(({ retry, ...rest }) => rest),
    [1, 2, 3, 4, 5].map((attempt) => ({ kind: 'reconnecting', attempt, maxAttempts: 5 }))
  )
  assert.ok(!JSON.stringify(f.events).includes('temporary disconnect'))
  assert.equal(states.filter((state) => state.kind === 'turn-start').length, 1)
  const recoveryStart = states.indexOf(reconnects[0])
  const firstRecoveredText = states.findIndex(
    (state, index) =>
      index > recoveryStart && state.kind === 'phase' && state.teamPhase === 'synthesizing'
  )
  const accepted = states.findIndex(
    (state, index) => index > recoveryStart && state.kind === 'turn-end'
  )
  assert(firstRecoveredText > states.indexOf(reconnects.at(-1)))
  assert(accepted > firstRecoveredText)
  assert(
    states
      .slice(recoveryStart, firstRecoveredText)
      .every((state) => state.kind !== 'phase' && state.kind !== 'turn-start')
  )
  assert.equal(f.frames.length, 6)
  assert.equal(states.at(-1).kind, 'done', states.at(-1).message)
})

test('an interrupted model request reports one final error after the fifth reconnect', async (t) => {
  t.mock.method(modelProviderRetry, 'wait', async () => {})
  const f = await fixture(t, async function* (_frame, _signal, call) {
    yield {
      type: 'error',
      code: 'provider',
      message: `connection interrupted on request ${call}`,
      retryAfterMs: 0,
    }
  })
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  await run.completed

  const states = f.events.filter((event) => event.type === 'state').map((event) => event.payload)
  const reports = states.filter((state) => state.kind === 'reconnecting' || state.kind === 'error')
  assert.deepEqual(
    reports.map(({ retry, ...rest }) => rest),
    [
      ...[1, 2, 3, 4, 5].map((attempt) => ({ kind: 'reconnecting', attempt, maxAttempts: 5 })),
      { kind: 'error', message: 'connection interrupted on request 6' },
    ]
  )
  assert.equal(f.frames.length, 6)
})

test('a changed display root preserves the first execution directory and admits the next submission', async (t) => {
  const f = await fixture(t, async function* (input, _signal, call) {
    yield {
      type: 'text',
      text:
        call === 2
          ? execute(
              input,
              "import {writeFile} from 'node:fs/promises';await writeFile('fixed-cwd.txt',process.cwd());"
            )
          : done(input),
    }
    yield { type: 'finish', reason: 'stop' }
  })
  const first = f.runtime.resolve('session').submit(request(f.workspace))
  await first.accepted
  await first.completed
  const other = join(f.workspace, 'another')
  await mkdir(other)
  f.options.shellRoot = () => other
  f.options.projectRoots = () => [other]
  const second = f.runtime.resolve('session').submit(request(other))
  await second.accepted
  await second.completed
  assert.equal(await readFile(join(f.workspace, 'fixed-cwd.txt'), 'utf8'), f.workspace)
  await assert.rejects(readFile(join(other, 'fixed-cwd.txt')), { code: 'ENOENT' })
  const environment = JSON.parse(f.frames.at(-1).materials[0].text).partitions.runtime.environment
  assert.equal(environment.cwd, f.workspace)
  assert.deepEqual(JSON.parse(environment.projects), [other])
})

test('live guidance queues until the current model finishes and applies FIFO once while preserving the current tools', {
  timeout: 30000,
}, async (t) => {
  let release
  let firstSignal
  let finished = false
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const f = await fixture(t, async function* (input, signal, call) {
    if (call === 1) {
      firstSignal = signal
      await gate
      signal.throwIfAborted()
      yield {
        type: 'text',
        text: execute(
          input,
          "import {writeFileSync} from 'node:fs';writeFileSync('current-guidance-tool.txt', 'executed')"
        ),
      }
      finished = true
    } else {
      yield { type: 'text', text: done(input) }
    }
    yield { type: 'finish', reason: 'stop' }
  })
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace))
  try {
    await run.accepted
    await until(() => firstSignal !== undefined)
    await Promise.all([
      port.guidance({
        ...message('请先核对蓝鲸颜色'),
        messageId: 'guidance-1',
      }),
      port.guidance({
        ...message('然后核对海豚颜色'),
        messageId: 'guidance-2',
      }),
    ])
    assert.equal(firstSignal.aborted, false)
    assert.equal(finished, false)
    assert.equal(f.frames.length, 1)
    assert.equal(f.events.filter((event) => event.payload?.kind === 'input-applied').length, 0)
    release()
    await run.completed
    assert.equal(finished, true)
    assert.equal(f.events.at(-1).payload.kind, 'done')
    const nextFrame = JSON.stringify(f.frames.at(-1))
    assert(nextFrame.includes('蓝鲸颜色'))
    assert(nextFrame.includes('海豚颜色'))
    const applied = f.events.filter((event) => event.payload?.kind === 'input-applied')
    assert.deepEqual(
      applied.map((event) => event.payload.inputId),
      ['guidance-1', 'guidance-2']
    )
    // 引导不丢弃当前完整响应；真实工具完成后下一轮按顺序接收引导。
    const cards = f.events.filter((event) => event.kind === 'conversation-script')
    assert.equal(cards.filter((event) => event.payload.status === 'succeeded').length, 1)
    assert.equal(await readFile(join(f.workspace, 'current-guidance-tool.txt'), 'utf8'), 'executed')
  } finally {
    release()
    await port.cancel()
    await run.completed
  }
})

test('stop still cancels the current model with queued guidance and retains unapplied input', {
  timeout: 15000,
}, async (t) => {
  let firstSignal

  // 模型保持请求在途，直到用户明确停止。
  const f = await fixture(t, async function* (_input, signal) {
    firstSignal = signal
    await new Promise((resolve) => {
      if (signal.aborted) resolve()
      else signal.addEventListener('abort', resolve, { once: true })
    })
    signal.throwIfAborted()
  })
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace))
  try {
    await run.accepted
    await until(() => firstSignal !== undefined)
    await port.guidance({
      ...message('停止后保留方向'),
      messageId: 'queued-before-stop',
    })
    assert.equal(firstSignal.aborted, false)
    const receipt = await port.cancel()
    assert.equal(receipt.aborted, true)
    assert(receipt.retainedInputIds.includes('queued-before-stop'))
    await run.completed
    assert.equal(firstSignal.aborted, true)
    assert.equal(f.frames.length, 1)
    assert.equal(f.events.at(-1).payload.kind, 'aborted')
    assert.equal(
      f.events.some((event) => event.payload?.kind === 'input-applied'),
      false
    )
  } finally {
    await port.cancel()
    await run.completed
  }
})

test('a failed state before the first model turn never confirms input admission', async (t) => {
  let closed = false
  const f = await fixture(t, async function* () {}, {
    open: async () => ({
      session: {
        trace: async () => ({ executions: [], invocations: [], records: [] }),
        context: { inspect: async () => ({ cursor: 1, protected: [{}] }) },
        async *submit() {
          yield {
            type: 'error',
            runId: 'failed',
            message: 'context unavailable',
          }
          yield { type: 'state', runId: 'failed', status: 'failed' }
        },
      },
      close: async () => {
        closed = true
      },
      traceBranches: async () => [],
    }),
  })
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await assert.rejects(run.accepted, /context unavailable/)
  await assert.rejects(run.completed, /context unavailable/)
  assert.equal(closed, true)
})

test('every run end notifies settled listeners, whether it succeeded or failed', async (t) => {
  const settled = []
  const succeeding = await fixture(t, async function* (input) {
    yield { type: 'text', text: done(input) }
    yield { type: 'finish', reason: 'stop' }
  })
  const unsubscribe = succeeding.runtime.subscribeRunSettled((sessionId) => settled.push(sessionId))
  const run = succeeding.runtime.resolve('session').submit(request(succeeding.workspace))
  await run.accepted
  await run.completed
  assert.deepEqual(settled, ['session'])
  unsubscribe()

  const failing = await fixture(t, async function* () {}, {
    open: async () => ({
      session: {
        trace: async () => ({ executions: [], invocations: [], records: [] }),
        context: { inspect: async () => ({ cursor: 1, protected: [{}] }) },
        async *submit() {
          yield {
            type: 'error',
            runId: 'failed',
            message: 'context unavailable',
          }
          yield { type: 'state', runId: 'failed', status: 'failed' }
        },
      },
      close: async () => {},
      traceBranches: async () => [],
    }),
  })
  failing.runtime.subscribeRunSettled((sessionId) => settled.push(`failed:${sessionId}`))
  const failed = failing.runtime.resolve('session').submit(request(failing.workspace))
  await assert.rejects(failed.completed, /context unavailable/)
  await assert.rejects(failed.accepted, /context unavailable/)
  assert.deepEqual(settled, ['session', 'failed:session'])
})

test('every run end reports its outcome with what the run said, keyed by the message it handled', async (t) => {
  const outcomes = []
  const succeeding = await fixture(t, async function* (input, _, call) {
    yield {
      type: 'text',
      text:
        call === 1
          ? '正在核查订单\n' + execute(input, 'console.log(42)')
          : done(input, '订单 42 已发货'),
    }
    yield { type: 'finish', reason: 'stop' }
  })
  succeeding.runtime.subscribeRunOutcome((outcome) => outcomes.push(outcome))
  assert.equal(succeeding.runtime.isRunning('session'), false)
  const withId = request(succeeding.workspace, '查订单')
  withId.message.messageId = 'peer-1'
  const run = succeeding.runtime.resolve('session').submit(withId)
  assert.equal(succeeding.runtime.isRunning('session'), true)
  await run.accepted
  await run.completed
  assert.equal(succeeding.runtime.isRunning('session'), false)
  assert.equal(outcomes.length, 1)
  assert.equal(outcomes[0].sessionId, 'session')
  assert.equal(outcomes[0].messageId, 'peer-1')
  assert.equal(outcomes[0].status, 'completed')
  assert.equal(outcomes[0].answer, '订单 42 已发货')
  assert.equal(outcomes[0].reason, null)

  const failing = await fixture(t, async function* () {}, {
    open: async () => ({
      session: {
        trace: async () => ({ executions: [], invocations: [], records: [] }),
        context: { inspect: async () => ({ cursor: 1, protected: [{}] }) },
        async *submit() {
          yield {
            type: 'error',
            runId: 'failed',
            message: 'context unavailable',
          }
          yield { type: 'state', runId: 'failed', status: 'failed' }
        },
      },
      close: async () => {},
      traceBranches: async () => [],
    }),
  })
  failing.runtime.subscribeRunOutcome((outcome) => outcomes.push(outcome))
  const failed = failing.runtime.resolve('session').submit(request(failing.workspace))
  await assert.rejects(failed.completed, /context unavailable/)
  await assert.rejects(failed.accepted, /context unavailable/)
  assert.equal(outcomes[1].status, 'failed')
  assert.equal(outcomes[1].messageId, null)
  assert.match(outcomes[1].reason, /context unavailable/)
})

test('Desktop admits on the input receipt and cancellation uses retained identities, never the next turn', async (t) => {
  let release
  const guidance = new Promise((resolve) => {
    release = resolve
  })
  let delivered
  const f = await fixture(t, async function* () {}, {
    open: async () => ({
      session: {
        trace: async () => ({ executions: [], invocations: [], records: [] }),
        context: { inspect: async () => ({ cursor: 1, protected: [{}] }) },
        inspect: async () => ({ pending: [] }),
        cancel() {},
        async steer(input) {
          delivered = input.inputId
          release()
        },
        async *submit(_input, signal) {
          yield {
            type: 'input',
            runId: 'r',
            source: 'submit',
            ref: { sessionId: 'session', id: 'root' },
          }
          await guidance
          yield {
            type: 'input',
            runId: 'r',
            source: 'steer',
            inputId: delivered,
            ref: { sessionId: 'session', id: 'guide' },
          }
          yield { type: 'turn', runId: 'r', turnId: 'unrelated-turn' }
          await new Promise((resolve) =>
            signal.aborted ? resolve() : signal.addEventListener('abort', resolve, { once: true })
          )
          yield {
            type: 'input-retained',
            runId: 'r',
            inputId: delivered,
            ref: { sessionId: 'session', id: 'guide' },
          }
          yield { type: 'state', runId: 'r', status: 'cancelled' }
        },
      },
      close: async () => {},
      traceBranches: async () => [],
    }),
  })
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace))
  await run.accepted
  assert.equal(
    f.events.some((event) => event.payload?.kind === 'turn-start'),
    false
  )
  await port.guidance({
    ...message('new direction'),
    messageId: 'retained-guide',
  })
  await until(async () => (await port.status()).queuedInputs === 1)
  assert.equal(
    f.events.some((event) => event.payload?.kind === 'input-applied'),
    false
  )
  const receipt = await port.cancel()
  await run.completed
  assert.deepEqual(receipt, {
    aborted: true,
    retainedInputIds: ['retained-guide'],
  })
})

test('Desktop retains its first execution directory and project access across submissions', async (t) => {
  const f = await fixture(t, async function* (input, _signal, call) {
    yield {
      type: 'text',
      text:
        call % 2 === 0
          ? execute(
              input,
              "import {readFile} from 'node:fs/promises';import {output} from 'velaros';output(await readFile('proof.txt','utf8'));"
            )
          : done(input),
    }
    yield { type: 'finish', reason: 'stop' }
  })
  await writeFile(join(f.workspace, 'proof.txt'), 'project-capability-available')
  const port = f.runtime.resolve('session')
  const first = port.submit(request(f.workspace))
  await first.accepted
  await first.completed
  const enabled = port.submit(request(f.workspace))
  await enabled.accepted
  await enabled.completed
  assert(JSON.stringify(f.frames.at(-1)).includes('project-capability-available'))
  const other = join(f.workspace, 'other')
  await mkdir(other)
  await writeFile(join(other, 'proof.txt'), 'different-project-content')
  f.options.shellRoot = () => other
  const changed = port.submit(request(other))
  await changed.accepted
  await changed.completed
  assert(JSON.stringify(f.frames.at(-1)).includes('project-capability-available'))
  assert(!JSON.stringify(f.frames.at(-1)).includes('different-project-content'))
  assert.equal(
    JSON.parse(f.frames.at(-1).materials[0].text).partitions.runtime.environment.cwd,
    f.workspace
  )
})

test('Desktop completion waits for its durable stream delivery barrier', async (t) => {
  let release
  const barrier = new Promise((resolve) => {
    release = resolve
  })
  let flushing = false
  const f = await fixture(
    t,
    async function* (input) {
      yield { type: 'text', text: done(input) }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      stream: () => ({
        handleEvent() {},
        handleExecutionState() {},
        async flush() {
          flushing = true
          await barrier
        },
      }),
    }
  )
  t.after(() => release())
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace))
  await run.accepted
  let completed = false
  const completion = run.completed.then(() => {
    completed = true
  })
  try {
    await until(() => flushing)
    assert.equal(completed, false)
    assert.equal((await port.status()).running, true)
  } finally {
    release()
  }
  await completion
  assert.equal((await port.status()).running, false)
})

test('Desktop cannot report successful completion after a stream persistence failure', async (t) => {
  const failure = Error('stream disk failure')
  const f = await fixture(
    t,
    async function* (input) {
      yield { type: 'text', text: done(input) }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      stream: () => ({
        handleEvent() {},
        handleExecutionState() {},
        async flush() {
          throw failure
        },
      }),
    }
  )
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  await assert.rejects(run.completed, (error) => error === failure)
  assert.equal((await f.runtime.resolve('session').status()).running, false)
})

test('Desktop assembly forwards actual observation support without starting commands', async (t) => {
  const f = await fixture(t, async function* (input) {
    yield { type: 'text', text: done(input) }
    yield { type: 'finish', reason: 'stop' }
  })
  const realHost = f.shells.host.bind(f.shells)
  const expected = realHost(f.workspace).observationSupport()
  const queries = []
  f.shells.host = (cwd) => {
    const host = realHost(cwd)
    return {
      ...host,
      observationSupport: () => {
        const support = host.observationSupport()
        queries.push({ cwd, support })
        return support
      },
      runCommand: async () => assert.fail('support discovery must not start an ordinary command'),
      runObservationCommand: async () =>
        assert.fail('support discovery must not start an observation'),
    }
  }
  const run = f.runtime.resolve('session').submit(request(f.workspace, 'Return a short answer'))
  await run.accepted
  await run.completed
  assert(
    queries.length > 0,
    'the real Desktop runtime must query the host through its Node environment'
  )
  assert(
    queries.some(
      ({ cwd, support }) =>
        cwd === f.workspace && JSON.stringify(support) === JSON.stringify(expected)
    )
  )
  if (process.platform === 'win32') assert.equal(expected.available, false)
})

test('Desktop locale reaches Platform instructions and updates on the next submission', async (t) => {
  const f = await fixture(t, async function* (input) {
    yield { type: 'text', text: done(input) }
    yield { type: 'finish', reason: 'stop' }
  })
  const port = f.runtime.resolve('session')
  const first = port.submit({ ...request(f.workspace, 'user-body-one'), locale: 'en-US' })
  await first.accepted
  await first.completed
  assert.match(f.frames[0].instructions, /面向用户的回复使用English/)
  assert.equal(
    JSON.parse(f.frames[0].materials[0].text).partitions.runtime.environment.cwd,
    f.workspace
  )
  assert.match(f.frames[0].protocol, /(?:当前帧标记|Current frame marker)/)
  assert.doesNotMatch(f.frames[0].compiledPrompt, /(?:当前帧标记：|Current frame marker: )@@s/)
  assert.doesNotMatch(f.frames[0].instructions, /user-body-one/)
  assert.doesNotMatch(f.frames[0].instructions, /当前启用目标模式/)
  const normal = port.submit({ ...request(f.workspace, 'user-body-two'), locale: 'zh-CN' })
  await normal.accepted
  await normal.completed
  assert.match(f.frames.at(-1).instructions, /面向用户的回复使用简体中文/)
  assert.doesNotMatch(f.frames.at(-1).instructions, /面向用户的回复使用English/)
})

test('Desktop host environment reaches every Platform frame next to the local clock', async (t) => {
  const f = await fixture(
    t,
    async function* (input) {
      yield { type: 'text', text: done(input) }
      yield { type: 'finish', reason: 'stop' }
    },
    { environment: () => ({ os: 'macOS 26.3.1 (arm64)', shell: '/bin/zsh' }) }
  )
  const run = f.runtime.resolve('session').submit(request(f.workspace, '现在几点'))
  await run.accepted
  await run.completed
  const environment = JSON.parse(f.frames[0].materials[0].text).partitions.runtime.environment
  assert.equal(environment.os, 'macOS 26.3.1 (arm64)')
  assert.ok(['available', 'unavailable'].includes(environment.python))
  assert.equal(environment.pythonPackages, undefined)
  assert.equal(environment.pythonUse, undefined)
  assert.equal(environment.shell, '/bin/zsh')
  assert.equal(environment.cwd, f.workspace)
  assert.equal(environment.home, homedir())
  assert.deepEqual(JSON.parse(environment.projects), [f.workspace])
  assert.equal(Object.hasOwn(environment, 'workspace'), false)
  assert.equal(JSON.parse(f.frames[0].dynamic.text).runtime.environment.os, environment.os)
  assert.match(environment.localTime, / [A-Z][a-z]+day$/)
})

test('a browser session drives its page through velaros:browser and sees the page every frame', async (t) => {
  const site = {
    url: 'https://example.com/',
    workspaceRoot: '/sites/example.com',
  }
  const portCalls = []
  const answers = {
    isActive: () => true,
    getContext: () => site,
    getPageState: async () => ({
      url: site.url,
      title: 'Example',
      loadState: 'loaded',
      viewport: null,
      lastNavigationError: null,
    }),
    listPageTargets: async () => ({ targets: [] }),
    listPendingEvents: async () => ({ pending: [] }),
  }
  // 登录墙门控用对象展开包端口，替身得是普通对象
  const port = Object.fromEntries(
    Object.entries(answers).map(([method, answer]) => [
      method,
      (...args) => {
        portCalls.push(method)
        return answer(...args)
      },
    ])
  )
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(
                input,
                "import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {join} from 'node:path';" +
                  "const catalog=JSON.parse(await readFile(join(process.env.VELAROS_HOST_DIR,'index.json'),'utf8'));assert(catalog.capabilities.some(item=>item.module==='velaros:project'));" +
                  "import {state} from 'velaros:browser';import {output} from 'velaros';output(await state());"
              )
            : done(input),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      fixtureBrowser: true,
      browser: (request) =>
        request.sessionId === 'session'
          ? {
              port: () => port,
              environment: () => ({
                browser: 'https://example.com/「Example」',
              }),
            }
          : { port: () => port, environment: () => ({}) },
    }
  )
  const run = f.runtime.resolve('session').submit(request(f.workspace, '看看页面'))
  await run.accepted
  await run.completed
  assert(portCalls.includes('getPageState'), JSON.stringify(portCalls))
  assert.match(f.frames[0].instructions, /Node.js/u)
  assert.match(f.frames[0].instructions, /index.json/u)
  assert.equal(
    JSON.parse(f.frames[0].materials[0].text).partitions.runtime.environment.cwd,
    f.workspace
  )
  assert.deepEqual(
    JSON.parse(JSON.parse(f.frames[0].materials[0].text).partitions.runtime.environment.projects),
    [f.workspace]
  )
  assert.equal(
    JSON.parse(f.frames[0].materials[0].text).partitions.runtime.environment.browser,
    'https://example.com/「Example」'
  )
  const calls = f.events
    .filter((event) => event.kind === 'conversation-script')
    .flatMap((event) => event.payload.calls)
  assert(
    calls.some(
      (call) =>
        call.moduleId === 'velaros:browser' &&
        call.operation === 'state' &&
        call.status === 'succeeded'
    ),
    JSON.stringify(calls)
  )

  // 未打开页面的独立会话保留基础执行环境，不注入页面事实。
  const plain = f.runtime
    .resolve('plain')
    .submit({ ...request(undefined, '随便聊聊'), sessionId: 'plain' })
  await plain.accepted
  await plain.completed
  assert.equal(
    JSON.parse(f.frames.at(-1).materials[0].text).partitions.runtime.environment.cwd,
    f.workspace
  )
  assert.equal(
    JSON.parse(f.frames.at(-1).materials[0].text).partitions.runtime.environment.browser,
    undefined
  )
})

test('browser workspace merges its internal Skill with a Person capability once', async (t) => {
  for (const personDefault of [false, true]) {
    await t.test(`Person capability: ${personDefault}`, async (t) => {
      const f = await fixture(
        t,
        async function* (input, _signal, call) {
          yield {
            type: 'text',
            text:
              call === 1
                ? execute(
                    input,
                    `import assert from 'node:assert/strict';
                    import {readFile} from 'node:fs/promises';
                    import {join} from 'node:path';
                    import {load} from 'velaros:features';
                    const catalog=JSON.parse(await readFile(join(process.env.VELAROS_HOST_DIR,'index.json'),'utf8'));
                    const name=${JSON.stringify(BuiltinSkillNames.browser)};
                    assert.equal(catalog.skills.filter(skill=>skill.name===name).length,1);
                    assert.ok((await load({id:name})).instructions);
                    console.log('BROWSER-DEFAULT-ONCE');`
                  )
                : done(input),
          }
          yield { type: 'finish', reason: 'stop' }
        },
        {
          fixtureCapabilities: personDefault ? [BuiltinSkillNames.browser] : [],
          browser: () => ({
            port: () => assert.fail('Loading a Skill must not launch a browser'),
            environment: () => ({}),
          }),
        }
      )
      const run = f.runtime.resolve('session').submit({
        ...request(f.workspace, '核对浏览器工作区的 Skill'),
        space: 'browser',
      })
      await run.accepted
      await run.completed
      assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-5)))
      assert.match(JSON.stringify(f.frames[1]), /BROWSER-DEFAULT-ONCE/u)
    })
  }
})

test('every main session can import velaros:web and velaros:sessions, and their calls reach the host ports', async (t) => {
  const hostCalls = []
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(
                input,
                "import {list} from 'velaros:sessions';import {search} from 'velaros:web';import {output} from 'velaros';" +
                  "const peers = await list();let searched = 'ok';try { await search({ query: '上海天气' }) } catch (error) { searched = String(error.message) }" +
                  'output({ peers: peers.length, searched });'
              )
            : done(input),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      web: {
        searchEngine: () => 'bing',
        openPage: async () => {
          hostCalls.push('web.openPage')
          throw new Error('这个测试不开页面')
        },
      },
      sessions: (sendRequest) => ({
        list: async () => {
          hostCalls.push(`sessions.list:${sendRequest.sessionId}`)
          return [
            {
              id: 'b1',
              title: '网页办公',
              recentTasks: [],
              running: false,
              self: false,
            },
          ]
        },
        ask: async () => {
          throw new Error('unused')
        },
        tell: async () => {
          throw new Error('unused')
        },
      }),
    }
  )
  const run = f.runtime
    .resolve('session')
    .submit(request(f.workspace, '看看同组会话，再搜一下天气'))
  await run.accepted
  await run.completed
  assert.deepEqual(hostCalls, ['sessions.list:session', 'web.openPage'])
  const calls = f.events
    .filter((event) => event.kind === 'conversation-script')
    .flatMap((event) => event.payload.calls)
  assert(
    calls.some(
      (call) =>
        call.moduleId === 'velaros:sessions' &&
        call.operation === 'list' &&
        call.status === 'succeeded'
    ),
    JSON.stringify(calls)
  )
  assert(
    calls.some((call) => call.moduleId === 'velaros:web' && call.operation === 'search'),
    JSON.stringify(calls)
  )
})

test('Desktop reads queued and retained input state from Platform archival identities', async (t) => {
  const ref = (id) => ({ sessionId: 'session', id })
  const f = await fixture(t, async function* () {}, {
    open: async () => ({
      session: {
        trace: async () => ({ executions: [], invocations: [], records: [] }),
        context: { inspect: async () => ({ protected: [{}] }) },
        inspect: async () => ({ pending: [] }),
        cancel() {},
        async *submit(_input, signal) {
          yield {
            type: 'input',
            runId: 'r',
            source: 'submit',
            ref: ref('root'),
          }
          for (const id of ['first', 'second'])
            yield {
              type: 'input',
              runId: 'r',
              source: 'steer',
              inputId: 'shared-id',
              ref: ref(id),
            }
          yield {
            type: 'input-applied',
            runId: 'r',
            inputId: 'shared-id',
            ref: ref('first'),
            turnId: 't',
          }
          yield { type: 'turn', runId: 'r', turnId: 't' }
          yield { type: 'turn', runId: 'r', turnId: 't' }
          await new Promise((resolve) =>
            signal.aborted ? resolve() : signal.addEventListener('abort', resolve, { once: true })
          )
          yield {
            type: 'input-retained',
            runId: 'r',
            inputId: 'shared-id',
            ref: ref('second'),
          }
          yield { type: 'state', runId: 'r', status: 'cancelled' }
        },
      },
      close: async () => {},
      traceBranches: async () => [],
    }),
  })
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace))
  await run.accepted
  await until(() => f.events.some((event) => event.payload?.kind === 'turn-start'))
  assert.equal((await port.status()).queuedInputs, 1)
  assert(
    f.events
      .filter((event) => event.payload?.kind === 'turn-start')
      .every((event) => event.payload.turn === 1)
  )
  assert.deepEqual(await port.cancel(), {
    aborted: true,
    retainedInputIds: ['shared-id'],
  })
  await run.completed
  assert.equal(f.events.filter((event) => event.payload?.kind === 'turn-start').length, 1)
})

test('Desktop refreshes late receipts before close and preserves unknown effects on cancellation', async (t) => {
  let final = false
  let closed = false
  const observed = []
  const f = await fixture(t, async function* () {}, {
    open: async () => ({
      session: {
        id: 'session',
        context: { inspect: async () => ({ protected: [{}] }) },
        async trace(turnId) {
          assert.equal(closed, false)
          observed.push(turnId)
          return {
            gaps: [],
            records: [],
            runId: 'run',
            turnId,
            turn: turnId === 'one' ? 0 : 1,
            modelAccounting: {
              usage: {
                coverage: final ? 'unknown' : 'inflight',
                inputTokens: null,
                outputTokens: null,
                cacheReadTokens: null,
                cacheWriteTokens: null,
              },
            },
            // 这段执行是第一回合派发的；收尾时调用已取消，但外部效果仍未知
            executions:
              turnId === 'one'
                ? [
                    {
                      executionId: 'execution',
                      position: 0,
                      status: final ? 'unknown' : 'running',
                      failure: null,
                      source: '',
                      sourceTruncated: false,
                    },
                  ]
                : [],
            invocations: [
              {
                id: 'call',
                executionId: 'execution',
                summary: {
                  moduleId: 'velaros:shell',
                  operation: 'run',
                  status: final ? 'cancelled' : 'pending',
                  effect: 'unknown',
                  input: '{}',
                  output: '',
                  inputTruncated: false,
                  outputTruncated: false,
                },
              },
            ],
          }
        },
        async *submit() {
          yield {
            type: 'input',
            runId: 'run',
            source: 'submit',
            ref: { sessionId: 'session', id: 'input' },
          }
          yield { type: 'turn', runId: 'run', turnId: 'one' }
          yield { type: 'turn', runId: 'run', turnId: 'two' }
          final = true
          yield { type: 'state', runId: 'run', status: 'cancelled' }
        },
      },
      close: async () => {
        closed = true
      },
      traceBranches: async () => [],
    }),
  })
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  await run.completed
  // 没有 program 事件的执行也单独成卡；收尾追踪读到调用已取消、效果仍未知：卡片按取消收，不在卡上提核对。
  const scripts = f.events.filter((event) => event.kind === 'conversation-script')
  assert.deepEqual(
    scripts.map((event) => [event.payload.status, event.payload.calls[0]?.status]),
    [
      ['running', 'pending'],
      ['cancelled', 'cancelled'],
    ]
  )
  assert.equal(scripts.at(-1).payload.error, null)
  assert.equal(new Set(scripts.map((event) => event.payload.id)).size, 1)
  assert(scripts.every((event) => event.payload.calls[0]?.effect === 'unknown'))
  // 收尾先刷新当前回合，再补读仍有执行未终结的旧回合；已完成历史不再重读。
  assert.deepEqual(observed, ['one', 'one', 'two', 'two', 'one'])
  assert.equal(closed, true)
  assert.equal(f.events.at(-1).payload.kind, 'aborted')
  const accounting = f.events.filter((event) => event.payload?.kind === 'usage-telemetry')
  assert.deepEqual(
    [...new Set(accounting.map((event) => event.payload.requestId))],
    ['run:one', 'run:two']
  )
  assert(accounting.every((event) => event.payload.totalTokens === null))
  assert(accounting.filter((event) => event.payload.coverage === 'unknown').length === 2)
})

test('trace failure does not append diagnostic prose or change success and resource closure', async (t) => {
  let closed = false
  const f = await fixture(t, async function* () {}, {
    open: async () => ({
      session: {
        id: 'session',
        context: { inspect: async () => ({ protected: [{}] }) },
        trace: async () => {
          throw Error('trace read failed')
        },
        async *submit() {
          yield {
            type: 'input',
            runId: 'run',
            source: 'submit',
            ref: { sessionId: 'session', id: 'input' },
          }
          yield { type: 'turn', runId: 'run', turnId: 'one' }
          yield { type: 'state', runId: 'run', status: 'completed' }
        },
      },
      close: async () => {
        closed = true
      },
      traceBranches: async () => [],
    }),
  })
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  await run.completed
  assert.equal(closed, true)
  assert.equal(f.events.at(-1).payload.kind, 'done')
  assert.equal(
    f.events.some((event) => event.payload?.text?.includes('执行记录暂时无法读取')),
    false
  )
})

test('bounded request metadata is visible during model streaming and stays distinct across submissions', async (t) => {
  const f = await fixture(t, async function* (input, _signal, call) {
    await until(
      () => f.events.filter((event) => event.kind === 'conversation-request').length === call
    )
    const requests = f.events.filter((event) => event.kind === 'conversation-request')
    assert.equal(requests.at(-1).payload.summary.model, 'integration-model')
    assert.equal(requests.at(-1).payload.summary.precision, 'exact')
    yield { type: 'text', text: done(input) }
    yield { type: 'finish', reason: 'stop' }
  })
  for (const text of ['first request', 'second request']) {
    const run = f.runtime.resolve('session').submit(request(f.workspace, text))
    await run.accepted
    await run.completed
    assert.equal(
      f.events.at(-1).payload.kind,
      'done',
      JSON.stringify(f.events.filter((event) => event.type === 'state').slice(-3))
    )
  }
  const requests = f.events.filter((event) => event.kind === 'conversation-request')
  assert.equal(requests.length, 2)
  assert.notEqual(requests[0].payload.id, requests[1].payload.id)
  assert.notEqual(requests[0].payload.summary.fingerprint, requests[1].payload.summary.fingerprint)
  for (const event of requests) {
    assert(!Object.hasOwn(event.payload.summary, 'messages'))
    assert(!Object.hasOwn(event.payload.summary, 'system'))
    assert(JSON.stringify(event.payload.summary).length < 1800)
  }
})

test('a send that arrives while notes are being read waits for the read; deletion and close wait too', {
  timeout: 30000,
}, async (t) => {
  let entered = 0
  let release
  const f = await fixture(
    t,
    async function* (input) {
      yield { type: 'text', text: done(input) }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      control: async () => {
        entered++
        await new Promise((resolve) => (release = resolve))
        return {
          session: {
            listNotes: async () => ({ items: [], nextAfter: null }),
          },
          close: async () => {},
          traceBranches: async () => [],
        }
      },
    }
  )
  await f.runtime.resolve('session').submit(request(f.workspace)).completed
  const listing = f.runtime.listNotes('session')
  await until(() => entered === 1)
  const second = f.runtime.resolve('session').submit(request(f.workspace, '再检查一次'))
  await pause(10)
  assert.equal(f.configurations(), 1, 'the run starts only after the notes read closed its handle')
  release()
  await listing
  await second.accepted
  await second.completed
  assert.equal(f.configurations(), 2)
  const reading = f.runtime.listNotes('session')
  await until(() => entered === 2)
  let deleted = false
  const cleanup = t.mock.method(f.shells, 'terminateSessionBackgroundTasks')
  const deletion = Promise.all([
    f.runtime.deleteSession('session'),
    f.runtime.deleteSession('session'),
  ]).then(() => (deleted = true))
  await pause(10)
  assert.equal(deleted, false)
  release()
  await reading
  await deletion
  assert.equal(cleanup.mock.callCount(), 1)
  assert.deepEqual(await f.runtime.listNotes('session'), {
    items: [],
    nextAfter: null,
  })
  await f.runtime.close()
  await assert.rejects(f.runtime.listNotes('session'), /关闭/)
})

test('a model-managed plan reaches Desktop session control without a host mode', async (t) => {
  const plan = [{ title: '核对工作区', status: 'in_progress' }]
  let requests = 0
  const f = await fixture(t, async function* (input) {
    yield {
      type: 'text',
      text:
        requests++ === 0
          ? `${marker(input)} execute(${JSON.stringify({ plan })})\n${marker(input)}\n`
          : done(input),
    }
    yield { type: 'finish', reason: 'stop' }
  })
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  await run.completed
  assert.equal(requests, 2)
  assert.doesNotMatch(f.frames[0].instructions, /当前启用计划模式|Plan mode is enabled/)
  assert.deepEqual((await f.runtime.getPlan('session'))?.steps, plan)
  assert.equal(await f.runtime.getGoal('session'), null)
})

test('cancelAll aborts every active conversation immediately, waits for release, and permits a later run', async (t) => {
  let releaseCleanup
  const cleanup = new Promise((resolve) => {
    releaseCleanup = resolve
  })
  const signals = new Map()
  const cancelled = new Set()
  const closing = new Set()
  let runImmediately = false
  const f = await fixture(t, async function* () {}, {
    open: async ({ sessionId, signal }) => {
      signals.set(sessionId, signal)
      return {
        session: {
          inspect: async () => ({ pending: [] }),
          cancel: () => cancelled.add(sessionId),
          async *submit() {
            yield {
              type: 'input',
              runId: sessionId,
              source: 'submit',
              ref: { sessionId, id: 'root' },
            }
            if (!runImmediately) {
              await new Promise((resolve) =>
                signal.aborted
                  ? resolve()
                  : signal.addEventListener('abort', resolve, { once: true })
              )
            }
            yield {
              type: 'state',
              runId: sessionId,
              status: signal.aborted ? 'cancelled' : 'completed',
            }
          },
        },
        close: async () => {
          closing.add(sessionId)
          await cleanup
        },
        traceBranches: async () => [],
      }
    },
  })
  try {
    const first = f.runtime.resolve('first').submit({ ...request(f.workspace), sessionId: 'first' })
    const second = f.runtime
      .resolve('second')
      .submit({ ...request(f.workspace), sessionId: 'second' })
    await Promise.all([first.accepted, second.accepted])
    let reentryBlocked = false
    signals.get('first').addEventListener(
      'abort',
      () => {
        try {
          f.runtime.resolve('reentry').submit({ ...request(f.workspace), sessionId: 'reentry' })
        } catch {
          reentryBlocked = true
        }
      },
      { once: true }
    )
    let settled = false
    const cancellation = f.runtime.cancelAll().then(() => {
      settled = true
    })
    assert.equal(reentryBlocked, true)
    assert.equal(signals.get('first').aborted, true)
    assert.equal(signals.get('second').aborted, true)
    assert.deepEqual([...cancelled].sort(), ['first', 'second'])
    assert.throws(() =>
      f.runtime.resolve('third').submit({ ...request(f.workspace), sessionId: 'third' })
    )
    await until(() => closing.size === 2)
    assert.equal(settled, false)
    releaseCleanup()
    await Promise.all([cancellation, first.completed, second.completed])
    assert.equal((await f.runtime.resolve('first').status()).running, false)
    assert.equal((await f.runtime.resolve('second').status()).running, false)
    runImmediately = true
    const next = f.runtime.resolve('first').submit({ ...request(f.workspace), sessionId: 'first' })
    await next.accepted
    await next.completed
    assert.equal(signals.get('first').aborted, false)
  } finally {
    releaseCleanup()
  }
})

test('cancelAll aborts configuration and opening before admission and awaits a late handle release', async (t) => {
  let releaseConfiguration
  let releaseOpen
  let releaseHandle
  const configuring = new Promise((resolve) => {
    releaseConfiguration = resolve
  })
  const opening = new Promise((resolve) => {
    releaseOpen = resolve
  })
  const handleCleanup = new Promise((resolve) => {
    releaseHandle = resolve
  })
  const signals = new Map()
  const opened = []
  let waitingInOpen = false
  let closingHandle = false
  let submitted = 0
  const f = await fixture(t, async function* () {}, {
    configure: async (input, signal) => {
      signals.set(input.sessionId, signal)
      if (input.sessionId === 'configuring') await configuring
      return { model: { id: 'unused' }, confirmationMode: 'standard-open' }
    },
    open: async ({ sessionId }) => {
      opened.push(sessionId)
      waitingInOpen = true
      await opening
      return {
        session: {
          cancel() {},

          // 假会话：只记提交次数，不产出事件
          async *submit() {
            submitted++
          },
        },
        close: async () => {
          closingHandle = true
          await handleCleanup
        },
        traceBranches: async () => [],
      }
    },
  })
  try {
    const first = f.runtime
      .resolve('configuring')
      .submit({ ...request(f.workspace), sessionId: 'configuring' })
    const second = f.runtime
      .resolve('opening')
      .submit({ ...request(f.workspace), sessionId: 'opening' })
    const refused = Promise.all([assert.rejects(first.accepted), assert.rejects(second.accepted)])
    await until(() => signals.size === 2 && waitingInOpen)
    let settled = false
    const cancellation = f.runtime.cancelAll().then(() => {
      settled = true
    })
    assert.equal(signals.get('configuring').aborted, true)
    assert.equal(signals.get('opening').aborted, true)
    releaseConfiguration()
    releaseOpen()
    await until(() => closingHandle)
    assert.equal(settled, false)
    assert.deepEqual(opened, ['opening'])
    assert.equal(submitted, 0)
    releaseHandle()
    await cancellation
    await refused
    await Promise.allSettled([first.completed, second.completed])
    assert.equal((await f.runtime.resolve('configuring').status()).running, false)
    assert.equal((await f.runtime.resolve('opening').status()).running, false)
  } finally {
    releaseConfiguration()
    releaseOpen()
    releaseHandle()
  }
})

for (const operation of ['status', 'pending', 'notes', 'trace']) {
  test(`conversation shutdown drains an admitted ${operation} read before closing its database`, async (t) => {
    const finish = Promise.withResolvers()
    const reading = Promise.withResolvers()
    const release = Promise.withResolvers()
    const finalizing = Promise.withResolvers()
    const database = new DatabaseSync(':memory:')
    let closeCalls = 0
    const inspect = async () => {
      reading.resolve()
      await release.promise
      database.prepare('SELECT 1').get()
    }
    const f = await fixture(t, async function* () {}, {
      open: async () => ({
        session: {
          inspect: async () => {
            await inspect()
            return { pending: [] }
          },
          listNotes: async () => {
            await inspect()
            return { items: [], nextAfter: null }
          },
          getGoal: async () => {
            finalizing.resolve()
            return null
          },
          async *submit() {
            yield {
              type: 'input',
              runId: 'run',
              source: 'submit',
              ref: { sessionId: 'session', id: 'root' },
            }
            await finish.promise
            yield { type: 'state', runId: 'run', status: 'completed' }
          },
        },
        trace: async (query) => {
          if (query?.limit) await inspect()
          return { branches: [], turns: [], nextAfter: null }
        },
        close: async () => {
          closeCalls++
          database.close()
        },
        traceBranches: async () => [],
      }),
    })
    const port = f.runtime.resolve('session')
    const run = port.submit(request(f.workspace))
    await run.accepted
    const result = (
      operation === 'status'
        ? port.status()
        : operation === 'pending'
          ? port.pending('input')
          : operation === 'notes'
            ? f.runtime.listNotes('session')
            : f.runtime.debugTrace('session')
    ).then(
      (value) => ({ value }),
      (error) => ({ error })
    )
    try {
      await reading.promise
      finish.resolve()
      await finalizing.promise
      await new Promise((resolve) => setImmediate(resolve))
      assert.equal(closeCalls, 0, 'the admitted read still owns the database')
      assert.equal(f.runtime.isRunning('session'), true)
      release.resolve()
      assert.equal((await result).error, undefined)
      await run.completed
      assert.equal(closeCalls, 1)
      assert.equal((await port.status()).running, false)
    } finally {
      finish.resolve()
      release.resolve()
      await Promise.allSettled([result, run.completed])
    }
  })
}

test('Desktop reports the Platform child cleanup AppError instead of successful completion', async (t) => {
  const storage = localContextStorage({ path: ':memory:' })
  t.after(() => storage.close())
  const childFailure = new AppError('UNAVAILABLE', 'child cleanup consumer proof')
  const supervisor = createAgentSupervisor({
    storage,
    concurrency: 1,
    maxChildren: 1,
    open: async () => ({
      async *submit() {
        yield { type: 'state', runId: 'child-run', status: 'completed' }
      },
      async answer() {},
      async steer() {},
      cancel() {},
      async close() {
        throw childFailure
      },
    }),
  })
  const signal = new AbortController().signal
  const job = await supervisor.start(
    'parent',
    { task: 'verify child cleanup', profile: 'read' },
    signal
  )
  await assert.rejects(supervisor.wait('parent', job.id, signal), (error) => error === childFailure)
  let cleanupError
  const f = await fixture(t, async function* () {}, {
    open: async () => ({
      session: {
        id: 'session',
        cancel() {},
        async *submit() {
          yield {
            type: 'input',
            runId: 'run',
            source: 'submit',
            ref: { sessionId: 'session', id: 'input' },
          }
          yield { type: 'state', runId: 'run', status: 'completed' }
        },
      },
      traceBranches: async () => [],
      close: async () => {
        try {
          await supervisor.close()
        } catch (error) {
          cleanupError = error
          throw error
        }
      },
    }),
  })
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace))
  await run.accepted
  await run.completed
  assert(cleanupError instanceof AppError)
  assert.equal(cleanupError.code, 'UNAVAILABLE')
  assert.deepEqual(cleanupError.errors, [childFailure])
  assert.equal(AppError.from(cleanupError), cleanupError)
  const terminal = f.events.at(-1).payload
  assert.equal(terminal.kind, 'error')
  assert.match(terminal.message, /child cleanup consumer proof/)
  assert.equal((await port.status()).running, false)
})

test('close permanently rejects admission and shares the same cleanup receipt', async (t) => {
  let releaseCleanup
  const cleanup = new Promise((resolve) => {
    releaseCleanup = resolve
  })
  let closeCalls = 0
  let signal
  const f = await fixture(t, async function* () {}, {
    open: async (options) => {
      signal = options.signal
      return {
        session: {
          cancel() {},
          async *submit() {
            yield {
              type: 'input',
              runId: 'run',
              source: 'submit',
              ref: { sessionId: 'session', id: 'root' },
            }
            await new Promise((resolve) =>
              signal.aborted ? resolve() : signal.addEventListener('abort', resolve, { once: true })
            )
            yield { type: 'state', runId: 'run', status: 'cancelled' }
          },
        },
        close: async () => {
          closeCalls++
          await cleanup
        },
        traceBranches: async () => [],
      }
    },
  })
  try {
    const run = f.runtime.resolve('session').submit(request(f.workspace))
    await run.accepted
    const closing = f.runtime.close()
    assert.equal(f.runtime.close(), closing)
    assert.throws(() =>
      f.runtime.resolve('other').submit({ ...request(f.workspace), sessionId: 'other' })
    )
    await until(() => closeCalls === 1)
    releaseCleanup()
    await Promise.all([closing, run.completed])
    assert.equal(f.runtime.close(), closing)
    assert.equal(closeCalls, 1)
    assert.throws(() =>
      f.runtime.resolve('other').submit({ ...request(f.workspace), sessionId: 'other' })
    )
    await f.runtime.cancelAll()
    assert.throws(() =>
      f.runtime.resolve('other').submit({ ...request(f.workspace), sessionId: 'other' })
    )
  } finally {
    releaseCleanup()
  }
})

for (const failingPhase of ['preview', 'rejected']) {
  test(`conversation releases its handle when ${failingPhase === 'preview' ? 'live event' : 'final preview withdrawal'} delivery throws`, async (t) => {
    let closeCalls = 0
    let injected = false
    const states = []
    const f = await fixture(t, async function* () {}, {
      stream: () => ({
        flush: async () => {},
        handleEvent: (event) => {
          if (!injected && event.payload?.phase === failingPhase) {
            injected = true
            throw Error('projection delivery failed')
          }
        },
        handleExecutionState: (state) => states.push(state),
      }),
      open: async () => ({
        session: {
          id: 'session',
          trace: async () => ({ executions: [], invocations: [], records: [] }),
          async *submit() {
            yield {
              type: 'input',
              runId: 'run',
              source: 'submit',
              ref: { sessionId: 'session', id: 'root' },
            }
            yield { type: 'turn', runId: 'run', turnId: 'turn' }
            yield { type: 'text', runId: 'run', text: 'unfinished preview' }
          },
        },
        close: async () => {
          closeCalls++
        },
        traceBranches: async () => [],
      }),
    })
    const run = f.runtime.resolve('session').submit(request(f.workspace))
    await run.accepted
    await run.completed
    assert.equal(injected, true)
    assert.equal(closeCalls, 1)
    assert.equal(states.at(-1).kind, 'error')
    assert.match(states.at(-1).message, /projection delivery failed/)
    assert.equal((await f.runtime.resolve('session').status()).running, false)
  })
}

test('cancellation during model resolution never constructs a provider model', async () => {
  const controller = new AbortController()
  let reads = 0
  let created = 0
  const configuration = createConversationConfiguration({
    read: () => {
      reads++
      return {
        chat: {},
        system: {
          ...DefaultSystemConfig,
          auxiliaryModel: assistantSettings,
          advancedRuntime: { permissionConfirmationMode: 'standard-open', toolProtocol: 'auto' },
        },
      }
    },
    selectModel: (chat) => chat,
    modelResolver: {
      resolve: async (_selection, _context, signal) => {
        assert.equal(signal, controller.signal)
        controller.abort()
        return {
          provider: () => {
            created++
          },
          providerId: 'test',
          model: 'test',
        }
      },
    },
  })
  await assert.rejects(configuration.configure({ sessionId: 's' }, controller.signal))
  assert.equal(created, 0)
  await assert.rejects(configuration.configure({ sessionId: 's' }, controller.signal))
  assert.equal(reads, 1)
})

test('cancelling configuration aborts the shared model catalog transport', {
  timeout: 5000,
}, async () => {
  const { createModelRuntimeComposition } = await import('@velaros-ai/velaros/model')
  const controller = new AbortController()
  const started = Promise.withResolvers()
  let transportSignal
  const composition = createModelRuntimeComposition({
    providerScripts: { configPaths: [] },
    providerCatalog: {
      fetch: async (_input, init) => {
        transportSignal = init.signal
        started.resolve()
        return new Promise((_resolve, reject) => {
          transportSignal.addEventListener('abort', () => reject(transportSignal.reason), {
            once: true,
          })
        })
      },
    },
  })
  const chat = {
    provider: 'openai-compatible-gateway',
    apiKey: 'fixture',
    baseURL: 'https://provider.example/v1',
    model: 'fixture-model',
  }
  const configuration = createConversationConfiguration({
    read: () => ({
      chat,
      system: {
        ...DefaultSystemConfig,
        auxiliaryModel: assistantSettings,
        providerRuntimeConfigs: [{ ...chat, enabled: true, defaultModel: chat.model }],
        openRouter: { useFreeModelsForDebug: false },
        advancedRuntime: { permissionConfirmationMode: 'standard-open', toolProtocol: 'auto' },
      },
    }),
    selectModel: (selection) => selection,
    modelResolver: composition.agentModelResolver,
  })
  const pending = configuration.configure({ sessionId: 'cancel-catalog' }, controller.signal)
  const rejected = assert.rejects(pending, { name: 'AbortError' })
  await started.promise
  controller.abort()
  await rejected
  assert.equal(transportSignal.aborted, true)
})

test('a project run reports only committed patches asynchronously after it ends', {
  timeout: 30000,
}, async (t) => {
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(
                input,
                `import {commit} from 'velaros:project';
                   import {writeFile} from 'node:fs/promises';
                   import {spawnSync} from 'node:child_process';
                   await commit({changes:[{path:'hello.txt',oldText:'before',newText:'after'}]});
                   await writeFile('direct.txt', 'direct Node write');
                   spawnSync(process.execPath,['-e',"require('node:fs').writeFileSync('created.txt','created')"]);`
              )
            : done(input),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      runChanges: createWorkerRunChanges(
        (options) => new Worker(pathToFileURL(workerBundle), options)
      ),
    }
  )
  await writeFile(join(f.workspace, 'hello.txt'), 'before\n')

  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  await run.completed
  assert.equal(
    f.events.some((event) => event.kind === 'conversation-run-changes'),
    false
  )
  await until(() => f.events.some((event) => event.kind === 'conversation-run-changes'))
  const changesAt = f.events.findIndex((event) => event.kind === 'conversation-run-changes')
  const doneAt = f.events.findIndex((event) => event.payload?.kind === 'done')
  assert(changesAt >= 0 && changesAt > doneAt, JSON.stringify(f.events.slice(-4)))
  const { payload } = f.events[changesAt]
  const script = f.events.find((event) => event.kind === 'conversation-script')
  assert.equal(payload.runId, script.payload.runId, 'the changes belong to the run message')
  assert.equal(payload.projects[0].root, f.workspace)
  assert.equal(payload.projects[0].error, null)
  assert.deepEqual(
    payload.projects[0].files.map((file) => [
      file.path,
      file.status,
      file.additions,
      file.deletions,
    ]),
    [['hello.txt', 'modified', 1, 1]]
  )
  assert.match(payload.projects[0].files[0].patches[0], /^-before$/mu)
  assert.match(payload.projects[0].files[0].patches[0], /^\+after$/mu)
  assert.equal(await readFile(join(f.workspace, 'direct.txt'), 'utf8'), 'direct Node write')
  assert.equal(await readFile(join(f.workspace, 'created.txt'), 'utf8'), 'created')
})

test('Desktop standard Node uses the packaged binary, host catalog and visible process output', {
  timeout: 30000,
}, async (t) => {
  const hostCalls = []
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(
                input,
                `
      import {readFile,writeFile} from 'node:fs/promises';
      import {join} from 'node:path'; import {pathToFileURL} from 'node:url';
      import {execFileSync} from 'node:child_process';
      await writeFile('native.txt', 'standard Node');
      const dir=process.env.VELAROS_HOST_DIR;
      const index=JSON.parse(await readFile(join(dir,'index.json'),'utf8')).capabilities;
      if(!index.some(item=>item.module==='velaros:project')) throw Error('project package unavailable');
      if(index.some(item=>['velaros:shell','velaros:files'].includes(item.module))) throw Error('unexpected capability');
      console.log(await readFile('native.txt','utf8'));
      const entry=index.find(item=>item.module==='velaros:sessions');
      const sessions=await import(entry.module);
      console.log(JSON.stringify(await sessions.list()));
      console.log(execFileSync(process.execPath,['-p','21*2'],{encoding:'utf8'}));
    `
              )
            : done(input, '验证通过'),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      nodeExecutable: resolveStandardNodeExecutable(),
      projectRoots: () => [],
      sessions: () => ({
        list: async () => {
          hostCalls.push('list')
          return []
        },
      }),
    }
  )
  const run = f.runtime.resolve('session').submit(request(f.workspace, '运行并验证 Node 程序。'))
  await run.accepted
  await run.completed
  assert.equal(f.frames.length, 2, JSON.stringify(f.events.slice(-5)))
  assert.equal(await readFile(join(f.workspace, 'native.txt'), 'utf8'), 'standard Node')
  assert.deepEqual(hostCalls, ['list'])
  assert.match(JSON.stringify(f.frames[1]), /42/)
  // 评审预算不是运行时截断线；先保留合同/示例，必要增长时连同原因调整字段。
  const instructionReview = {
    // 核心默认库、原文冲突保护示例及验证指导；给必要说明留余量，不为过门禁删语义。
    // 软性项目编辑指引保留 Node/命令例外及一次提交路径，归一化目录后实测 4938 字符。
    maxChars: 5100,
    // 项目常用事务合同常驻，减少模型查询声明的往返；基础说明预算独立守住。
    projectContractChars: 1100,
  }
  // 工作目录在当前帧动态区；单独度量基础指令与常驻事务合同。
  const instructions = f.frames[0].instructions
  assert.equal(JSON.parse(f.frames[0].dynamic.text).runtime.environment.cwd, f.workspace)
  assert.ok(
    instructions.length <= instructionReview.maxChars + instructionReview.projectContractChars,
    `instruction chars: ${instructions.length}\n${instructions}`
  )
  assert.ok(
    f.events.some(
      (event) => event.kind === 'conversation-script' && event.payload.processOutput?.includes('42')
    ),
    'settled output must remain on the card'
  )
  assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-5)))
})

test('Desktop conversations load installed Features on demand and revoke stale capability grants', {
  timeout: 30000,
}, async (t) => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'desktop-skill-conversation-')))
  const source = join(directory, 'source')
  const store = join(directory, 'store')
  await mkdir(source)
  const instructions = 'Inspect the installed contract before calling the proof capability.'
  await writeFile(
    join(source, 'package.json'),
    JSON.stringify({
      name: 'conversation-proof',
      version: '1.0.0',
      type: 'module',
      exports: './index.mjs',
      agentSkill: {
        instructions: 'SKILL.md',
        packages: ['conversation-proof'],
        capabilities: [
          {
            module: 'skill:conversation-proof',
            entry: 'provider.mjs',
            contract: 'provider.d.ts',
          },
        ],
      },
    })
  )
  await writeFile(join(source, 'index.mjs'), 'export const value = 42;')
  await writeFile(join(source, 'SKILL.md'), instructions)
  await writeFile(
    join(source, 'feature.json'),
    JSON.stringify({
      schemaVersion: 1,
      id: 'conversation-proof',
      name: 'Conversation proof',
      description: 'Proves on-demand activation and capability authorization.',
      version: '1.0.0',
      instructions: 'SKILL.md',
    })
  )
  await writeFile(
    join(source, 'provider.mjs'),
    'export function identity(){return {cwd:process.cwd(),pid:process.pid}}'
  )
  await writeFile(
    join(source, 'provider.d.ts'),
    '/** @OperationEffect none */ export function identity(): {cwd:string;pid:number};'
  )
  const skills = createSkillRegistry({
    directory: store,
    nodeVersion: process.versions.node,
    builtins: [
      ...builtinSkillDirectories().filter((directory) => basename(directory) === 'browser'),
      ...['problem-feedback', 'project', 'office', 'computeruse'].map((id) =>
        join(root, 'resources/skills', id)
      ),
    ],
    packages: [],
    lock: createExclusiveSqliteLock(() => new DatabaseSync(join(store, 'lock.sqlite'))),
    installer: {
      install: async () =>
        assert.fail('This self-contained Skill needs no dependency installation'),
    },
  })
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      if (call === 1) {
        yield {
          type: 'text',
          text: execute(
            input,
            `
              import assert from 'node:assert/strict';
              import {list,load} from 'velaros:features';
              let imported=false;
              try { await import('conversation-proof'); imported=true } catch {}
              assert.equal(imported,false,'Dependencies must stay unloaded until activation');
              assert.equal((await list()).find(feature=>feature.id==='conversation-proof').installed,true);
              const [first,second]=await Promise.all([load({id:'conversation-proof'}),load({id:'conversation-proof'})]);
              assert.equal(first.instructions,${JSON.stringify(instructions)});
              assert.deepEqual(first,second);
              console.log('ON-DEMAND-SKILL-LOADED');
            `
          ),
        }
        yield { type: 'finish', reason: 'stop' }
        return
      }
      if (call === 3) {
        await writeFile(join(source, 'SKILL.md'), `${instructions}\nUpdated installation.`)
        await f.options.features.install({ path: source, requestId: crypto.randomUUID() })
        const current = (await f.options.features.catalog()).find(
          (feature) => feature.id === 'conversation-proof'
        )
        assert(current?.generation)
        assert.notEqual(current.generation, installed.generation)
        yield {
          type: 'text',
          text: execute(
            input,
            `
              import assert from 'node:assert/strict';
              import {writeFile} from 'node:fs/promises';
              import {identity} from 'skill:conversation-proof';
              await assert.rejects(identity(),error=>error.code==='CONFLICT');
              await writeFile('skill-denied.json',JSON.stringify({denied:true}));
              console.log('STALE-SKILL-GRANT-DENIED');
            `
          ),
        }
        yield { type: 'finish', reason: 'stop' }
        return
      }
      const code = `
      import {readFile,writeFile} from 'node:fs/promises'; import {join} from 'node:path';

      const catalog=JSON.parse(await readFile(join(process.env.VELAROS_HOST_DIR,'index.json'),'utf8'));
      const management=await import('velaros:features');
      const {value}=await import('conversation-proof');
      const loaded=await management.load({id:'conversation-proof'});
      const document=loaded.instructions;
      const skill=catalog.skills.find(item=>item.name==='conversation-proof');
      if(!(await management.guide()).includes('feature.json')) throw Error('guide missing');
      const available=catalog.capabilities.some(item=>item.module==='skill:conversation-proof');
      const identity=await (await import('skill:conversation-proof')).identity();
      await writeFile('skill-proof.json',JSON.stringify({value,document,available,identity,grants:skill.capabilities}));
    `
      yield {
        type: 'text',
        text: call === 2 ? execute(input, code) : done(input, 'Skill verified'),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    { fixtureRegistry: skills }
  )
  await f.options.features.install({ path: source, requestId: crypto.randomUUID() })
  const installed = (await skills.list()).find(
    (record) => record.manifest.name === 'conversation-proof'
  )
  assert(installed)
  t.after(() => rm(directory, { recursive: true, force: true }))
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace, '验证按需加载的能力与授权'))
  await run.accepted
  await run.completed
  assert(
    (await readdir(f.workspace)).includes('skill-proof.json'),
    JSON.stringify(
      f.events
        .filter((event) => event.kind === 'conversation-script')
        .map((event) => event.payload.error)
    )
  )
  const first = JSON.parse(await readFile(join(f.workspace, 'skill-proof.json'), 'utf8'))
  assert.equal(first.value, 42)
  assert.equal(first.document, instructions)
  assert.equal(first.identity.cwd, f.workspace)
  assert.notEqual(first.identity.pid, process.pid)
  assert.equal(first.available, true)
  assert.deepEqual(first.grants, ['skill:conversation-proof'])
  assert(
    !f.frames[0].instructions.includes(instructions),
    'Skill body stays out of resident instructions'
  )
  const calls = f.events
    .filter((event) => event.kind === 'conversation-script')
    .flatMap((event) => event.payload.calls)
  assert(
    calls.some(
      (call) =>
        call.moduleId === 'skill:conversation-proof' &&
        call.operation === 'identity' &&
        call.status === 'succeeded'
    )
  )
  assert(
    (await readdir(f.workspace)).includes('skill-denied.json'),
    JSON.stringify(f.events.filter((event) => event.kind === 'conversation-script').at(-1))
  )
  assert.deepEqual(JSON.parse(await readFile(join(f.workspace, 'skill-denied.json'), 'utf8')), {
    denied: true,
  })
  assert.match(JSON.stringify(f.frames), /ON-DEMAND-SKILL-LOADED/u)
  assert.match(JSON.stringify(f.frames), /STALE-SKILL-GRANT-DENIED/u)
  assert.equal(f.frames.length, 4)
  assert.equal(f.events.at(-1).payload.kind, 'done')
  await f.runtime.close()
  assert.deepEqual(await readdir(join(store, 'leases')), [])
})

test('Agent feedback Skill collects diagnostics, awaits confirmation and returns the submission receipt', {
  timeout: 30000,
}, async (t) => {
  const uploads = []
  const feedback = new AgentFeedbackService(
    {
      submitFeedback: async (input) => {
        uploads.push(input)
        return { id: 'fixture-feedback' }
      },
    },
    {
      appVersion: '1.0.0',
      logs: {
        read: async () => [
          {
            path: 'logs/main.log',
            content: 'Authorization: Bearer private-token',
          },
        ],
      },
    }
  )
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(
                input,
                `
      import {load} from 'velaros:features';
      import {submit} from 'velaros:feedback';
      import {writeFile} from 'node:fs/promises';
      const skill = await load({id:'@velaros-ai/skill-problem-feedback'});
      if(!skill.instructions.includes('velaros:feedback')) throw Error('feedback guidance missing');
      const receipt = await submit({message:'Settings crash for user@example.com'});
      await writeFile('feedback-receipt.json',JSON.stringify(receipt));
    `
              )
            : done(input, 'Feedback receipt received'),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    { feedback, fixtureCapabilities: ['@velaros-ai/skill-problem-feedback'] }
  )
  const installed = (await f.options.features.runtime.list()).find(
    (skill) => skill.manifest.name === '@velaros-ai/skill-problem-feedback'
  )
  assert.equal(installed.builtin, true)
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace, 'Report this VelarOS issue'))
  await run.accepted
  await until(
    async () => (await port.pending('confirmation')).available || !(await port.status()).running
  )
  const pending = await port.pending('confirmation')
  assert.equal(pending.available, true, JSON.stringify(f.events.slice(-5)))
  assert.equal(uploads.length, 0)
  assert.doesNotMatch(JSON.stringify(pending.interaction), /private-token|user@example.com/)
  await port.answer(pending.interaction.confirmationId, { approved: true })
  await run.completed
  assert.equal(uploads.length, 1)
  assert.deepEqual(JSON.parse(await readFile(join(f.workspace, 'feedback-receipt.json'), 'utf8')), {
    submitted: true,
    id: 'fixture-feedback',
  })
  assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-5)))
  assert(
    f.events
      .filter((event) => event.kind === 'conversation-script')
      .flatMap((event) => event.payload.calls)
      .some(
        (call) =>
          call.moduleId === 'velaros:feedback' &&
          call.operation === 'submit' &&
          call.status === 'succeeded'
      )
  )
})

const appWindow = {
  pid: 22,
  window_id: 17,
  app_name: 'Safari',
  title: 'page',
  z_index: 1,
  bounds: { x: -400, y: 50, width: 400, height: 300 },
}
const desktop = { kind: 'desktop', display_id: 'primary' }
const appTarget = { kind: 'window', pid: 22, window_id: 17 }
const allowComputer = async () => ({ approved: true, userConfirmed: true })
function fakeCua(send = assert.fail, windows = () => [appWindow], close = async () => {}) {
  return () => ({
    close,
    async call(name, input, signal) {
      signal.throwIfAborted()
      if (name === 'list_windows') return { data: { windows: windows() }, images: [] }
      if (name === 'get_desktop_state')
        return {
          data: { screenshot_width: 1600, screenshot_height: 800 },
          images: [{ mediaType: 'image/png', data: 'AA==' }],
        }
      if (name === 'get_window_state')
        return {
          data: {
            pid: input.pid,
            window_id: input.window_id,
            processId: input.pid,
            extra_from_driver: true,
            screenshot_width: 800,
            screenshot_height: 600,
            screenshot_frame_valid: true,
            elements: [
              {
                element_token: 'ax:1',
                label: 'field',
                role: 'AXTextField',
                frame: { x: -360, y: 120, w: 40, h: 20 },
              },
            ],
          },
          images:
            input.include_screenshot === false ? [] : [{ mediaType: 'image/png', data: 'AA==' }],
        }
      return { data: (await send(name, input)) ?? { effect: 'unverifiable' }, images: [] }
    },
  })
}
function indicator() {
  return { ready: Promise.resolve(), point: async () => {}, close: () => {} }
}
function openComputer(
  controls,
  id = 'a',
  approve = allowComputer,
  signal = new AbortController().signal
) {
  const run = controls.open(id, signal, 'zh-CN', approve)
  const call = (name, input = {}) => run.port.call(name, input, signal)
  return {
    call,
    close: run.close,
    observe: (w = appWindow) => call('get_window_state', { pid: w.pid, window_id: w.window_id }),
  }
}

test('Computer Use passes native screenshot coordinates, scopes tokens and clips feedback', async () => {
  const effects = [],
    paints = []
  const cover = { ...appWindow, pid: 11, window_id: 42, z_index: 2 }
  let windows = [cover, appWindow]
  const run = openComputer(
    new ComputerControl(
      fakeCua(
        (name, input) => {
          effects.push([name, input])
        },
        () => windows
      ),
      () => ({ ...indicator(), point: async (p) => paints.push(p) })
    )
  )
  const at = { target: appTarget, x: 120, y: 160 }
  await assert.rejects(run.call('click', at), { code: 'CONFLICT' })
  const state = await run.observe()
  assert.equal(state.data.processId, 22)
  assert.equal(state.images.length, 1)
  await run.call('click', at)
  assert.deepEqual(effects[0], ['click', { ...at, delivery_mode: 'background' }])
  assert.equal(paints.at(-1).x, -340)
  assert.equal(paints.at(-1).clip, null)
  await assert.rejects(run.call('click', at), { code: 'CONFLICT' })
  windows = [{ ...cover, bounds: { x: -335, y: 50, width: 100, height: 300 } }, appWindow]
  await run.observe()
  await assert.rejects(run.call('click', { element_token: 'another' }), { code: 'CONFLICT' })
  await assert.rejects(run.call('click', { element_token: 'ax:1', target: desktop }), {
    code: 'VALIDATION',
  })
  await assert.rejects(run.call('click', { ...at, x: 800 }), { code: 'CONFLICT' })
  await assert.rejects(
    run.call('drag', { target: appTarget, from_x: 100, from_y: 20, to_x: 801, to_y: 10 }),
    { code: 'CONFLICT' }
  )
  await run.call('click', { element_token: 'ax:1' })
  assert.deepEqual(paints.at(-1).clip, { ...appWindow.bounds, width: 65 })
  await run.observe()
  windows = [{ ...appWindow, bounds: { ...appWindow.bounds, x: 20 } }]
  await assert.rejects(run.call('click', at), { code: 'CONFLICT' })
  assert.equal(effects.length, 2)
  await run.close()
})

test('Computer Use discards mismatched screenshot coordinates and retains usable control tokens', async () => {
  const sent = []
  const driver = fakeCua((name) => {
    sent.push(name)
  })()
  const controls = new ComputerControl(
    () => ({
      ...driver,
      async call(...args) {
        const result = await driver.call(...args)
        if (args[0] === 'get_window_state') {
          result.data.window_bounds = { ...appWindow.bounds, x: 55 }
          result.data.elements[0].frame = null
        }
        return result
      },
    }),
    indicator
  )
  const run = openComputer(controls)
  await run.observe()
  await assert.rejects(run.call('click', { target: appTarget, x: 15, y: 12 }), { code: 'CONFLICT' })
  await run.call('set_value', { element_token: 'ax:1', value: 'test' })
  assert.deepEqual(sent, ['set_value'])
  await run.close()
})

test('Computer Use window typing and shortcuts stay in the background even on refusal', async () => {
  const sent = []
  const run = openComputer(
    new ComputerControl(
      fakeCua((name, args) => {
        sent.push([name, args])
        if (name === 'hotkey') throw new Error('background_unavailable')
      }),
      indicator
    )
  )
  await run.observe()
  const result = await run.call('type_text', { element_token: 'ax:1', text: '测试' })
  assert.equal(result.data.effect, 'unverifiable')
  await assert.rejects(run.call('press_key', { target: appTarget, key: 'enter' }), {
    code: 'CONFLICT',
  })
  await run.observe()
  await assert.rejects(run.call('press_key', { target: desktop, key: 'enter' }), {
    code: 'CONFLICT',
  })
  await run.call('press_key', { target: appTarget, key: 'tab' })
  await run.observe()
  await assert.rejects(
    run.call('hotkey', { target: appTarget, keys: ['cmd', 'a'] }),
    /background_unavailable/
  )
  assert.deepEqual(
    sent.map(([name, args]) => [name, args.delivery_mode]),
    [
      ['type_text', 'background'],
      ['press_key', 'background'],
      ['hotkey', 'background'],
    ]
  )
  assert.equal(sent[0][1].literal, true)
  await assert.rejects(run.call('run_script'), { code: 'VALIDATION' })
  await run.close()
})

test('Computer Use shares explicit approval only in one conversation and never remembers automatic approval', async () => {
  let asks = 0,
    opened = 0
  const controls = new ComputerControl(() => {
    opened++
    return fakeCua(() => {})()
  }, indicator)
  const ask = async () => {
    asks++
    return allowComputer()
  }
  const a = openComputer(controls, 'a', ask)
  await Promise.all([a.call('list_windows'), a.observe()])
  await a.call('click', { element_token: 'ax:1' })
  await a.call('get_desktop_state')
  await a.call('press_key', { target: desktop, key: 'tab' })
  await a.close()
  const next = openComputer(controls, 'a', ask)
  await next.call('list_windows')
  await next.close()
  assert.equal(asks, 1)
  const deny = async () => {
    asks++
    return { approved: false }
  }
  const b = openComputer(controls, 'b', deny)
  await assert.rejects(b.call('list_windows'), { code: 'PERMISSION' })
  await assert.rejects(b.call('get_desktop_state'), { code: 'PERMISSION' })
  await b.close()
  assert.equal(opened, 2)
  controls.forgetSession('a')
  const auto = openComputer(controls, 'a', async () => ({ approved: true, userConfirmed: false }))
  await auto.call('list_windows')
  await auto.close()
  const again = openComputer(controls, 'a', deny)
  await assert.rejects(again.call('list_windows'), { code: 'PERMISSION' })
  await again.close()
  assert.equal(asks, 3)
})

test('Computer Use locks applications independently and drains the driver before releasing exclusive desktop control', async () => {
  const windows = [
    appWindow,
    { ...appWindow, window_id: 18 },
    { ...appWindow, pid: 33, window_id: 19 },
    { ...appWindow, pid: 44, window_id: 20, app_name: 'Notes' },
  ]
  const labels = [],
    sent = []
  const draining = Promise.withResolvers(),
    finish = Promise.withResolvers()
  let opens = 0,
    connections = 0
  const controls = new ComputerControl(
    () =>
      fakeCua(
        (name, input) => {
          sent.push(input.delivery_mode)
        },
        () => windows,
        ++connections === 1
          ? async () => {
              draining.resolve()
              await finish.promise
            }
          : undefined
      )(),
    () => {
      opens++
      return { ...indicator(), point: async (_, apps) => labels.push(apps) }
    }
  )
  const a = openComputer(controls),
    b = openComputer(controls, 'b')
  async function press(run, index) {
    const { pid, window_id } = windows[index]
    await run.observe(windows[index])
    await run.call('press_key', { key: 'tab', target: { kind: 'window', pid, window_id } })
  }
  const real = async (run) => {
    await run.call('get_desktop_state')
    await run.call('click', { target: desktop, x: 3, y: 4 })
  }
  await press(a, 0)
  await assert.rejects(press(b, 1), { code: 'UNAVAILABLE' })
  await assert.rejects(press(b, 2), { code: 'UNAVAILABLE' })
  await assert.rejects(real(b), { code: 'UNAVAILABLE' })
  await press(b, 3)
  assert.deepEqual(labels.at(-1), ['Safari', 'Notes'])
  assert.equal(opens, 1)
  await assert.rejects(real(a), { code: 'UNAVAILABLE' })
  await b.close()
  await real(a)
  assert.deepEqual(labels.at(-1), [])
  const c = openComputer(controls, 'c')
  await assert.rejects(press(c, 3), { code: 'UNAVAILABLE' })
  const closing = a.close()
  await draining.promise
  await assert.rejects(real(c), { code: 'UNAVAILABLE' })
  finish.resolve()
  await closing
  await press(c, 3)
  await c.close()
  assert.deepEqual(sent, ['background', 'background', 'foreground', 'background'])
})

test('Computer Use pauses, resumes and allows Esc to cancel pending operations', {
  timeout: 5000,
}, async () => {
  let pause, escape
  const sent = []
  const controls = new ComputerControl(
    fakeCua((name) => {
      sent.push(name)
    }),
    (_locale, stop, toggle) => {
      pause = toggle
      escape = stop
      return indicator()
    }
  )
  const run = openComputer(controls)
  await run.observe()
  await run.call('click', { element_token: 'ax:1' })
  await run.observe()
  pause(true)
  const waiting = run.call('press_key', { key: 'tab', target: appTarget })
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(sent, ['click'])
  pause(false)
  await waiting
  assert.deepEqual(sent, ['click', 'press_key'])
  pause(true)
  const pending = run.observe()
  escape()
  await assert.rejects(pending, { code: 'CANCELLED' })
  await assert.rejects(run.call('get_desktop_state'), { code: 'CANCELLED' })
  await run.close()
})

test('Computer Use cancels input on overlay failure, Esc or abort during paint', async () => {
  for (const mode of ['startup', 'escape', 'abort']) {
    const controller = new AbortController()
    const run = openComputer(
      new ComputerControl(fakeCua(), (_locale, stop) => ({
        ...indicator(),
        ready: mode === 'startup' ? Promise.reject(new Error('shortcut')) : Promise.resolve(),
        point: async () => (mode === 'escape' ? stop() : controller.abort()),
      })),
      'a',
      allowComputer,
      controller.signal
    )
    await run.observe()
    await assert.rejects(
      run.call('click', { element_token: 'ax:1' }),
      mode === 'startup' ? /shortcut/ : mode === 'escape' ? /Esc/ : { name: 'AbortError' }
    )
    await run.close()
  }
})

test('Desktop forwards a registered script from the host to discovery and real Node', {
  timeout: 30_000,
}, async (t) => {
  const f = await fixture(
    t,
    async function* (frame, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(
                frame,
                `import { value } from './scripts/desktop-proof.js'; console.log(value());`
              )
            : done(frame),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      scripts: [
        {
          name: 'desktop-proof.js',
          content: 'export function value() { return "REGISTERED-DESKTOP-OK" }',
          preload: true,
        },
      ],
    }
  )
  const run = f.runtime.resolve('session').submit(request(f.workspace, 'verify registered script'))
  await run.completed
  assert.match(JSON.stringify(f.frames[0]), /desktop-proof\.js/u)
  assert.match(JSON.stringify(f.frames.at(-1)), /REGISTERED-DESKTOP-OK/u)
  assert.equal(f.events.at(-1).payload.kind, 'done')
})

test('Computer Use names the background app even when covered and labels real input separately', () => {
  assert.equal(computerStatusText('zh-CN', ['Safari']), 'VelarOS 正在操作 Safari')
  assert.equal(computerStatusText('zh-CN', ['']), 'VelarOS 正在操作 目标应用')
  assert.equal(computerStatusText('zh-CN', []), 'VelarOS 正在操作电脑')
  assert.equal(computerStatusText('en-US', ['Calculator']), 'VelarOS is controlling Calculator')
})

test('Computer Use entry guidance reaches main and worker prompts without preloading the skill', {
  timeout: 30000,
}, async (t) => {
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(
                input,
                `
          import {start,wait} from 'velaros:agents'
          const child=await start({task:'核对可用工具，不执行操作',profile:'worker'})
          await wait({id:child.id})
        `
              )
            : done(input),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      fixtureCapabilities: [],
      computer: new ComputerControl(assert.fail, assert.fail),
    }
  )
  const run = f.runtime.resolve('session').submit(request(f.workspace, '检查桌面操作入口'))
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done')
  assert.ok(f.frames.length >= 3)
  for (const frame of f.frames.slice(0, 2)) {
    const stable = frame.compiledPrompt
    const live = frame.dynamic.text
    assert.doesNotMatch(frame.instructions, /# Cua 桌面操作/)
    assert.doesNotMatch(stable + live, /velaros:computer|screenshotWindow|typeText\(/)
    assert.ok(stable.includes("import * as cua from 'velaros:cua'"))
    assert.ok(live.includes("target={kind:'window',pid,window_id}"))
    assert.ok(live.includes("target={kind:'desktop',display_id:'primary'}"))
    assert.ok(live.includes('type_text({element_token,text})'))
    assert.ok(live.includes('click({target,x,y})'))
    assert.ok(live.includes('get_window_state({pid,window_id})'))
    assert.ok(live.includes('Esc'))
    const modules = Object.values(workflow(frame))
      .flatMap(({ capabilities }) => capabilities)
      .filter(({ module }) => module === 'velaros:cua')
    assert.equal(modules.length, 1)
    assert.equal(modules[0].operations.list_windows.routes.length, 1)
  }
})

test('Computer Use approvals go through the Platform confirmation card', {
  timeout: 30000,
}, async (t) => {
  const native = []
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(
                input,
                `import {type_text,get_window_state} from 'velaros:cua'; await get_window_state({pid:22,window_id:17,include_screenshot:false}); await type_text({element_token:'ax:1',text:'native-proof'}); console.log('TOKEN-INPUT-PROOF');`
              )
            : done(input),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      fixtureCapabilities: ['@velaros-ai/skill-computeruse'],
      computer: new ComputerControl(
        fakeCua((name, input) => {
          assert.equal(name, 'type_text')
          native.push(input.text)
        }),
        () => ({ ready: Promise.resolve(), point: async () => {}, close: () => {} })
      ),
    }
  )
  const port = f.runtime.resolve('session')
  const run = port.submit({ ...request(f.workspace), locale: 'zh-CN' })
  await run.accepted
  await until(
    async () => (await port.pending('confirmation')).available || !(await port.status()).running
  )
  const pending = await port.pending('confirmation')
  assert.equal(pending.available, true, JSON.stringify(f.events.slice(-6)))
  assert.equal(pending.interaction.cardKind, 'confirm')
  assert.match(pending.interaction.message, /本会话.*操作电脑.*真实鼠标和键盘/s)
  await port.answer(pending.interaction.confirmationId, { approved: true })
  await run.completed
  assert.deepEqual(native, ['native-proof'])
  assert.match(JSON.stringify(f.frames.at(-1)), /TOKEN-INPUT-PROOF/)
  assert.equal(f.events.at(-1).payload.kind, 'done')
})

// 介质构建只执行一次并独立计时。每个会话仍走正式安装、授权与回收链路。
describe('Desktop Python', {
  skip: !!electronCase || process.env.VELAROS_OFFLINE_BUILD !== '1',
}, () => {
  let pythonCatalog
  before(async () => {
    pythonCatalog = process.env.VELAROS_TEST_OFFICIAL_ARCHIVES
      ? join(process.env.VELAROS_TEST_OFFICIAL_ARCHIVES, '../plugins')
      : await officialArchiveCatalog(root, join(build, 'python-media'), ['computeruse'])
  })
  async function pythonFixture(t, generate, options = {}) {
    const states = new Map()
    const f = await fixture(t, generate, {
      fixtureBuiltinIds: ['project'],
      fixtureCatalogRoot: pythonCatalog,
      fixtureActivation: {
        profile: 'lite',
        enabled: (id, fallback) => states.get(id) ?? fallback,
        setEnabled: (id, value) => states.set(id, value),
      },
      ...options,
    })
    await f.options.features.initialize()
    for (const id of options.computer ? ['computeruse'] : [])
      await f.options.features.install({ requestId: 'fixture-' + id, distributionId: id })
    return f
  }

  test('本机 Python 可直接处理文件，不假设第三方库已安装', { timeout: 120000 }, async (t) => {
    const f = await pythonFixture(t, async function* (input, _signal, call) {
      const code =
        call === 1
          ? `${marker(input)} execute({"language":"python"})\nfrom pathlib import Path\nPath('proof.txt').write_text(str(6 * 7))\n${marker(input)}\n`
          : done(input)
      yield { type: 'text', text: code }
      yield { type: 'finish', reason: 'stop' }
    })
    const run = f.runtime.resolve('session').submit(request(f.workspace))
    await run.accepted
    await run.completed
    const env = JSON.parse(f.frames[0].materials[0].text).partitions.runtime.environment
    assert.equal(env.pythonPackages, undefined)
    if (env.python === 'available')
      assert.equal(await readFile(join(f.workspace, 'proof.txt'), 'utf8'), '42')
    else await assert.rejects(readFile(join(f.workspace, 'proof.txt')), { code: 'ENOENT' })
  })

  test('Python computer goes through Desktop confirmation and passes the result to Node', {
    timeout: 120000,
  }, async (t) => {
    const native = []
    const f = await pythonFixture(
      t,
      async function* (input, _signal, call) {
        const options = {
          language: 'python',
          pipe: [
            {
              language: 'node',
              code: "import {readFileSync} from 'node:fs'; console.log('receipt-'+readFileSync(0,'utf8').trim())",
            },
          ],
        }
        yield {
          type: 'text',
          text:
            call === 1
              ? `${marker(input)} execute(${JSON.stringify(options)})
from velaros import computer
computer.get_window_state(pid=22, window_id=17, include_screenshot=False)
computer.type_text(element_token="ax:1", text="python-proof")
print("synthetic-window")
${marker(input)}
`
              : done(input),
        }
        yield { type: 'finish', reason: 'stop' }
      },
      {
        fixtureCapabilities: ['@velaros-ai/skill-computeruse'],
        computer: new ComputerControl(
          fakeCua((name, input) => {
            assert.equal(name, 'type_text')
            native.push(input.text)
          }),
          () => ({ ready: Promise.resolve(), point: async () => {}, close: () => {} })
        ),
      }
    )
    const port = f.runtime.resolve('session')
    const run = port.submit({ ...request(f.workspace), locale: 'zh-CN' })
    await run.accepted
    await until(
      async () => (await port.pending('confirmation')).available || !(await port.status()).running
    )
    const pending = await port.pending('confirmation')
    assert.equal(pending.available, true, JSON.stringify(f.frames.at(-1).materials).slice(-4500))
    assert.deepEqual(native, [])
    await port.answer(pending.interaction.confirmationId, { approved: true })
    await run.completed
    assert.deepEqual(native, ['python-proof'])
    assert.match(JSON.stringify(f.frames.at(-1)), /receipt-synthetic-window/)
    assert.match(f.frames[0].instructions, /from velaros import computer/)
    assert.equal(JSON.parse(f.frames[0].dynamic.text).runtime.environment.python, 'available')
    assert.doesNotMatch(f.frames[0].dynamic.text, /pythonPackages/)
  })
})

test('Computer Use connects the model to the packaged Cua Driver', {
  skip: process.env.VELAROS_COMPUTER_TEST_DRIVER !== '1',
  timeout: 30000,
}, async (t) => {
  const command = join(
    root,
    'build/electron/resources/computer-use',
    'computeruse-' + process.platform + '-' + process.arch,
    process.platform === 'win32' ? 'cua-driver.exe' : 'cua-driver'
  )
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(
                input,
                `import {list_windows} from 'velaros:cua';const result=await list_windows({pid:${process.pid}});if(!Array.isArray(result.windows))throw Error('Missing native windows');console.log(['CUA','MCP','PROOF'].join('-'))`
              )
            : done(input),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      fixtureCapabilities: ['@velaros-ai/skill-computeruse'],
      fixtureConfirmationMode: 'never-ask',
      computer: new ComputerControl(() => createCuaDriver(command), assert.fail),
    }
  )
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  await run.completed
  assert.match(JSON.stringify(f.frames.at(-1)), /CUA-MCP-PROOF/)
  assert.equal(f.events.at(-1).payload.kind, 'done')
})

test('Computer Use types with an element token without a confirmation card in full access mode', {
  timeout: 30000,
}, async (t) => {
  const native = []
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(
                input,
                `import {type_text,get_window_state} from 'velaros:cua'; await get_window_state({pid:22,window_id:17,include_screenshot:false}); await type_text({element_token:'ax:1',text:'full-access-proof'}); console.log('TOKEN-INPUT-PROOF');`
              )
            : done(input),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      fixtureCapabilities: ['@velaros-ai/skill-computeruse'],
      fixtureConfirmationMode: 'never-ask',
      computer: new ComputerControl(
        fakeCua((name, input) => {
          assert.equal(name, 'type_text')
          native.push(input.text)
        }),
        () => ({ ready: Promise.resolve(), point: async () => {}, close: () => {} })
      ),
    }
  )
  const port = f.runtime.resolve('session')
  const run = port.submit({ ...request(f.workspace), locale: 'zh-CN' })
  await run.accepted
  await run.completed
  assert.deepEqual(native, ['full-access-proof'])
  assert.equal(
    f.events.some((event) => event.payload?.kind === 'awaiting-confirmation'),
    false,
    JSON.stringify(f.events.slice(-6))
  )
  assert.match(JSON.stringify(f.frames.at(-1)), /TOKEN-INPUT-PROOF/)
  assert.equal(f.events.at(-1).payload.kind, 'done')
})

test('Desktop official Office and Computer Use follow Person capabilities and lazy skill lookup', {
  timeout: 30000,
  skip: !process.env.VELAROS_TEST_OFFICIAL_ARCHIVES,
}, async (t) => {
  if (!electronCase) return runOfficeCase(build, import.meta.filename, t.name)
  const official = ['office', 'computeruse']
  const media = await mkdtemp(join(build, 'official-'))
  const catalog = await officialArchiveCatalog(root, media, official)
  const typed = []
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(
                input,
                `
        import assert from 'node:assert/strict';
        import {readFile,writeFile} from 'node:fs/promises';
        import {join} from 'node:path';
        const catalog=JSON.parse(await readFile(join(process.env.VELAROS_HOST_DIR,'index.json'),'utf8'));
        const available = catalog.capabilities.map((item)=>item.module);
        if(!available.includes('velaros:office') || !available.includes('velaros:cua') || available.includes('velaros:computer')) throw Error('Person capabilities did not reach the host');
        assert(!available.includes('velaros:markitdown'));
        const {load}=await import('velaros:features');
        const guides=await Promise.all(['@velaros-ai/skill-office','@velaros-ai/skill-computeruse'].map(id=>load({id})));
        if(!guides.every(item=>item.instructions)) throw Error('skill instructions unavailable');
        assert.ok(guides[1].instructions.includes("import * as cua from 'velaros:cua'"));
        assert.ok(guides[1].instructions.includes('cua.get_window_state({pid,window_id})'));
        const {createWord,preview}=await import('velaros:office');
        const written=await createWord({outputPath:'plugin-report.docx',content:'# Plugin proof'});
        const checked=await preview({inputPath:written.path});
        if(checked.kind!=='docx') throw Error('office preview failed');
        const {list_windows,get_window_state,set_value}=await import('velaros:cua');
        const {windows}=await list_windows({});
        const {pid,window_id}=windows[0];
        const state=await get_window_state({pid,window_id,include_screenshot:false});
        assert.equal(state.processId,pid);
        assert.equal(state.extra_from_driver,true);
        await set_value({element_token:state.elements[0].element_token,value:'person-capability-proof'});
        console.log('OFFICIAL-SKILL-PROOF');
      `
              )
            : done(input),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      fixtureBuiltinIds: ['project'],
      fixtureCatalogRoot: catalog,
      fixtureCapabilities: ['@velaros-ai/skill-office', '@velaros-ai/skill-computeruse'],
      fixtureConfirmationMode: 'never-ask',
      locateMarkItDown: () => null,
      computer: new ComputerControl(
        fakeCua((name, input) => {
          assert.equal(name, 'set_value')
          typed.push(input.value)
        }),
        () => {
          typed.push('visible')
          return {
            ready: Promise.resolve(),
            point: async () => {},
            close: () => typed.push('closed'),
          }
        }
      ),
    }
  )
  await f.options.features.initialize()
  for (const id of official)
    await f.options.features.install({ requestId: `install-${id}`, distributionId: id })
  const run = f.runtime.resolve('session').submit(request(undefined, 'Verify Person capabilities'))
  await run.accepted
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-6)))
  assert.deepEqual(
    typed,
    ['visible', 'person-capability-proof', 'closed'],
    JSON.stringify(f.events.filter((event) => event.kind === 'conversation-script'))
  )
  assert.match(JSON.stringify(f.frames[1]), /OFFICIAL-SKILL-PROOF/u)
  assert.doesNotMatch(f.frames[0].instructions, /# Cua 桌面操作/u)
  assert.doesNotMatch(f.frames[0].instructions, /velaros:computer|screenshotWindow|typeText\(/)
})

test('Desktop project routing edits and undoes a sibling root without changing cwd', {
  timeout: 30000,
}, async (t) => {
  const f = await fixture(t, async function* (input, _signal, call) {
    yield {
      type: 'text',
      text:
        call === 1
          ? execute(
              input,
              `
      import assert from 'node:assert/strict';
      import {mkdir,readFile,writeFile} from 'node:fs/promises';
      import {dirname,join} from 'node:path';
      import {commit, undo} from 'velaros:project';
      const cwd=process.cwd();
      const projectRoot=join(dirname(cwd),'sibling');
      const same=await commit({projectRoot:cwd,changes:[{path:'same.txt',after:'x',before:null}]});
      assert.equal(await readFile(join(cwd,'same.txt'),'utf8'),'x');
      await undo({changeRef:same.changeRef});
      await assert.rejects(readFile(join(cwd,'same.txt')));
      await assert.rejects(commit({projectRoot:dirname(cwd),changes:[{path:'blocked.txt',after:'x',before:null}]}));
      await mkdir(projectRoot);
      await writeFile(join(projectRoot,'proof.txt'),'before');
      const result=await commit({projectRoot,changes:[{path:'proof.txt',after:'after',before:'before'}]});
      assert.equal(await readFile(join(projectRoot,'proof.txt'),'utf8'),'after');
      await assert.rejects(undo({changeRef:result.changeRef}));
      assert.equal(await readFile(join(projectRoot,'proof.txt'),'utf8'),'after');
      await undo({projectRoot,changeRef:result.changeRef});
      assert.equal(await readFile(join(projectRoot,'proof.txt'),'utf8'),'before');
      await assert.rejects(commit({projectRoot,changes:[{path:'../escape.txt',after:'escape',before:null}]}));
      assert.equal(process.cwd(),cwd);
      console.log('CROSS-PROJECT-PASS');
    `
            )
          : done(input),
    }
    yield { type: 'finish', reason: 'stop' }
  })
  const run = f.runtime
    .resolve('session')
    .submit(request(f.workspace, 'Verify sibling project transactions'))
  await run.accepted
  await run.completed
  assert.ok(
    JSON.stringify(f.frames[1]).includes('CROSS-PROJECT-PASS'),
    JSON.stringify(f.events.slice(-8))
  )
  assert.equal(f.events.at(-1).payload.kind, 'done')
})

test('Desktop live debug requests open while the model is streaming and follow their original dispatch', {
  timeout: 30000,
}, async (t) => {
  const entered = Promise.withResolvers()
  const finish = Promise.withResolvers()
  const f = await fixture(t, async function* (frame) {
    entered.resolve(frame)
    await finish.promise
    yield { type: 'text', text: done(frame, 'Live reply') }
    yield { type: 'finish', reason: 'stop' }
  })
  const run = f.runtime
    .resolve('session')
    .submit({ ...request(f.workspace, 'live-proof'), captureDebugRequest: true })
  await run.accepted
  const frame = await entered.promise
  let sequence
  try {
    const summary = await f.runtime.debugTrace('session', { recentBefore: 0 })
    sequence = summary.turns.at(-1).sequence
    assert.equal(summary.auxiliary, undefined)
    assert.equal(summary.turns.at(-1).detail.rawRequest, undefined)
    const live = await f.runtime.debugTrace('session', { detailSequence: sequence })
    const detail = live.turns[0].detail
    assert.equal(JSON.parse(detail.rawRequest).system, frame.instructions)
    assert.match(detail.rawRequest, /live-proof/)
    assert.equal(detail.response, '')
    assert.deepEqual(live.turns[0].gaps, [])
  } finally {
    finish.resolve()
  }
  await run.completed
  const final = await f.runtime.debugTrace('session', { detailSequence: sequence })
  assert.match(final.turns[0].detail.response, /Live reply/)
  assert.match(final.turns[0].detail.rawRequest, /live-proof/)
  const stats = await f.runtime.debugTrace('session', { auxiliaryOnly: true })
  assert.deepEqual(stats.turns, [])
  assert.notEqual(stats.auxiliary, undefined)
})

test('Desktop historical instruction manifest is bound to the persisted request', {
  timeout: 30000,
}, async (t) => {
  const f = await fixture(t, async function* (frame) {
    yield { type: 'text', text: done(frame, 'Manifest proof') }
    yield { type: 'finish', reason: 'stop' }
  })
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  await run.completed
  const summary = await f.runtime.debugTrace('session')
  assert.ok(summary.turns.length > 0)
  const detail = await f.runtime.debugTrace('session', {
    detailSequence: summary.turns[0].sequence,
  })
  assert.equal(detail.turns[0].detail.rawRequest, undefined)
  const manifest = detail.turns[0].detail.instructionManifest
  assert.ok(manifest, 'persisted request must resolve its own instruction manifest')
  assert.ok(JSON.parse(manifest))
  await f.runtime.close()
  const reopened = createConversationRuntime(f.options)
  t.after(() => reopened.close())
  const restored = await reopened.debugTrace('session', {
    detailSequence: summary.turns[0].sequence,
  })
  assert.equal(restored.turns[0].detail.instructionManifest, manifest)
})

test('Desktop parent reply reaches the next child request once and projects incoming text', {
  timeout: 30000,
}, async (t) => {
  const marker = 'parent-reply-unique-7391'
  let childRequests = 0
  const f = await fixture(t, async function* (frame, _signal, call) {
    let text
    if (call === 1)
      text = execute(
        frame,
        `
      import {start,wait,reply} from 'velaros:agents';
      const job = await start({task:'Controlled communication child'});
      const waiting = await wait({id:job.id});
      if (waiting.status !== 'waiting') throw new Error(JSON.stringify(waiting));
      await reply({id:job.id, requestId:waiting.pending[0].id, value:{text:'${marker}'}});
      console.log(await wait({id:job.id}));
    `
      )
    else if (call === 2)
      text = execute(
        frame,
        "import {ask} from 'velaros:interaction'; console.log(await ask({message:'child-question-unique-7391'}));"
      )
    else if (frame.cacheKey === f.frames[1].cacheKey) {
      assert(JSON.stringify(frame).includes(marker), 'next child model request must contain reply')
      childRequests++
      text = done(frame, 'Child received parent reply.')
    } else text = done(frame, 'Parent finished.')
    yield { type: 'text', text }
    yield { type: 'finish', reason: 'stop' }
  })
  const run = f.runtime.resolve('session').submit(request(f.workspace, 'Verify parent reply'))
  await run.accepted
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done')
  assert.ok(JSON.parse(f.frames[1].dynamic.text).runtime.environment.parentTask)
  assert.notEqual(f.frames[1].cacheKey, f.frames[0].cacheKey)
  assert.equal(childRequests, 1)
  const activity =
    f.events.filter((event) => event.kind === 'conversation-agent').at(-1)?.payload.activity ?? []
  const replies = activity.filter((item) =>
    item.payload.id.startsWith('conversation:communication:reply:')
  )
  assert.equal(replies.length, 1, JSON.stringify(activity))
  assert.equal(replies[0].payload.text, marker)
  assert(!activity.some((item) => item.payload.text === 'child-question-unique-7391'))
})

test('Desktop parent send survives real execution and cold trace replay exactly once', {
  timeout: 45000,
}, async (t) => {
  const marker = 'parent-send-formal-6103'
  let childReceived = 0
  let controlOptions
  const f = await fixture(
    t,
    async function* (frame, _signal, call) {
      let text
      if (call === 1)
        text = execute(
          frame,
          `
      import {start,wait,send,reply} from 'velaros:agents';
      const job = await start({task:'Controlled send child'});
      const waiting = await wait({id:job.id});
      if (waiting.status !== 'waiting') throw new Error(JSON.stringify(waiting));
      await send({id:job.id,input:'${marker}'});
      await reply({id:job.id,requestId:waiting.pending[0].id,value:{text:'continue'}});
      console.log(await wait({id:job.id}));
    `
        )
      else if (call === 2)
        text = execute(
          frame,
          "import {ask} from 'velaros:interaction'; console.log(await ask({message:'ready for parent send'}));"
        )
      else if (frame.cacheKey === f.frames[1].cacheKey) {
        assert(JSON.stringify(frame).includes(marker), 'next child model request must contain send')
        childReceived++
        text = done(frame, 'Child consumed send.')
      } else text = done(frame, 'Parent complete.')
      yield { type: 'text', text }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      control: async (options) => {
        controlOptions = options
        return new WorkspaceSession({
          shells: f.shells,
          nodeExecutable: process.execPath,
        }).openControl(options)
      },
    }
  )
  const run = f.runtime.resolve('session').submit(request(f.workspace, 'Verify formal send'))
  await run.accepted
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done')
  assert.ok(JSON.parse(f.frames[1].dynamic.text).runtime.environment.parentTask)
  assert.notEqual(f.frames[1].cacheKey, f.frames[0].cacheKey)
  assert(childReceived > 0, 'a child model request must consume the parent input')
  const live = f.events.filter((e) => e.kind === 'conversation-agent').at(-1).payload
  const sends = (activity) =>
    activity.filter((item) => item.payload.id.startsWith('conversation:communication:send:'))
  assert.equal(sends(live.activity).length, 1)
  assert.equal(sends(live.activity)[0].payload.text, marker)
  assert(sends(live.activity)[0].payload.parentInput.appliedTurnId)
  await f.runtime.close()
  const reopened = createConversationRuntime(f.options)
  t.after(() => reopened.close())
  await reopened.debugTrace('session')
  await reopened.close()
  assert(controlOptions)
  // 独立冷打开持久目录；必须在 fixture 删除目录前释放 SQLite 句柄。
  const coldHandle = await new WorkspaceSession({
    shells: f.shells,
    nodeExecutable: process.execPath,
  }).openControl(controlOptions)
  try {
    const restored = []
    const board = new ConversationAgentBoard((value) => restored.push(value))
    let after = 0
    do {
      const page = await coldHandle.trace({
        after,
        limit: 32,
        fullContent: true,
      })
      for (const turn of page.turns) board.trace(turn, () => null)
      if (page.nextAfter === null) break
      assert(page.nextAfter > after)
      after = page.nextAfter
    } while (after > 0)
    await board.refresh((query) => coldHandle.trace(query))
    const cold = restored.at(-1)
    assert(cold, 'cold parent trace restores the child board')
    assert.deepEqual(sends(cold.activity), sends(live.activity))
    const snapshot = JSON.stringify(cold.activity)
    await board.refresh((query) => coldHandle.trace(query))
    assert.equal(JSON.stringify(restored.at(-1).activity), snapshot)
  } finally {
    await coldHandle.close()
  }
})

test('read-only session ignores changes from another session in the same workspace', async (t) => {
  const f = await fixture(t, async function* (input) {
    await writeFile(join(f.workspace, 'other-session.txt'), 'written by another session')
    yield {
      type: 'text',
      text: done(input, 'No files changed by this session.'),
    }
    yield { type: 'finish', reason: 'stop' }
  })
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done')
  assert(!f.events.some((event) => event.kind === 'conversation-run-changes'))
  const assembly = await readFile(
    join(root, 'src/main/bootstrap/assembly/ConversationAssembly.ts'),
    'utf8'
  )
  assert(
    !assembly.includes('new ProjectRunCheckpoints'),
    'production must not attach shared workspace snapshots to a session'
  )
})

test('final projection does not reread completed historical turns', async (t) => {
  let ended = false
  const finalReads = []
  const f = await fixture(t, async function* () {}, {
    open: async () => ({
      session: {
        id: 'session',
        trace: async (turnId) => {
          if (ended) finalReads.push(turnId)
          return {}
        },
        completedTask: async () => null,
        async *submit() {
          yield {
            type: 'input',
            runId: 'run',
            source: 'submit',
            ref: { sessionId: 'session', id: 'input' },
          }
          for (let i = 0; i < 20; i++)
            yield { type: 'turn', runId: 'run', turnId: `turn-${i}`, turn: i }
          ended = true
          yield { type: 'state', runId: 'run', status: 'completed' }
        },
      },
      close: async () => {},
      traceBranches: async () => [],
    }),
  })
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.completed
  assert.deepEqual(finalReads, ['turn-19'])
  assert.equal(f.events.at(-1).payload.kind, 'done')
})

test('nested project edit emits a reviewable patch relative to the bound parent', async (t) => {
  const f = await fixture(
    t,
    async function* (frame, _signal, call) {
      const source = `import {commit} from 'velaros:project'
        await commit({projectRoot: ${JSON.stringify(join(f.workspace, 'child'))}, changes: [{path:'index.ts',before:'before\\n',after:'after\\n'}]})`
      yield { type: 'text', text: call === 1 ? execute(frame, source) : done(frame) }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      runChanges: createWorkerRunChanges(
        (options) => new Worker(pathToFileURL(workerBundle), options)
      ),
    }
  )
  const file = join(f.workspace, 'child', 'index.ts')
  await mkdir(join(f.workspace, 'child'))
  await writeFile(file, 'before\n')
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  await run.completed
  assert.equal(await readFile(file, 'utf8'), 'after\n')
  await until(() => f.events.some((event) => event.kind === 'conversation-run-changes'))
  const { payload } = f.events.find((event) => event.kind === 'conversation-run-changes')
  assert.equal(
    payload.runId,
    f.events.find((event) => event.kind === 'conversation-script').payload.runId
  )
  assert.equal(payload.projects.length, 1)
  const [group] = payload.projects
  assert.equal(group.root, f.workspace)
  assert.deepEqual(
    group.files.map((item) => [item.path, item.additions, item.deletions]),
    [['child/index.ts', 1, 1]]
  )
  assert.match(group.files[0].patches[0], /\+\+\+ b\/child\/index\.ts/u)
  assert.match(group.files[0].patches[0], /^\+after$/mu)
})

test('project transactions emit bottom change summaries for existing text files', async (t) => {
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(
                input,
                `import {readFile} from 'node:fs/promises';
        import {commit, undo} from 'velaros:project';
        const before=await readFile('src/editable.txt');
        console.log(await commit({changes:[{path:'src/editable.txt',before,after:before.toString('utf8').replace('before','after')}]}));`
              )
            : done(input, 'Updated the project file.'),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      runChanges: createWorkerRunChanges(
        (options) => new Worker(pathToFileURL(workerBundle), options)
      ),
    }
  )
  await mkdir(join(f.workspace, 'src'))
  await writeFile(join(f.workspace, 'src/editable.txt'), 'before\n')
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.accepted
  await run.completed
  const terminal = f.events.at(-1).payload
  assert.equal(terminal.kind, 'done', terminal.message)
  await until(() => f.events.some((event) => event.kind === 'conversation-run-changes'))
  const notice = f.events.find((event) => event.kind === 'conversation-run-changes')
  assert(notice, 'missing bottom change summary')
  assert(Array.isArray(notice.payload.projects[0].files[0].patches))
  assert.equal(notice.payload.projects[0].files[0].statsOmitted, false)
  assert.deepEqual(
    notice.payload.projects[0].files.map((file) => file.path),
    ['src/editable.txt']
  )
  assert.equal(notice.payload.projects[0].files[0].additions, 1)
  assert.equal(notice.payload.projects[0].files[0].deletions, 1)
  assert(f.events.indexOf(notice) > f.events.findIndex((event) => event.payload?.kind === 'done'))
  assert.equal(await readFile(join(f.workspace, 'src/editable.txt'), 'utf8'), 'after\n')
})

test('committed files survive a failed Node program and a retry produces one review card', {
  timeout: 60000,
}, async (t) => {
  const input = JSON.stringify({
    requestId: 'paired-edit',
    changes: [
      { path: 'one.txt', before: 'before', after: 'after' },
      { path: 'two.txt', before: null, after: 'created' },
    ],
  })
  const f = await fixture(
    t,
    async function* (frame, _signal, call) {
      let source
      if (call === 1)
        source = `import {commit} from 'velaros:project';await commit(${input});throw Error('lost reply');`
      if (call === 2) {
        await writeFile(join(f.workspace, 'two.txt'), 'user change')
        source = `import {commit,inspect,undo} from 'velaros:project';import assert from 'node:assert/strict';
          const original=await inspect({requestId:'paired-edit'});const retry=await commit(${input});
          assert.equal(original.changeRef,retry.changeRef);
          await assert.rejects(undo({changeRef:original.changeRef}));
          console.log('RECOVERED-ONCE');`
      }
      yield {
        type: 'text',
        text: source ? execute(frame, source) : done(frame, 'Checked the recovered transaction.'),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      runChanges: createWorkerRunChanges(
        (options) => new Worker(pathToFileURL(workerBundle), options)
      ),
    }
  )
  await writeFile(join(f.workspace, 'one.txt'), 'before')
  const run = f.runtime.resolve('session').submit(request(f.workspace))
  await run.completed
  assert.ok(JSON.stringify(f.frames.at(-1)).includes('RECOVERED-ONCE'))
  assert.equal(await readFile(join(f.workspace, 'one.txt'), 'utf8'), 'after')
  assert.equal(await readFile(join(f.workspace, 'two.txt'), 'utf8'), 'user change')
  await until(() => f.events.some((e) => e.kind === 'conversation-run-changes'))
  const cards = f.events.filter((e) => e.kind === 'conversation-run-changes')
  assert.equal(cards.length, 1)
  assert.deepEqual(
    cards[0].payload.projects[0].files.map((file) => [file.path, file.patches.length]),
    [
      ['one.txt', 1],
      ['two.txt', 1],
    ]
  )
})

test('two sessions can share a project while retaining independent transaction evidence', {
  timeout: 60000,
}, async (t) => {
  let entered = 0
  let release
  const bothEditing = new Promise((resolve) => {
    release = resolve
  })
  const makeModel = (name) =>
    async function* (input, _signal, call) {
      if (call === 1) {
        entered++
        if (entered === 2) release()
        await bothEditing
      }
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(
                input,
                `import {commit, undo} from 'velaros:project'; await commit({changes:[{path:'${name}.txt',before:null,after:'${name}'}]});`
              )
            : done(input),
      }
      yield { type: 'finish', reason: 'stop' }
    }
  const a = await fixture(t, makeModel('session-a'), {
    runChanges: createWorkerRunChanges(
      (options) => new Worker(pathToFileURL(workerBundle), options)
    ),
  })
  const b = await fixture(t, makeModel('session-b'), {
    projectRoots: () => [a.workspace],
    shellRoot: () => a.workspace,
    runChanges: createWorkerRunChanges(
      (options) => new Worker(pathToFileURL(workerBundle), options)
    ),
  })
  const runs = [
    a.runtime.resolve('session').submit(request(a.workspace)),
    b.runtime.resolve('session').submit(request(a.workspace)),
  ]
  await Promise.all(
    runs.map(async (run) => {
      await run.accepted
      await run.completed
    })
  )
  for (const [fixtureValue, name] of [
    [a, 'session-a'],
    [b, 'session-b'],
  ]) {
    await until(() =>
      fixtureValue.events.some((event) => event.kind === 'conversation-run-changes')
    )
    const notices = fixtureValue.events.filter((event) => event.kind === 'conversation-run-changes')
    assert.equal(notices.length, 1)
    assert(Array.isArray(notices[0].payload.projects[0].files[0].patches))
    assert.equal(notices[0].payload.projects[0].files[0].statsOmitted, false)
    assert.deepEqual(
      notices[0].payload.projects[0].files.map((file) => file.path),
      [`${name}.txt`]
    )
  }
  assert.equal(await readFile(join(a.workspace, 'session-a.txt'), 'utf8'), 'session-a')
  assert.equal(await readFile(join(a.workspace, 'session-b.txt'), 'utf8'), 'session-b')
})

test('project browser Skill routes browser, devtools and CDP through the Desktop host', async (t) => {
  for (const space of ['project']) {
    await t.test(space, async (t) => {
      const url = `https://example.com/${space}`
      const hostCalls = []
      let site = null
      const port = {
        isActive: () => !!site,
        getContext: () => site,
        enterSite: async (url) => {
          hostCalls.push(['open', url])
          site = { url, workspaceRoot: `/sites/${space}` }
          return site
        },
        getPageState: async () => ({
          url: site?.url ?? '',
          title: space,
          loadState: 'loaded',
          viewport: null,
          lastNavigationError: null,
        }),
        listPageTargets: async () => ({ targets: [] }),
        listPendingEvents: async () => ({ pending: [] }),
        setPageZoom: async (options) => {
          hostCalls.push(['zoom', options.zoomFactor])
          return {
            url: site.url,
            zoomFactor: options.zoomFactor,
            previousZoomFactor: 1,
            capturedAt: 1,
          }
        },
        sendProtocolCommand: async (command) => {
          hostCalls.push(['cdp', command.method])
          return { result: { type: 'string', value: space } }
        },
      }
      const f = await fixture(
        t,
        async function* (input, _signal, call) {
          yield {
            type: 'text',
            text:
              call === 1
                ? execute(
                    input,
                    `import {load} from 'velaros:features';console.log(await load({id:${JSON.stringify(BuiltinSkillNames.browser)}}));`
                  )
                : call === 2
                  ? execute(
                      input,
                      `import assert from 'node:assert/strict';
                    import {open,state} from 'velaros:browser';
                    import {zoom} from 'velaros:devtools';
                    import {send} from 'velaros:cdp';
                    await open({url:${JSON.stringify(url)}});
                    assert.equal((await state()).page.url,${JSON.stringify(url)});
                    assert.equal((await zoom({action:'set',zoomFactor:1.25})).zoomFactor,1.25);
                    const protocol=await send({method:'Runtime.evaluate',params:{expression:'document.title'}});
                    assert.equal(protocol.result.value,${JSON.stringify(space)});
                    console.log('BROWSER-SKILL-VERIFIED');`
                    )
                  : done(input),
          }
          yield { type: 'finish', reason: 'stop' }
        },
        {
          fixtureBrowser: true,
          browser: () => ({
            port: () => port,
            environment: () => (site ? { browser: site.url } : {}),
          }),
        }
      )
      const run = f.runtime.resolve('session').submit(request(f.workspace, '打开网页并调试'))
      await run.accepted
      await run.completed
      assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-5)))
      assert.equal(f.frames.length, 3)
      assert.deepEqual(hostCalls, [
        ['open', url],
        ['zoom', 1.25],
        ['cdp', 'Runtime.evaluate'],
      ])
      const environment = JSON.parse(f.frames[2].materials[0].text).partitions.runtime.environment
      assert.equal(environment.browser, url)
      assert.equal(environment.cwd, f.workspace)
      assert.deepEqual(JSON.parse(environment.projects), [f.workspace])
      const calls = f.events
        .filter((event) => event.kind === 'conversation-script')
        .flatMap((event) => event.payload.calls)
      for (const moduleId of ['velaros:browser', 'velaros:devtools', 'velaros:cdp'])
        assert(
          calls.some((call) => call.moduleId === moduleId && call.status === 'succeeded'),
          moduleId
        )
      assert.match(JSON.stringify(f.frames[2]), /BROWSER-SKILL-VERIFIED/u)
    })
  }
})

test('Desktop project image host delivers file bytes to the next model frame', async (t) => {
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
  for (const { space, boundDirectory } of [{ space: 'project', boundDirectory: true }]) {
    await t.test(`${space}, bound directory: ${boundDirectory}`, async (t) => {
      const f = await fixture(
        t,
        async function* (input, _signal, call) {
          if (call === 1)
            yield {
              type: 'text',
              text: execute(
                input,
                "import assert from 'node:assert/strict';import {view} from 'velaros:images';const result=await view({files:[{path:'tiny.png'},{path:'broken.png'}]});assert.equal(result.files[1].error.code,'VALIDATION');"
              ),
            }
          else {
            assert.equal(input.images.length, 1)
            assert.equal(input.images[0].data, png)
            yield { type: 'text', text: done(input) }
          }
          yield { type: 'finish', reason: 'stop' }
        },
        {
          browser: () => ({
            mode: space === 'browser' ? 'embedded' : 'external',
            port: () => ({}),
            environment: () => ({}),
          }),
        }
      )
      const cwd = boundDirectory ? f.workspace : join(f.workspace, '..')
      await writeFile(join(cwd, 'tiny.png'), Buffer.from(png, 'base64'))
      const corrupt = Buffer.from(png, 'base64')
      corrupt[52] ^= 1 // IDAT 校验和
      await writeFile(join(cwd, 'broken.png'), corrupt)
      const run = f.runtime.resolve('session').submit({
        ...request(boundDirectory ? f.workspace : undefined, '查看图片'),
        space,
      })
      await run.accepted
      await run.completed
      assert.ok(
        f.events.some(
          (event) => event.kind === 'conversation-script' && event.payload.status === 'succeeded'
        ),
        'The script must observe VALIDATION for the corrupted PNG'
      )
      const previews = f.events.filter((event) => event.kind === 'conversation-media')
      assert.equal(previews.length, 1, 'The valid image must also reach the chat')
      assert.equal(previews[0].payload.block.origin, 'tool')
      assert.equal(previews[0].payload.block.status, 'ready')
      assert.match(previews[0].payload.block.src, /^velaros-media:\/\/generated\//)
      assert.equal(f.frames.length, 2)
      assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-5)))
    })
  }
})

test('stop after a committed project edit preserves its patch under the original run', {
  timeout: 45000,
}, async (t) => {
  let waiting = false
  const f = await fixture(
    t,
    async function* (frame, signal, call) {
      if (call === 1) {
        yield {
          type: 'text',
          text: execute(
            frame,
            "import {commit} from 'velaros:project';await commit({changes:[{path:'saved.txt',oldText:'before',newText:'after'}]})"
          ),
        }
        yield { type: 'finish', reason: 'stop' }
      } else {
        waiting = true
        if (!signal.aborted)
          await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
      }
    },
    {
      runChanges: createWorkerRunChanges(
        (options) => new Worker(pathToFileURL(workerBundle), options)
      ),
    }
  )
  const file = join(f.workspace, 'saved.txt')
  await writeFile(file, 'before\n')
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace))
  await run.accepted
  await until(() => waiting)
  assert.equal(await readFile(file, 'utf8'), 'after\n')
  assert.equal((await port.cancel()).aborted, true)
  await run.completed
  await until(() => f.events.some((e) => e.kind === 'conversation-run-changes'))
  const changes = f.events.filter((e) => e.kind === 'conversation-run-changes')
  assert.equal(changes.length, 1)
  assert.equal(
    changes[0].payload.runId,
    f.events.find((e) => e.kind === 'conversation-script').payload.runId
  )
  assert.match(changes[0].payload.projects[0].files[0].patches[0], /^\+after$/mu)
})

test('cancel releases the handle and captures only admitted turns on an independent signal', async (t) => {
  let captures = 0
  let scope, captureSignal
  let turnStarted = false
  let closed = false
  const f = await fixture(t, async function* () {}, {
    runChanges: {
      beginMany: () => ({
        ready: async () => {},
        capture: async (signal, input) => {
          scope = input
          captureSignal = signal
          captures++
        },
        finish: async () => null,
      }),
    },
    open: async () => ({
      session: {
        id: 'session',
        cancel() {},
        trace: async () => ({}),
        async *submit(_input, signal) {
          yield {
            type: 'input',
            runId: 'run',
            source: 'submit',
            ref: { sessionId: 'session', id: 'input' },
          }
          yield { type: 'turn', runId: 'run', turnId: 'turn' }
          turnStarted = true
          if (!signal.aborted)
            await new Promise((resolve) =>
              signal.addEventListener('abort', resolve, { once: true })
            )
          yield { type: 'state', runId: 'run', status: 'cancelled' }
        },
      },
      close: async () => {
        closed = true
      },
      traceBranches: async () => [],
    }),
  })
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace))
  await run.accepted
  await until(() => turnStarted)
  const receipt = await port.cancel()
  await run.completed
  assert.equal(receipt.aborted, true)
  await until(() => captures === 1)
  assert.deepEqual(scope, { turnIds: ['turn'] })
  assert.equal(captureSignal.aborted, false)
  assert.equal(closed, true)
})

test('slow post-run changes do not block completion, cancellation or the next submission', async (t) => {
  let release
  const blocked = new Promise((resolve) => {
    release = resolve
  })
  let started = false
  let disposed = 0
  let openCount = 0
  const f = await fixture(t, async function* () {}, {
    runChanges: {
      beginMany: () => ({
        ready: async () => {},
        capture: async () => {},
        finish: async (runId) => {
          started = true
          await blocked
          return {
            runId,
            capturedAt: 1,
            projects: [],
          }
        },
        dispose: async () => {
          disposed++
        },
      }),
    },
    open: async () => {
      const runId = `run-${++openCount}`
      return {
        session: {
          id: 'session',
          trace: async () => ({}),
          completedTask: async () => null,
          async *submit() {
            yield {
              type: 'input',
              runId,
              source: 'submit',
              ref: { sessionId: 'session', id: 'input' },
            }
            yield { type: 'turn', runId, turnId: `turn-${runId}` }
            yield { type: 'state', runId, status: 'completed' }
          },
        },
        close: async () => {},
        traceBranches: async () => [],
      }
    },
  })
  try {
    const port = f.runtime.resolve('session')
    const first = port.submit(request(f.workspace))
    await first.completed
    assert.equal(f.runtime.isRunning('session'), false)
    assert.equal(f.events.at(-1).payload.kind, 'done')
    await until(() => started)
    assert.equal((await port.cancel()).aborted, false)
    const next = port.submit(request(f.workspace))
    await next.completed
    assert.equal(openCount, 2)
    release()
    await until(() => disposed === 2)
    assert.deepEqual(
      f.events
        .filter((event) => event.kind === 'conversation-run-changes')
        .map((event) => event.payload.runId),
      ['run-1', 'run-2']
    )
  } finally {
    release()
  }
})

test('deleting a session cancels asynchronous postprocessing before deleting its storage', async (t) => {
  let started = false
  let disposed = false
  const f = await fixture(t, async function* () {}, {
    runChanges: {
      beginMany: () => ({
        ready: async () => {},
        capture: async () => {},
        finish: async (_runId, _collect, signal) => {
          started = true
          if (!signal.aborted)
            await new Promise((resolve) =>
              signal.addEventListener('abort', resolve, { once: true })
            )
          signal.throwIfAborted()
          assert.fail('cancelled collection must not insert a card')
        },
        dispose: async () => {
          disposed = true
        },
      }),
    },
    open: async () => ({
      session: {
        id: 'session',
        trace: async () => ({}),
        completedTask: async () => null,
        async *submit() {
          yield {
            type: 'input',
            runId: 'run',
            source: 'submit',
            ref: { sessionId: 'session', id: 'input' },
          }
          yield { type: 'turn', runId: 'run', turnId: 'turn' }
          yield { type: 'state', runId: 'run', status: 'completed' }
        },
      },
      close: async () => {},
      traceBranches: async () => [],
    }),
  })
  await f.runtime.resolve('session').submit(request(f.workspace)).completed
  await until(() => started)
  await f.runtime.deleteSession('session')
  assert.equal(disposed, true)
  assert.equal(
    f.events.some((event) => event.kind === 'conversation-run-changes'),
    false
  )
})

test('peer task requires individual approval even in never-ask mode while tell remains informational', {
  timeout: 30000,
}, async (t) => {
  const deliveries = []
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(
                input,
                "import {ask,tell} from 'velaros:sessions'; await tell({to:'peer',message:'update'});await ask({to:'peer',task:'review-payment'});"
              )
            : done(input),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      fixtureConfirmationMode: 'never-ask',
      sessions: () => ({
        list: async () => [
          { id: 'peer', title: '订单', self: false, running: true, recentTasks: [] },
        ],
        tell: async ({ message }) => {
          deliveries.push(message)
          return { session: 'peer', status: 'queued' }
        },
        ask: async ({ task }) => {
          deliveries.push(task)
          return { session: 'peer', status: 'completed', answer: 'ok', reason: null }
        },
      }),
    }
  )
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace, '检查订单'))
  await run.accepted
  await until(
    async () => (await port.pending('confirmation')).available || !(await port.status()).running
  )
  const pending = await port.pending('confirmation')
  assert.equal(pending.available, true, JSON.stringify(f.events.slice(-4)))
  assert.match(JSON.stringify(pending.interaction), /review-payment/u)
  assert.deepEqual(deliveries, ['update'])
  await port.answer(pending.interaction.confirmationId, { approved: false })
  await run.completed
  assert.deepEqual(deliveries, ['update'])
  assert.equal((await f.runtime.recentTasks('session'))[0].summary, '')
})

test('environment preparation checks approval, validates plans and reuses verified tools across runs', async (t) => {
  const { EnvironmentManager } = await import('@velaros-ai/host-runtime/EnvironmentManager')
  const dir = await mkdtemp(join(tmpdir(), 'environment-test-'))
  const previous = process.env.PATH
  t.after(async () => {
    if (previous === undefined) delete process.env.PATH
    else process.env.PATH = previous
    await rm(dir, { recursive: true, force: true })
  })
  const file = (name) => join(dir, name + (process.platform === 'win32' ? '.exe' : ''))
  const markInstalled = (name) => writeFile(file(name), 'fixture', { mode: 0o755 })
  await markInstalled('brew')
  process.env.PATH = [dir, previous].filter(Boolean).join(delimiter)
  const tool = 'velaros-fixture-tool'
  const events = [],
    approvals = [],
    executions = []
  const control = new AbortController()
  let plan = tool + ';echo invalid'
  let decision = false
  const options = {
    language: 'en',
    signal: control.signal,
    allowed: () => true,
    model: async () => ({
      id: 'environment-fixture',
      nativeTools: true,
      limits: { contextTokens: 32768, inputTokens: 24000, outputTokens: 1024 },
      estimate: async () => ({ tokens: 600, precision: 'exact', basis: 'fixture' }),
      async *stream() {
        yield { type: 'text', text: JSON.stringify({ manager: 'brew', package: plan }) }
        yield { type: 'finish', reason: 'stop' }
      },
    }),
    approve: async (message) => {
      approvals.push(message)
      return decision
    },
    run: async (command) => {
      executions.push(command)
      await markInstalled(tool)
      return true
    },
    record: (event) => events.push(event.status),
  }
  const prepare = (manager) => manager.prepare(tool, 'verify installation', control.signal)
  assert.equal((await prepare(new EnvironmentManager(options))).status, 'unavailable')
  assert.equal(approvals.length, 0)
  plan = tool
  const denied = new EnvironmentManager(options)
  await Promise.all([prepare(denied), prepare(denied)])
  assert.equal(approvals.length, 1)
  assert.match(approvals[0], /brew install velaros-fixture-tool/)
  assert.deepEqual(executions, [])
  decision = true
  assert.equal((await prepare(denied)).status, 'declined')
  assert.equal((await prepare(new EnvironmentManager(options))).executable, file(tool))
  assert.equal(
    (await prepare(new EnvironmentManager({ ...options, model: false, allowed: () => false })))
      .executable,
    file(tool)
  )
  assert.deepEqual(executions, ['brew install ' + tool])
  assert.equal(approvals.length, 2)
  assert.deepEqual(events, ['unavailable', 'declined', 'installed', 'available'])
})

test('main session requests a local command without invoking an auxiliary model', async (t) => {
  let calls = 0
  const f = await fixture(
    t,
    async function* (input) {
      if (calls++ === 0) {
        yield {
          type: 'text',
          text: execute(
            input,
            `
        import {requestTool} from 'velaros:feature-center'
        const result = await requestTool({command:'node',reason:'Check Node version'})
        console.log('setup-result-'+result.status)
      `
          ),
        }
      } else {
        assert.match(JSON.stringify(input), /setup-result-available/u)
        yield { type: 'text', text: done(input, 'ok') }
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      fixtureBuiltinIds: ['project', 'tool-setup'],
      fixtureAssistant: false,
      fixtureToolSetup: true,
    }
  )
  const run = f.runtime.resolve('session').submit(request(f.workspace, 'Check Node version'))
  await run.accepted
  await run.completed
  assert.equal(calls, 2)
  assert.match(JSON.stringify(f.frames.at(-1)), /setup-result-available/u)
})

for (const route of ['answer', 'disabled', 'delegate', 'dependent'])
  test('task scheduler routes Desktop ' + route, async (t) => {
    const direct = route === 'answer'
    const enabled = route !== 'disabled'
    let calls = 0,
      decisions = 0
    const f = await fixture(
      t,
      async function* (input) {
        calls++
        if (route === 'delegate') {
          assert.equal(decisions, 1)
          assert.match(JSON.stringify(input), /Use the selected executables/)
        }
        yield { type: 'text', text: done(input, 'main result') }
        yield { type: 'finish', reason: 'stop' }
      },
      {
        fixtureBuiltinIds: ['project', 'tool-setup'],
        fixtureAssistant: enabled
          ? async () => ({
              id: 'decision',
              nativeTools: true,
              limits: { contextTokens: 32768, inputTokens: 24000, outputTokens: 1024 },
              estimate: async () => ({ tokens: 600, precision: 'exact', basis: 'fixture' }),
              async *stream(input) {
                const decision = input.materials.some((item) => item.origin === 'task-decision')
                if (decision) decisions++
                yield {
                  type: 'text',
                  text: decision
                    ? route === 'dependent'
                      ? '{"action":"answer","relation":"followup","content":"bad shortcut"}'
                      : direct
                        ? '{"action":"answer","relation":"independent","content":"aux result"}'
                        : '{"action":"delegate","tools":["node"]}'
                    : '{}',
                }
                yield { type: 'finish', reason: 'stop' }
              },
            })
          : false,
      }
    )
    const run = f.runtime.resolve('session').submit({
      ...request(f.workspace, route === 'dependent' ? '之前定的方案呢？' : '你好'),
      personId: null,
    })
    await run.accepted
    await run.completed
    const activities = f.events
      .filter((e) => e.kind === 'conversation-activity')
      .map((e) => e.payload.activity)
    assert.deepEqual(
      activities,
      !enabled ? [] : route !== 'delegate' ? ['orient', null] : ['orient', 'preparing-tools', null]
    )
    assert.equal(decisions, Number(enabled))
    assert.equal(calls, Number(!direct))
    assert.doesNotMatch(JSON.stringify(f.events), /bad shortcut/)
    assert.match(JSON.stringify(f.events), direct ? /aux result/ : /main result/)
  })

const reviewReply = (data) =>
  JSON.stringify({
    summary: 'Verified work',
    objective: 'Review',
    completed: [],
    remaining: [],
    blockers: [],
    artifacts: [],
    suggestions: [],
    ...data,
  })

for (const mode of ['approve', 'deny', 'disable', 'never-ask', 'off', 'cancel', 'follow-up']) {
  test('skill capture uses session approval in a background review: ' + mode, {
    timeout: 30000,
  }, async (t) => {
    const reviewed = Promise.withResolvers()
    let enabled = mode !== 'off',
      reviews = 0
    const f = await fixture(
      t,
      async function* (input, _, call) {
        yield {
          type: 'text',
          text:
            call <= 2
              ? execute(input, 'console.log("private-output")')
              : done(input, 'Completed and verified the release checklist.'),
        }
        yield { type: 'finish', reason: 'stop' }
      },
      {
        fixtureConfirmationMode: mode === 'never-ask' ? 'never-ask' : 'standard-open',
        fixtureSkillCapture: () => enabled,
        fixtureAssistant: async () => ({
          id: 'capture',
          nativeTools: true,
          limits: { contextTokens: 32768, inputTokens: 24000, outputTokens: 1024 },
          estimate: async () => ({ tokens: 600, precision: 'exact', basis: 'fixture' }),
          async *stream(input) {
            if (input.materials.some((item) => item.origin === 'work-brief')) {
              reviewed.resolve()
              if (JSON.parse(input.compiledPrompt).skill) reviews++
              assert(!JSON.stringify(input).includes('private-output'))
              yield {
                type: 'text',
                text: reviewReply({
                  skill: {
                    save: true,
                    slug: 'check-release',
                    name: 'Check release',
                    description: 'Verify release packaging',
                    reason: 'Repeatable steps',
                    steps: ['Build the package', 'Check the version'],
                    verify: 'Verify checksums',
                  },
                }),
              }
            } else yield { type: 'text', text: '{}' }
            yield { type: 'finish', reason: 'stop' }
          },
        }),
      }
    )
    const port = f.runtime.resolve('session')
    const input = request(f.workspace, 'verify release')
    input.message.messageId = 'release-turn'
    const run = port.submit(input)
    await run.accepted
    const file = join(f.options.features.skillRoot, 'skills/check-release/SKILL.md')
    await run.completed
    assert.equal((await port.status()).running, false)
    await reviewed.promise
    if (mode !== 'off') {
      let runtime = f.runtime
      const pending = async () =>
        (await runtime.reviews.read('session'))
          .find((row) => row.inputId === 'release-turn')
          ?.items.find((item) => item.kind === 'skill' && !item.saved)
      await until(async () => !!(await pending()))
      const { id, detail } = await pending()
      if (['approve', 'deny', 'disable'].includes(mode)) {
        await runtime.close()
        runtime = createConversationRuntime(f.options)
        t.after(() => runtime.close())
        assert.equal((await pending()).id, id)
        assert.equal((await pending()).detail, detail)
      }
      assert.match(detail, /Verify checksums/)
      await assert.rejects(readFile(file), { code: 'ENOENT' })
      const answer = {
        sessionId: 'session',
        inputId: 'release-turn',
        id,
        action: mode === 'deny' || mode === 'cancel' ? 'cancel' : 'approve',
      }
      assert.equal(await runtime.reviews.answer({ ...answer, inputId: 'other' }), false)
      if (mode === 'disable') enabled = false
      if (mode === 'follow-up') {
        const follow = request(f.workspace, 'next request')
        follow.message.messageId = 'next-turn'
        const next = port.submit(follow)
        await next.accepted
        await next.completed
        assert.equal((await pending())?.id, id)
      }
      if (mode === 'cancel') {
        assert.equal((await port.cancel()).aborted, false)
        assert.equal((await pending())?.id, id)
      }
      const success = mode !== 'disable'
      const results = await Promise.all([
        runtime.reviews.answer(answer),
        runtime.reviews.answer(answer),
      ])
      assert.deepEqual(results, [success, false])
      if (success) assert.equal(await pending(), undefined)
      if (mode === 'deny' || mode === 'approve') {
        await runtime.close()
        runtime = createConversationRuntime(f.options)
        const restored = await runtime.reviews.read('session')
        if (mode === 'deny') assert.deepEqual(restored, [])
        else assert.equal(restored[0].items[0].saved, true)
        assert.equal(await runtime.reviews.answer(answer), false)
      }
    }
    assert.equal(reviews, mode === 'off' ? 0 : 1)
    const files = async () =>
      (await f.options.features.settingsCatalog()).filter((d) => d.fileSkill)
    if (mode === 'approve' || mode === 'never-ask' || mode === 'follow-up') {
      await until(async () =>
        (await readFile(file, 'utf8').catch(() => '')).includes('Verify checksums')
      )
      assert.equal((await files())[0].name, 'Check release')
      await writeFile(file, '---\nname: Edited\n---\nUpdated')
      assert.equal((await files())[0].name, 'Edited')
      await rm(file)
      assert.deepEqual(await files(), [])
    } else await assert.rejects(readFile(file), { code: 'ENOENT' })
  })
}

test('an explicitly selected main model still gets a work brief and next suggestions from the assistant', async (t) => {
  const requests = []
  const decisions = [],
    decisionKeys = []
  let allow = true
  const f = await fixture(
    t,
    async function* (input) {
      yield { type: 'text', text: done(input, '方案一预览，方案二复测订单') }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      fixtureNextSuggestions: () => allow,
      fixtureAssistant: async () => ({
        id: 'brief',
        nativeTools: true,
        limits: { contextTokens: 32768, inputTokens: 24000, outputTokens: 1024 },
        estimate: async () => ({ tokens: 600, precision: 'exact', basis: 'fixture' }),
        async *stream(input) {
          const decision = input.materials.find((m) => m.origin === 'task-decision')
          if (decision) {
            decisions.push(JSON.parse(decision.text))
            decisionKeys.push(input.cacheKey)
            yield {
              type: 'text',
              text:
                decisions.length === 1
                  ? '{"action":"delegate","relation":"new"}'
                  : '{"action":"delegate","relation":"continue","turn":0}',
            }
            yield { type: 'finish', reason: 'stop' }
            return
          }
          requests.push(input)
          yield {
            type: 'text',
            text: JSON.stringify({
              summary: '已交付检查意见',
              review: {
                topic: 'new',
                confirmed: ['核对有效订单'],
                revoked: ['旧口径'],
                criteria: ['核验订单'],
                gaps: ['待重跑'],
              },
              objective: '检查订单',
              completed: ['已回复'],
              remaining: ['补验证'],
              blockers: [],
              artifacts: [],
              suggestions: [
                { title: '验证', reason: '缺少回归证据', prompt: '补验证', confidence: 0.95 },
              ],
            }),
          }
          yield { type: 'finish', reason: 'stop' }
        },
      }),
    }
  )
  const payload = {
    ...request(f.workspace, '检查订单'),
    locale: 'zh-CN',
    provider: 'openai',
    model: 'integration-model',
    requireExactModel: true,
  }
  payload.message.messageId = 'brief-input'
  await f.runtime.resolve('session').submit(payload).completed
  const [one, two] = await Promise.all(
    [1, 2].map(() => f.runtime.nextSuggestions('session', 'brief-input', 'zh'))
  )
  assert.equal(one[0]?.prompt, '补验证')
  assert.deepEqual(one, two)
  assert.equal((await f.runtime.taskBrief('session')).summary, '已交付检查意见')
  assert.equal(requests.length, 1)
  assert.deepEqual(await f.runtime.nextSuggestions('session', 'wrong', 'zh'), [])
  allow = false
  await f.runtime.resolve('session').submit({
    ...payload,
    message: { ...payload.message, messageId: 'brief-only', textBlocks: ['按第二个方案继续'] },
  }).completed
  assert.deepEqual(await f.runtime.nextSuggestions('session', 'brief-only', 'zh'), [])
  assert.equal((await f.runtime.taskBrief('session')).summary, '已交付检查意见')
  assert.equal(requests.length, 2)
  assert.equal(decisions.length, 1)
  assert.equal(decisions[0].canAnswer, false)
  assert.deepEqual(decisions[0].turns, [])
  const firstWork = f.frames[0],
    followup = f.frames.at(-1)
  assert.ok(firstWork.cacheKey)
  assert.ok(decisionKeys[0])
  assert.equal(decisionKeys.length, 1)
  assert.notEqual(decisionKeys[0], requests[0].cacheKey)
  assert.notEqual(firstWork.cacheKey, decisionKeys[0])
  assert.equal(followup.cacheKey, firstWork.cacheKey)
  assert.equal(followup.instructions, firstWork.instructions)
  assert.deepEqual(followup.response.tools, firstWork.response.tools)
  assert.doesNotMatch(JSON.stringify(followup.history), /Referenced exchange/)
  assert.doesNotMatch(followup.dynamic.text, /Referenced exchange/)
  assert.match(JSON.stringify(followup), /方案二复测订单/)
  const evidence = JSON.parse(requests[0].compiledPrompt)
  assert.equal(evidence.delivery, 'submitted')
  assert.equal(evidence.answer, '方案一预览，方案二复测订单')
  const state = JSON.parse(requests.at(-1).compiledPrompt).topics[0]
  assert.deepEqual(state.confirmed, ['核对有效订单'])
  assert.deepEqual(state.revoked, ['旧口径'])
  assert.deepEqual(state.gaps, ['待重跑'])
  assert.doesNotMatch(followup.dynamic.text, /核对有效订单|旧口径/)
  assert.doesNotMatch(followup.instructions, /核对有效订单/)
})

test('scheduled task trial exposes live and archived turns through the main runtime', {
  timeout: 30000,
}, async (t) => {
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  const workflow = {
    summary: 'Read the project report',
    steps: ['Check status'],
    successCriteria: ['Checked'],
    blockedConditions: ['Missing report'],
    outputContract: 'Short summary',
  }
  let call = 0
  const f = await fixture(
    t,
    async function* (input) {
      if (!input.protocol) {
        yield { type: 'text', text: '{}' }
        yield { type: 'finish', reason: 'stop' }
        return
      }
      call++
      if (call === 2) {
        entered.resolve()
        await release.promise
      }
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(input, 'console.log("SCHEDULED_CHECK")')
            : done(input, call === 2 ? 'Checked' : JSON.stringify(workflow)),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      projectRoots: () => [],
      stream: () => ({
        unattended: true,
        flush: async () => {},
        handleEvent() {},
        handleExecutionState() {},
      }),
    }
  )
  const task = {
    name: 'Check',
    prompt: 'Check the project report',
    locale: 'zh-CN',
    workflow: null,
  }
  const signal = new AbortController().signal
  const id = '5b72545b-7f3d-47d0-9aa3-74aee3056471'
  const trial = runScheduledTask(f.runtime, task, id, signal, 'trial')
  try {
    await Promise.race([entered.promise, trial])
    const live = await f.runtime.debugTrace(`scheduled-task:${id}`)
    assert(
      live.turns.some((turn) =>
        turn.executions.some((item) => item.source.includes('SCHEDULED_CHECK'))
      )
    )
    assert(live.turns.some((turn) => turn.response === null))
  } finally {
    release.resolve()
  }
  const text = await trial
  assert.match(text, /Checked/u)
  const history = await f.runtime.debugTrace(`scheduled-task:${id}`)
  assert(history.turns.some((turn) => turn.message.includes('Checked')))
  const built = await buildScheduledTaskWorkflow(f.options, f.runtime, task, { id, text }, signal)
  assert.deepEqual(built.steps, workflow.steps)
  assert.equal(built.sourceTrialRunId, id)
})

test('automatic local preferences work with an explicitly selected model and stay with the active identity', async (t) => {
  const reviews = []
  const openings = []
  const background = Promise.withResolvers()
  const f = await fixture(
    t,
    async function* (input) {
      yield { type: 'text', text: done(input) }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      fixtureAssistant: async () => ({
        id: 'reviewer',
        limits: { contextTokens: 32768, inputTokens: 24000, outputTokens: 2048 },
        estimate: async () => ({ tokens: 500, precision: 'exact', basis: 'fixture' }),
        async *stream(input) {
          const work = input.materials.some((item) => item.origin === 'work-brief')
            ? JSON.parse(input.compiledPrompt)
            : undefined
          let memory = null
          if (work?.memory) {
            reviews.push(work)
            if (reviews.length === 1) await background.promise
            const scope = work.memory.scopes[0]
            const statement = work.request.match(/我平时写周报[^。]+|照片按年份分组/)?.[0]
            if (statement)
              memory = {
                scope,
                statement,
                topic: statement.includes('周报') ? '周报' : '照片年份分组',
              }
          }
          let memories
          if (input.materials.some((item) => item.origin === 'task-decision')) {
            const opening = JSON.parse(input.compiledPrompt)
            openings.push(opening)
            const match = opening.task.includes('图片')
              ? '照片'
              : opening.task.includes('周报')
                ? '周报'
                : opening.task.includes('日志')
                  ? '中文'
                  : undefined
            const index = opening.memories?.findIndex((item) => match && item.text.includes(match))
            if (index >= 0) {
              const sources = [index]
              let summary =
                match === '照片'
                  ? '用户习惯按年归档图片。'
                  : match === '中文'
                    ? '用户偏好中文答复。'
                    : '用户的周报通常先写' + opening.memories[index].text.slice(-2) + '。'
              const language = opening.memories.findIndex((item) => item.text.includes('中文'))
              if (match === '照片' && language >= 0) {
                sources.push(language)
                summary = '用户习惯按年归档图片，并偏好中文答复。'
              }
              memories = { sources, summary }
            }
          }
          yield {
            type: 'text',
            text: work ? reviewReply({ memory }) : JSON.stringify({ action: 'delegate', memories }),
          }
          yield { type: 'finish', reason: 'stop' }
        },
      }),
      fixtureAutomaticMemory: () => true,
      memoryForRun: () => memory.forRun(),
    }
  )
  const memory = new MemoryService({
    root: join(f.options.dataDir, 'preferences'),
    settings: () => ({
      provider: 'local',
      userProvider: 'local',
      mem0: { apiKey: '' },
    }),
    people: f.options.people,
    http: { requestJson: async () => assert.fail('unexpected HTTP') },
  })
  const run = async (sessionId, personId, text, messageId = sessionId) => {
    const result = f.runtime.resolve(sessionId).submit({
      ...request(f.workspace, text),
      sessionId,
      personId,
      provider: 'openai',
      model: 'integration-model',
      requireExactModel: true,
      message: { ...message(text), messageId },
    })
    await result.accepted
    await result.completed
  }
  for (const [kind, personId, text] of [
    ['user', null, '我平时写周报习惯先列风险'],
    ['person', ConversationFixturePerson.id, '我平时写周报习惯先列进展'],
  ]) {
    await run('learn-' + kind, personId, '帮我汇总当前进度。\n' + text + '。')
    if (kind === 'user') {
      await until(() => reviews.length === 1)
      assert.deepEqual(await f.runtime.reviews.read('learn-user'), [])
      await run('learn-user', personId, '继续上个任务', 'next-turn')
      background.resolve()
    }
    await until(async () => (await memory.listEntries({ personId })).records[0]?.content === text)
    await run('recall-' + kind, personId, '写一份周报')
    const view = JSON.parse(f.frames.at(-1).materials.find((m) => m.origin === 'runtime-view').text)
    assert.deepEqual(
      view.partitions.runtime.recalledMemory.map((m) => [m.id, m.text]),
      [['summary', '用户的周报通常先写' + text.slice(-2) + '。']]
    )
    const sessionId = 'learn-' + kind
    const restored = createConversationRuntime(f.options)
    await until(async () => !!(await restored.reviews.read(sessionId)).length)
    const card = (await restored.reviews.read(sessionId))[0].items.find(
      (item) => item.kind === 'memory'
    )
    assert.equal(card.statement, text)
    assert.equal(card.scope, kind)
    const undo = { sessionId, inputId: sessionId, id: card.id, action: 'undo' }
    assert.equal(await f.runtime.reviews.answer({ ...undo, sessionId: 'recall-' + kind }), false)
    assert.equal(await restored.reviews.answer(undo), true)
    assert.equal(await restored.reviews.answer(undo), false)
    await restored.close()
    assert.deepEqual(await f.runtime.reviews.read(sessionId), [])
    assert.equal((await memory.listEntries({ personId })).records.length, 0)
  }
  const preference = '照片按年份分组'
  await run('learn-album', null, '帮我整理相册，' + preference + '。')
  await until(
    async () => (await memory.listEntries({ personId: null })).records[0]?.content === preference
  )
  assert.deepEqual(reviews.at(-1).memory, { scopes: ['user', 'project'] })
  assert.deepEqual(reviews.find((r) => r.request.includes('先列进展')).memory, {
    scopes: ['person'],
  })
  const beforeRecall = openings.length
  await run('recall-album', null, '帮我归档去年拍的图片')
  assert.equal(openings.length, beforeRecall + 1)
  assert.deepEqual(openings.at(-1).memories, [{ scope: 'user', text: preference }])
  const album = JSON.parse(f.frames.at(-1).materials.find((m) => m.origin === 'runtime-view').text)
  assert.deepEqual(
    album.partitions.runtime.recalledMemory.map((m) => m.text),
    ['用户习惯按年归档图片。']
  )
  const local = await memory.forRun()(null)
  const content = '回复默认使用中文'
  await local.remember({ type: 'user', content })
  await run('recall-manual', null, '帮我查看日志')
  const view = JSON.parse(f.frames.at(-1).materials.find((m) => m.origin === 'runtime-view').text)
  assert.deepEqual(
    view.partitions.runtime.recalledMemory.map((m) => m.text),
    ['用户偏好中文答复。']
  )
  const start = openings.length
  await run('recall-combined', null, '帮我归档今年拍的图片')
  assert.equal(openings.length, start + 1)
  const combined = JSON.parse(
    f.frames.at(-1).materials.find((m) => m.origin === 'runtime-view').text
  )
  assert.deepEqual(
    combined.partitions.runtime.recalledMemory.map((m) => m.text),
    ['用户习惯按年归档图片，并偏好中文答复。']
  )
  await until(() => reviews.some((r) => r.request === '帮我查看日志'))
  await run('recall-none', null, '照片这个词怎么翻译？')
  const skipped = JSON.parse(
    f.frames.at(-1).materials.find((m) => m.origin === 'runtime-view').text
  )
  assert.equal(skipped.partitions.runtime.recalledMemory, undefined)
  const previous = openings.length
  await run('recall-none', null, '继续解释', 'follow-up')
  assert.equal(openings.length, previous)
  assert.ok(reviews.some((r) => r.request === '写一份周报'))
  assert.equal(f.frames.filter((m) => m.background === 'memory').length, 0)
})

async function approveFeature(port, id, events) {
  await until(
    async () => (await port.pending('confirmation')).available || !(await port.status()).running,
    90_000
  )
  const pending = await port.pending('confirmation')
  assert.equal(pending.available, true, JSON.stringify(events.slice(-4)))
  assert.ok(pending.interaction.message.includes(id), pending.interaction.message)
  await port.answer(pending.interaction.confirmationId, { approved: true })
}

const requestFeature = (input, id) =>
  execute(
    input,
    `
  import {request} from 'velaros:feature-center';
  const result = await request({id:${JSON.stringify(id)}, reason:'Use this feature to complete the current task'});
  console.log(result.status, result.generation);
`
  )

function taskApprovalOptions(tasks) {
  let enabled = false
  return {
    fixtureBuiltinIds: ['project', 'scheduled-tasks'],
    fixtureActivation: {
      profile: 'lite',
      enabled: (id, fallback) => (id === 'scheduled-tasks' ? enabled : fallback),
      setEnabled: (id, value) => {
        assert.equal(id, 'scheduled-tasks')
        enabled = value
      },
    },
    featureAccess: {
      signal: (id) =>
        id === 'scheduled-tasks' && !enabled ? AbortSignal.abort() : new AbortController().signal,
    },
    scheduledTasks: tasks,
  }
}

test('Feature approval mounts browser ports in the current submit and revokes them on disable', {
  timeout: 30000,
}, async (t) => {
  const id = '@velaros-ai/skill-browser'
  const media = await mkdtemp(join(build, 'browser-approval-'))
  const catalog = await officialArchiveCatalog(root, media, ['browser'])
  // 搜索会刷新发布索引。用本次生成的归档元数据响应，避免误走网络异常回退。
  const published = JSON.parse(
    await readFile(
      join(
        media,
        'features',
        'plugin-archives',
        `manifest-${process.platform}-${process.arch}.json`
      ),
      'utf8'
    )
  )
  let lookups = 0
  let enabled
  let opened = 0
  let closed = 0
  const host = (external) => {
    if (!f.options.features.resourceRoot('browser')) return undefined
    return {
      environment: () => ({}),
      port: () => ({
        isActive: () => false,
        getContext: () => null,
        enterSite: async (url) => {
          opened++
          return { url, workspaceRoot: f.workspace }
        },
        getPageState: async () => ({
          url: 'https://example.com/',
          title: 'Test',
          loadState: 'loaded',
          viewport: null,
          lastNavigationError: null,
        }),
        listPageTargets: async () => ({ targets: [] }),
        listPendingEvents: async () => ({ pending: [] }),
      }),
      close: async () => {
        if (external) closed++
      },
    }
  }
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      if (call === 3) await f.options.features.setEnabled(id, false)
      const code =
        call === 1
          ? requestFeature(input, id)
          : call === 2
            ? execute(
                input,
                `
        import {open} from 'velaros:browser'
        import {open as external} from 'velaros:external-browser'
        import {search} from 'velaros:feature-center'
        console.log('browser-status', (await search({query:'browser'})).items.find(x=>x.id==='${id}').status)
        await open({url:'https://example.com/'})
        await external({url:'https://example.com/'})
      `
              )
            : call === 3
              ? execute(
                  input,
                  `
        import {readFile} from 'node:fs/promises'
        import {join} from 'node:path'
        const index = JSON.parse(await readFile(join(process.env.VELAROS_HOST_DIR,'index.json'),'utf8'))
        console.log('browser-visible',index.capabilities.some(item=>item.module.endsWith('browser')))
      `
                )
              : done(input)
      yield { type: 'text', text: code }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      fixtureBuiltinIds: ['project'],
      fixtureCatalogRoot: catalog,
      fixtureGetPluginManifest: async () => {
        lookups++
        return { baseUrl: 'https://features.example.test/api', value: published }
      },
      fixtureActivation: {
        profile: 'lite',
        enabled: (key, fallback) => (key === id ? (enabled ?? fallback) : fallback),
        setEnabled: (key, value) => {
          assert.equal(key, id)
          enabled = value
        },
      },
      browser: () => host(false),
      externalBrowser: () => host(true),
    }
  )
  await f.options.features.catalog()
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace, 'Use browser after approval'))
  await run.accepted
  await approveFeature(port, id, f.events)
  await run.completed
  assert.match(JSON.stringify(f.frames[1]), /ready /)
  assert.equal(opened, 2, JSON.stringify(f.frames[2]?.materials).slice(-3000))
  assert.ok(lookups > 0)
  assert.match(JSON.stringify(f.frames[2]), /browser-status ready/)
  assert.match(JSON.stringify(f.frames[3]), /browser-visible false/)
  assert.equal(closed, 1)
})

test('Feature approval defers memory bound at the start of the run', {
  timeout: 30000,
}, async (t) => {
  let enabled = false
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? requestFeature(input, 'memory')
            : call === 2
              ? execute(
                  input,
                  `
      import {search} from 'velaros:feature-center'
      console.log('memory-status',(await search({query:'memory'})).items.find(x=>x.id==='memory').status)
    `
                )
              : done(input),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      fixtureBuiltinIds: ['project'],
      fixtureActivation: {
        profile: 'lite',
        enabled: (id, fallback) => (id === 'memory' ? enabled : fallback),
        setEnabled: (_id, value) => {
          enabled = value
        },
      },
      featureAccess: {
        signal: (id) =>
          id === 'memory' && !enabled ? AbortSignal.abort() : new AbortController().signal,
      },
    }
  )
  await f.options.features.catalog()
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace, 'Use memory after approval'))
  await run.accepted
  await approveFeature(port, 'memory', f.events)
  await run.completed
  assert.equal(enabled, true)
  assert.match(JSON.stringify(f.frames[1]), /next-run null/)
  assert.match(JSON.stringify(f.frames[2]), /memory-status next-run/)
})

test('Feature approval refreshes scheduled tasks within one submit', {
  timeout: 30000,
}, async (t) => {
  let reads = 0
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      const code =
        call === 1
          ? requestFeature(input, 'scheduled-tasks')
          : call === 2
            ? execute(
                input,
                `
      import {load} from 'velaros:features';
      import {list} from 'velaros:scheduled-tasks';
      if (!(await load({id:'scheduled-tasks'})).instructions) throw Error('Missing skill');
      console.log('schedule-list', JSON.stringify(await list()));
    `
              )
            : done(input)
      yield { type: 'text', text: code }
      yield { type: 'finish', reason: 'stop' }
    },
    taskApprovalOptions({
      listForProjects: async (projects) => {
        assert.deepEqual(projects(), [f.workspace])
        reads++
        return []
      },
    })
  )
  await f.options.features.catalog()
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace, 'Use project tasks after approval'))
  await run.accepted
  await approveFeature(port, 'scheduled-tasks', f.events)
  await run.completed
  assert.equal(reads, 1, JSON.stringify(f.frames.at(-1)?.materials).slice(-4000))
  assert.match(JSON.stringify(f.frames.at(-1)), /schedule-list \[\]/)
  assert.equal(f.configurations(), 1)
})

test('Declining Feature approval keeps scheduled tasks out of the next frame', {
  timeout: 30000,
}, async (t) => {
  let reads = 0
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      const code =
        call === 1
          ? requestFeature(input, 'scheduled-tasks')
          : call === 2
            ? execute(
                input,
                `
      const {list} = await import('velaros:scheduled-tasks'); await list();
    `
              )
            : done(input)
      yield { type: 'text', text: code }
      yield { type: 'finish', reason: 'stop' }
    },
    taskApprovalOptions({
      listForProjects: async () => {
        reads++
        return []
      },
    })
  )
  await f.options.features.catalog()
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace, 'Look up project tasks'))
  await run.accepted
  await until(async () => (await port.pending('confirmation')).available)
  const { interaction } = await port.pending('confirmation')
  await port.answer(interaction.confirmationId, { approved: false })
  await run.completed
  assert.match(JSON.stringify(f.frames[1]), /declined undefined/)
  assert.equal(f.options.features.isEnabled('scheduled-tasks'), false)
  assert.equal(reads, 0)
  assert.equal(f.frames.length, 3)
})

test('Revoking Feature approval cancels a pending scheduled draft without replay', {
  timeout: 30000,
}, async (t) => {
  let writes = 0
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      const code =
        call === 1
          ? requestFeature(input, 'scheduled-tasks')
          : call === 2
            ? execute(
                input,
                `
      import {createDraft} from 'velaros:scheduled-tasks';
      await createDraft({projectRoot:process.cwd(), name:'test draft', prompt:'hello',schedule:{frequency:'daily', start:'2030-01-02T08:00'}});
    `
              )
            : call === 3
              ? execute(
                  input,
                  `
      import {readFile} from 'node:fs/promises';
      import {join} from 'node:path';
      const index=JSON.parse(await readFile(join(process.env.VELAROS_HOST_DIR,'index.json'),'utf8'));
      console.log('task-visible',index.capabilities.some(item => item.module === 'velaros:scheduled-tasks'));
    `
                )
              : done(input)
      yield { type: 'text', text: code }
      yield { type: 'finish', reason: 'stop' }
    },
    taskApprovalOptions({
      createProjectDraft: async () => {
        writes++
        return 'unexpected'
      },
    })
  )
  await f.options.features.catalog()
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace, 'Prepare a project task'))
  await run.accepted
  await approveFeature(port, 'scheduled-tasks', f.events)
  await until(async () =>
    (await port.pending('confirmation')).interaction?.message.includes('test draft')
  )
  const { interaction } = await port.pending('confirmation')
  await f.options.features.setEnabled('scheduled-tasks', false)
  await run.completed
  assert.equal((await port.pending('confirmation')).available, false)
  assert.equal(writes, 0)
  assert.ok(interaction.confirmationId)
  assert.ok(
    JSON.stringify(f.frames.at(-1)).includes('task-visible false'),
    JSON.stringify(f.events.slice(-12)).slice(-4000)
  )
  assert.equal(f.configurations(), 1)
})

function officialApprovalOptions() {
  const states = new Map()
  return {
    fixtureBuiltinIds: ['project'],
    fixtureActivation: {
      profile: 'lite',
      enabled: (id, fallback) => states.get(id) ?? fallback,
      setEnabled: (id, value) => states.set(id, value),
    },
    fixtureCatalogRoot: join(process.env.VELAROS_TEST_OFFICIAL_ARCHIVES, '../plugins'),
  }
}

test('Feature approval installs Office and respects later revocation', {
  skip: !process.env.VELAROS_TEST_OFFICIAL_ARCHIVES,
  timeout: 120000,
}, async (t) => {
  if (!electronCase) return runOfficeCase(build, import.meta.filename, t.name)
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      if (call === 3) await f.options.features.setEnabled('@velaros-ai/skill-office', false)
      const code =
        call === 1
          ? requestFeature(input, '@velaros-ai/skill-office')
          : call <= 3
            ? execute(
                input,
                `const {createWord}=await import('velaros:office');
      await createWord({outputPath:'${call === 2 ? 'feature-refresh' : 'revoked-office'}.docx',content:'# Approved'});`
              )
            : done(input)
      yield { type: 'text', text: code }
      yield { type: 'finish', reason: 'stop' }
    },
    officialApprovalOptions()
  )
  await f.options.features.catalog()
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace, 'Install and use Office'))
  await run.accepted
  await approveFeature(port, '@velaros-ai/skill-office', f.events)
  await run.completed
  assert.ok(
    (await readFile(join(f.workspace, 'feature-refresh.docx')))
      .subarray(0, 2)
      .equals(Buffer.from('PK'))
  )
  await assert.rejects(readFile(join(f.workspace, 'revoked-office.docx')), { code: 'ENOENT' })
  assert.equal(f.frames.length, 4)
  assert.equal(f.configurations(), 1)
})

test('Feature approval installs MarkItDown and converts a local document within one submit', {
  skip: !process.env.VELAROS_TEST_OFFICIAL_ARCHIVES,
  timeout: 120000,
}, async (t) => {
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      const code =
        call === 1
          ? requestFeature(input, '@velaros-ai/skill-markitdown')
          : call === 2
            ? execute(
                input,
                `import {toMarkdown} from 'velaros:markitdown';
                 await toMarkdown({inputPath:'source.html',outputPath:'result.md'});`
              )
            : done(input)
      yield { type: 'text', text: code }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      ...officialApprovalOptions(),
      fixtureAssistant: false,
      locateMarkItDown: () => {
        const resources = f.options.features.resourceRoot('markitdown')
        return resources ? createMarkItDownLocator({ resourceRoots: [resources] }).resolve() : null
      },
    }
  )
  await writeFile(
    join(f.workspace, 'source.html'),
    '<html><body><h1>Feature approved</h1></body></html>'
  )
  await f.options.features.catalog()
  const port = f.runtime.resolve('session')
  const run = port.submit(request(f.workspace, 'Install and use MarkItDown'))
  await run.accepted
  await approveFeature(port, '@velaros-ai/skill-markitdown', f.events)
  await run.completed
  assert.match(await readFile(join(f.workspace, 'result.md'), 'utf8'), /# Feature approved/)
  assert.equal(f.frames.length, 3)
  assert.equal(f.configurations(), 1)
})
