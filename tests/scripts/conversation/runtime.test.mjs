import assert from 'node:assert/strict'
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { Script } from 'node:vm'

import { createExclusiveSqliteLock } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'
import { nodeRuntimePackages } from '@velaros-ai/velaros/script'
import {
  builtinSkillDirectories,
  BuiltinSkillNames,
  createSkillRegistry,
  skillComposition,
} from '@velaros-ai/velaros/skills'

const root = resolve(import.meta.dirname, '../../..')
await mkdir(join(root, '.velaros/workspace'), { recursive: true })
const build = await mkdtemp(join(root, '.velaros/workspace/platform-test-'))
after(() => rm(build, { recursive: true, force: true }))
const bundle = join(build, 'runtime.mjs')
const result = spawnSync(
  'bun',
  [
    'build',
    'tests/scripts/conversation/fixtures/runtimeEntry.ts',
    '--target=node',
    '--format=esm',
    '--packages=external',
    '--outfile',
    bundle,
  ],
  { cwd: root, encoding: 'utf8' }
)
assert.equal(result.status, 0, result.stderr)
const {
  createConversationRuntime,
  WorkspaceSession,
  ConversationAgentBoard,
  createConversationConfiguration,
  createConversationRunChanges,
  createShellHostRegistry,
  MemoryService,
  AgentFeedbackService,
  ProjectRunCheckpoints,
  resolveStandardNodeExecutable,
} = await import(pathToFileURL(bundle).href)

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
function completionDelta(body, text) {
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
  const instructions = body.messages
    .map((message) =>
      typeof message.content === 'string' ? message.content : JSON.stringify(message.content)
    )
    .join('\n')
  return { role: 'assistant', content: done({ compiledPrompt: instructions }, text) }
}

test(
  'Desktop provider models complete through the current Platform protocol over a real HTTP stream',
  { timeout: 15000 },
  async (t) => {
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
      baseURL: `http://127.0.0.1:${server.address().port}/v1`,
    })
    const configuration = createConversationConfiguration({
      read: () => ({
        chat: { provider: 'deepseek', model: 'deepseek-chat' },
        system: {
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
    const run = f.runtime.resolve('session').submit({}, request(f.workspace, '回答一句话'))
    await run.accepted
    await run.completed
    assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-5)))
    assert(received.length > 0)
    assert(
      received
        .filter((body) => !httpMaterial(body))
        .every((body) =>
          ['exec', 'done'].every((name) => body.tools?.some((tool) => tool.function?.name === name))
        ),
      'Desktop offers execution and explicit completion in the current native protocol'
    )
    assert.equal(received.filter((body) => httpMaterial(body)).length, 0)
    assert.equal(received.length, 1, 'standard delivery uses one business request')
    assert(
      f.events.some(
        (event) =>
          event.payload?.phase === 'accepted' && event.payload.text.includes('HTTP provider answer')
      )
    )
    const telemetry = f.events.findLast(
      (event) => event.payload?.kind === 'usage-telemetry'
    )?.payload
    assert.equal(telemetry?.inputTokens, 1000)
    // 供应商报告的前缀缓存命中随用量带到界面，费用按缓存价算那一截
    assert.equal(telemetry?.cacheReadInputTokens, 600)
    const usage = f.events.find(
      (event) => event.payload?.kind === 'context-usage-estimate'
    )?.payload
    assert.equal(usage?.estimatedTokens, 1000)
    assert.equal(usage?.contextWindow, 128000)
    assert.equal(usage?.usableContextWindow, 128000 - 12000 - 4096)
    assert.equal(usage?.reservedOutputTokens, 12000 + 4096)
    assert.equal(usage?.percent, (1000 / (128000 - 12000 - 4096)) * 100)
  }
)

test(
  'native JSON, Node execution and widget projection preserve blobs while nested templates consume escapes',
  { timeout: 20000 },
  async (t) => {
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
      if (!httpMaterial(body) && businessCalls < programs.length) {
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
        system: { advancedRuntime: { permissionConfirmationMode: 'standard-open' } },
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
    const run = f.runtime
      .resolve('session')
      .submit({}, request(f.workspace, '验证嵌套脚本和原文绑定'))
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
  }
)

test(
  'unknown model capacity learns a real HTTP context rejection and recovers within the same run',
  { timeout: 15000 },
  async (t) => {
    const received = []
    const server = createServer(async (req, res) => {
      const body = JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString())
      received.push(body)
      if (received.length === 1) {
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
    const run = f.runtime.resolve('session').submit({}, request(f.workspace, '检查恢复'))
    await run.accepted
    await run.completed
    assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-5)))
    assert.equal(received.length, 3, 'one rejection, one maintenance and a rebuilt request')
    assert.deepEqual(
      received[1].tools.map((tool) => tool.function.name),
      ['list', 'read', 'submit']
    )
    assert(httpMaterial(received[1], 'context-maintenance'))
    assert(received[2].tools.some((tool) => tool.function.name === 'done'))
    assert(
      f.events.some(
        (event) =>
          event.payload?.phase === 'accepted' && event.payload.text.includes('Recovered answer')
      )
    )
    const usage = f.events.find(
      (event) => event.payload?.kind === 'context-usage-estimate'
    )?.payload
    assert.equal(usage.contextWindow, 160_000)
    assert.equal(usage.usableContextWindow, 160_000 - 12_000 - 4096)
    assert.equal(usage.contextWindowEstimated, undefined)
    const next = await configuration.configure({ sessionId: 'session' }, signal)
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
  }
)

test(
  'the Desktop working window admits a request above 200K when the model has room',
  { timeout: 15000 },
  async (t) => {
    const frames = []
    const model = {
      id: 'large-capacity-model',
      limits: { contextTokens: 1_000_000, inputTokens: 983_904, outputTokens: 12_000 },
      estimate: async (input) => ({
        tokens: input.materials.some((material) => material.origin.startsWith('completion-'))
          ? 1000
          : 260_000,
        precision: 'exact',
        basis: 'test',
      }),
      async *stream(input) {
        const review = input.materials.find((material) => material.origin.startsWith('completion-'))
        if (review) {
          yield { type: 'text', text: JSON.stringify(reviewResponse(review)) }
          yield { type: 'usage', inputTokens: 1000, outputTokens: 20 }
          yield { type: 'finish', reason: 'stop' }
          return
        }
        frames.push(input)
        yield { type: 'text', text: done(input, 'large context accepted') }
        yield { type: 'usage', inputTokens: 260_000, outputTokens: 20 }
        yield { type: 'finish', reason: 'stop' }
      },
    }
    const f = await fixture(t, async function* () {}, {
      configure: async () => ({
        model,
        provider: 'test',
        confirmationMode: 'standard-open',
      }),
    })
    const run = f.runtime.resolve('session').submit({}, request(f.workspace))
    await run.accepted
    await run.completed
    assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-5)))
    assert.equal(frames.length, 1, 'full request fits without a maintenance detour')
    assert.equal(
      f.events.find((event) => event.payload?.kind === 'context-usage-estimate')?.payload
        .estimatedTokens,
      260_000
    )
  }
)

const marker = (request) => {
  // 整理支线带有父任务的历史协议；只有最后一段宿主协议属于当前帧。
  const tag =
    [...request.compiledPrompt.matchAll(/当前帧标记：(@@s[0-9a-z]+)。/g)].at(-1) ??
    request.compiledPrompt.match(/(@@s[0-9a-z]+) execute/)
  assert(tag, 'The real Runtime must own the ScriptAct protocol')
  return tag[1]
}
const done = (request, text = '完成') => `${text}\n${marker(request)} done`
const execute = (request, code) => `${marker(request)} execute\n${code}\n${marker(request)}\n`
const message = (text) => ({ role: 'user', textBlocks: [text], toolCalls: [] })
const request = (workspace, text = '检查工作区') => ({
  sessionId: 'session',
  workspaceRoot: workspace,
  message: message(text),
})
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(check) {
  const end = Date.now() + 10_000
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

test(
  'Desktop console keeps a managed server alive after completion and rejects other-session control',
  { timeout: 20000 },
  async (t) => {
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
    const run = f.runtime
      .resolve('session')
      .submit({}, request(f.workspace, 'Start a persistent server'))
    await run.accepted
    await run.completed
    assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-6)))
    const tasks = await f.shells.listBackgroundTasks({ sessionId: 'session', onlyRunning: true })
    assert.equal(tasks.length, 1, f.frames[1]?.compiledPrompt)
    const taskId = tasks[0].id
    let output = ''
    for (let attempt = 0; attempt < 30 && !output.includes('console-alive'); attempt++) {
      output = (await f.shells.readConsoleOutput({ sessionId: 'session', taskId })).text
      if (!output.includes('console-alive'))
        await new Promise((resolve) => setTimeout(resolve, 100))
    }
    assert.match(output, /console-alive/)
    await assert.rejects(
      f.shells.terminateBackgroundTask({ sessionId: 'foreign', taskId, force: true }),
      /不属于/
    )
    const stopped = await f.shells.terminateBackgroundTask({
      sessionId: 'session',
      taskId,
      force: true,
    })
    assert.equal(stopped.terminated, true)
    assert.equal(
      (await f.shells.listBackgroundTasks({ sessionId: 'session', onlyRunning: true })).length,
      0
    )
  }
)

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
    estimate: async () => ({ tokens: 1000, precision: 'exact', basis: 'test' }),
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
  const skills = createSkillRegistry({
    directory: store,
    nodeVersion: process.versions.node,
    builtins: [
      ...builtinSkillDirectories(),
      ...['problem-feedback', 'office', 'computeruse'].map((id) =>
        join(root, 'resources/skills', id)
      ),
    ],
    packages: nodeRuntimePackages.defaults(),
    lock: createExclusiveSqliteLock(() => new DatabaseSync(join(store, 'lock.sqlite'))),
    installer: { install: async () => assert.fail('unexpected installation') },
  })
  const options = {
    skills,
    nodeExecutable: resolveStandardNodeExecutable(),
    shells,
    dataDir: join(directory, 'state'),
    workspace: () => workspace,
    shellRoot: () => directory,
    browser: () => ({
      mode: 'external',
      port: () => ({ isActive: () => false, getContext: () => null }),
      environment: () => ({}),
    }),
    configure: async () => {
      configurations++
      return {
        model,
        confirmationMode: 'standard-open',
        completionPolicy: overrides.fixtureCompletionPolicy?.() ?? 'standard',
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
    // 后台任务结束通知会异步释放 Skill 租约；Windows 不允许删除尚在收尾的锁库。
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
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

test(
  'Desktop continues past the former hourly token quota and reopens with usage history intact',
  { timeout: 30000 },
  async (t) => {
    const f = await fixture(t, async function* (frame, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(frame, "console.log('continue after high usage')")
            : done(frame, 'Continued.'),
      }
      yield { type: 'usage', inputTokens: call === 1 ? 31_000_000 : 10, outputTokens: 5 }
      yield { type: 'finish', reason: 'stop' }
    })
    const run = f.runtime.resolve('session').submit({}, request(f.workspace))
    await run.accepted
    await run.completed
    assert.equal(f.frames.length, 2)
    assert.equal(f.events.at(-1).payload.kind, 'done')
    assert(!f.events.some((event) => event.payload?.kind === 'model-wait'))
    await f.runtime.close()
    const { createRuntime } = await import('@velaros-ai/velaros')
    const historyRuntime = await createRuntime({
      dataDir: join(f.options.dataDir, createHash('sha256').update('session').digest('hex')),
      project: false,
      agents: false,
      search: false,
      memory: false,
    })
    try {
      const history = await historyRuntime.trace('session')
      assert(history.turns.some((turn) => turn.modelAccounting.usage.inputTokens === 31_000_000))
    } finally {
      await historyRuntime.close()
    }
    const reopened = createConversationRuntime(f.options)
    t.after(() => reopened.close())
    const continuation = reopened
      .resolve('session')
      .submit({}, request(f.workspace, 'Continue the same work.'))
    await continuation.accepted
    await continuation.completed
    assert.equal(f.frames.length, 3)
    assert.equal(f.events.at(-1).payload.kind, 'done')
  }
)

test(
  'Desktop workers inherit project and Skill capabilities and continue past their former token quota',
  { timeout: 30000 },
  async (t) => {
    const f = await fixture(t, async function* (frame, _signal, call) {
      let text
      if (call === 1)
        text = execute(
          frame,
          `
        import {profiles,start,wait} from 'velaros:agents';
        import {writeFile} from 'node:fs/promises';
        await writeFile('worker-profiles.json', JSON.stringify(await profiles()));
        const job = await start({task:'Run the controlled child work and return.'});
        await writeFile('worker-result.json', JSON.stringify(await wait({id:job.id})));
      `
        )
      else if (call === 2)
        text = execute(
          frame,
          "import {load} from 'velaros:skills'; console.log((await load({name:'@velaros-ai/skill-office'})).skill.name); console.log('child continues after high usage')"
        )
      else text = done(frame, call === 3 ? 'Child finished.' : 'Parent finished.')
      yield { type: 'text', text }
      yield { type: 'usage', inputTokens: call === 2 ? 5_000_000 : 10, outputTokens: 5 }
      yield { type: 'finish', reason: 'stop' }
    })
    const skills = skillComposition.select(
      await f.options.skills.list(),
      [],
      [BuiltinSkillNames.browser]
    )
    const run = f.runtime
      .resolve('session')
      .submit({}, { ...request(f.workspace), skills, reasoningLevel: 'xhigh' })
    await run.accepted
    await run.completed
    assert.equal(f.events.at(-1).payload.kind, 'done')
    assert.equal(f.frames.length, 4)
    assert.match(f.frames[1].instructions, /执行代码首行用简体中文注释说明用途/)
    assert.doesNotMatch(f.frames[1].instructions, /子任务说明首行写具体短标题/)
    for (const frame of [f.frames[0], f.frames[1]]) {
      assert.match(frame.instructions, /默认由当前 agent 直接完成任务/)
      assert.match(frame.instructions, /单次搜索、读几个文件、局部修改不先派子 agent 调研/)
      assert.match(frame.instructions, /不猜测成功，不隐藏失败/)
      assert.match(frame.instructions, /完整门禁遵守项目及运行时要求/)
      assert.match(frame.instructions, /允许主动委派/)
      assert.match(frame.instructions, /执行策略（xhigh）/)
      assert.equal(frame.instructions.split('执行策略（').length - 1, 1)
    }
    assert.match(f.frames[1].instructions, /子任务只在本次分配范围内理解全貌/)
    assert.match(f.frames[1].instructions, /面向用户的回复使用简体中文/)
    assert.match(f.frames[1].instructions, /当前是项目工作区/)
    const [worker] = JSON.parse(await readFile(join(f.workspace, 'worker-profiles.json'), 'utf8'))
    assert.equal(worker.name, 'worker')
    for (const field of ['modelCalls', 'modelTokens', 'turns']) assert(worker[field] > 31_000_000)
    for (const module of [
      'velaros:project',
      'velaros:code',
      'velaros:images',
      'velaros:browser',
      'velaros:devtools',
      'velaros:cdp',
      'velaros:skills',
      'velaros:office-documents',
    ])
      assert(worker.modules.includes(module), module)
    assert(!worker.modules.includes('velaros:computer'))
    const result = JSON.parse(await readFile(join(f.workspace, 'worker-result.json'), 'utf8'))
    assert.equal(result.status, 'completed', JSON.stringify(result))
    const agentNotices = f.events.filter((event) => event.kind === 'conversation-agent')
    const activity = agentNotices.at(-1)?.payload.activity ?? []
    assert(
      activity.some(
        (item) => item.kind === 'conversation-script' && item.payload.status === 'succeeded'
      ),
      JSON.stringify(agentNotices)
    )
    assert(
      activity.some(
        (item) =>
          item.kind === 'conversation-text' && item.payload.text.trim() === 'Child finished.'
      ),
      JSON.stringify(activity)
    )
  }
)

test(
  'Desktop context maintenance continues past its former token and call quotas',
  { timeout: 45000 },
  async (t) => {
    let maintenanceCalls = 0
    const f = await fixture(
      t,
      async function* (frame, _signal, call) {
        const view = JSON.parse(
          frame.materials.find((material) => material.origin === 'runtime-view').text
        )
        const maintenance = view.partitions.runtime?.modelTool
        let text
        if (call === 1)
          text = execute(
            frame,
            `import {memory} from 'velaros:system'; export default ${JSON.stringify({ namespace: 'velaros:system-memory', operation: 'organize', input: { focus: 'Preserve the test task and continue.' } })};`
          )
        else if (maintenance?.kind === 'context-maintenance') {
          maintenanceCalls++
          assert(maintenanceCalls <= 27, 'maintenance must complete after its accepted patch')
          if (maintenanceCalls <= 25)
            text = execute(
              frame,
              `export default ${JSON.stringify({ progress: maintenanceCalls })};`
            )
          else if (maintenanceCalls === 26)
            text = execute(
              frame,
              `import {submit} from 'velaros:context-materials'; export default ${JSON.stringify({ namespace: 'velaros:context-materials', operation: 'submit', input: { baseRevision: maintenance.baseRevision, summary: 'The controlled task requested context maintenance.', unresolved: [] } })};`
            )
          else text = done(frame, 'Maintenance finished.')
        } else text = done(frame, 'Continued after maintenance.')
        yield { type: 'text', text }
        yield {
          type: 'usage',
          inputTokens: maintenanceCalls === 1 ? 2_000_000 : 10,
          outputTokens: 5,
        }
        yield { type: 'finish', reason: 'stop' }
      },
      {
        nodeExecutable: undefined,
        skills: undefined,
        // 本例测真实模型预算和整理发布；固定 JSON 程序经真实 Kernel 派发，不依赖操作系统的只读进程支持。
        runner: {
          async run(program, dispatch, _onLog, signal) {
            signal.throwIfAborted()
            const statement = program.source.match(/export default (\{.*\});?\s*$/s)
            assert(statement, program.source)
            const input = JSON.parse(statement[1])
            if (!input.namespace) return { ok: true, logs: [], value: input }
            assert(program.operations[input.namespace]?.includes(input.operation))
            const result = await dispatch({ callId: 1, ...input }, () => () => {})
            return { ok: !result.error, logs: [], ...result }
          },
        },
      }
    )
    const run = f.runtime
      .resolve('session')
      .submit({}, request(f.workspace, 'Organize the current task and continue.'))
    await run.accepted
    await run.completed
    assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-8)))
    assert.equal(maintenanceCalls, 27)
    assert.equal(f.frames.length, 29)
    const finalView = JSON.parse(
      f.frames.at(-1).materials.find((material) => material.origin === 'runtime-view').text
    )
    assert.equal(
      finalView.memoryStatus.maintenance.lastAttempt.status,
      'applied',
      JSON.stringify(finalView.memoryStatus.maintenance.lastAttempt)
    )
  }
)

test('Desktop completion policy changes on the next submission in the same workspace and survives reopening', async (t) => {
  let policy = 'standard'
  const f = await fixture(
    t,
    async function* (frame) {
      yield { type: 'text', text: done(frame, 'Ready.') }
      yield { type: 'finish', reason: 'stop' }
    },
    { fixtureCompletionPolicy: () => policy }
  )
  for (const [selected, expectedVerified, expectedReviews] of [
    ['standard', false, 0],
    ['model-review', true, 2],
    ['standard', false, 2],
  ]) {
    policy = selected
    const run = f.runtime.resolve('session').submit({}, request(f.workspace, 'Reply with Ready.'))
    await run.accepted
    await run.completed
    assert.equal(f.events.at(-1).payload.kind, 'done')
    const verification = f.events.findLast(
      (event) => event.payload?.kind === 'verification'
    ).payload
    assert.equal(verification.completed, true)
    assert.equal(verification.verified, expectedVerified)
    assert.equal(f.reviewFrames.length, expectedReviews)
    if (expectedVerified) assert.equal(verification.scope, 'independent-model-review')
  }
  assert.equal(f.configurations(), 3)
})

test('explicit Desktop independent review repairs a missing artifact and accounts for every review request', async (t) => {
  const expected = [
    ['code', 'file:main.mjs', 'export const answer = 42'],
    ['guide', 'file:README.md', 'Call answer to obtain 42'],
    ['example', 'file:demo.mjs', 'console.log(answer)'],
  ]
  const f = await fixture(
    t,
    async function* (frame, _signal, call) {
      if (call === 1)
        yield {
          type: 'text',
          text: execute(
            frame,
            "import {writeFile} from 'node:fs/promises'; await Promise.all([writeFile('main.mjs','export const answer = 42'),writeFile('README.md','Call answer to obtain 42')]);"
          ),
        }
      else if (call === 3) {
        assert.match(frame.compiledPrompt, /demo\.mjs/)
        yield {
          type: 'text',
          text: execute(
            frame,
            "import {writeFile} from 'node:fs/promises'; await writeFile('demo.mjs','console.log(answer)');"
          ),
        }
      } else
        yield {
          type: 'text',
          text: done(frame, 'The implementation, guide and example are ready.'),
        }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      fixtureCompletionPolicy: () => 'model-review',
      fixtureReview(phase) {
        const material = JSON.parse(phase.text)
        if (phase.origin === 'completion-requirements')
          return {
            complete: true,
            requirements: expected.map(([id, identity]) => ({
              id,
              label: id,
              evidenceKind: 'artifact',
              artifacts: [identity],
              anchors: [
                {
                  sourceId: material.originalInputs[0].ref.id,
                  quote: material.originalInputs[0].text,
                },
              ],
            })),
          }
        return {
          requirementsComplete: true,
          checks: material.required.map((requirement) => ({
            id: requirement.id,
            status: 'passed',
            reason: 'The complete fixture artifact exists.',
            evidence: requirement.artifacts.map((identity) => ({
              identity,
              quote: material.materials.find((entry) => entry.identity === identity).text,
            })),
          })),
        }
      },
    }
  )
  const run = f.runtime
    .resolve('session')
    .submit({}, request(f.workspace, 'Create main.mjs, README.md and demo.mjs.'))
  await run.accepted
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-8)))
  assert.equal(f.frames.length, 4)
  assert.equal(
    f.reviewFrames.length,
    3,
    'missing file blocks before a verdict request is dispatched'
  )
  for (const [, identity, text] of expected)
    assert.equal(await readFile(join(f.workspace, identity.slice(5)), 'utf8'), text)
  const verification = f.events
    .filter((event) => event.payload?.kind === 'verification')
    .map((event) => event.payload)
  assert.deepEqual(
    verification.map((event) => event.verified),
    [false, true]
  )
  assert.equal(verification.at(-1).scope, 'independent-model-review')
  assert(
    verification
      .at(-1)
      .checks.every(
        (check) => check.proofRef && check.requirement && check.applicability === 'current'
      )
  )
  const ledger = new Map(
    f.events
      .filter((event) => event.payload?.kind === 'usage-telemetry')
      .map((event) => [event.payload.requestId, event.payload])
  )
  assert.equal(ledger.size, 7)
  assert.equal([...ledger.values()].filter((row) => row.coverage === 'known').length, 3)
  assert.equal([...ledger.values()].filter((row) => row.coverage === 'unknown').length, 4)
})

test(
  'native blobs reach Desktop cards and preserve the exact text used by a real program',
  { timeout: 30000 },
  async (t) => {
    const original = '// original text\n`${literal}` **unchanged** <article>原文</article>'
    const f = await fixture(
      t,
      async function* (_input, _signal, call) {
        assert(call <= 2)
        if (call === 1) {
          yield {
            type: 'tool-call',
            value: { id: 'blob-source', name: 'blobs', input: { name: 'content', text: original } },
          }
          yield {
            type: 'tool-call',
            value: {
              id: 'use-source',
              name: 'exec',
              input: {
                code: "// 保存绑定原文\nimport {blobs} from 'velaros:program';import {writeFile} from 'node:fs/promises';await writeFile('bound.txt',blobs.content);console.log('saved');",
              },
            },
          }
        } else
          yield {
            type: 'tool-call',
            value: { id: 'finish', name: 'done', input: { message: '原文已保存。' } },
          }
        yield { type: 'finish', reason: 'stop' }
      },
      { fixtureNativeTools: true }
    )
    const run = f.runtime
      .resolve('session')
      .submit({}, request(f.workspace, 'Save the supplied source text exactly.'))
    await run.accepted
    await run.completed
    assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-5)))
    assert.equal(await readFile(join(f.workspace, 'bound.txt'), 'utf8'), original)
    const cards = f.events
      .filter((event) => event.kind === 'conversation-script')
      .map((event) => event.payload)
    const blobs = cards.filter((card) => card.kind === 'blobs')
    assert.deepEqual(
      blobs.map((card) => card.status),
      ['writing', 'queued', 'succeeded']
    )
    assert.equal(blobs.at(-1).source, original)
    const executed = cards.filter((card) => card.kind === 'execute').at(-1)
    assert.equal(executed.status, 'succeeded', JSON.stringify(cards))
    assert.equal(
      new Set(cards.filter((card) => card.kind === 'execute').map((card) => card.id)).size,
      1
    )
    assert.notEqual(blobs.at(-1).id, executed.id)
    assert.match(executed.processOutput, /saved/u)
  }
)

test(
  'native Node submits a protected project transaction without extra project reads',
  {
    timeout: 30000,
  },
  async (t) => {
    const code = `import {readFile,writeFile} from 'node:fs/promises';
import {edit,undo} from 'velaros:project';
const before = await Promise.all(['a.txt','b.txt'].map(path=>readFile(path,'utf8')));
const changed = await edit({steps:['a.txt','b.txt'].map((path,i)=>({action:'write',path,expectedText:before[i],text:before[i]+'updated'}))});
if ((await readFile('a.txt','utf8')) !== before[0]+'updated') throw new Error('not applied');
await undo({changeRef:changed.changeRef});
await writeFile('a.txt','external');
try {
 await edit({steps:[{action:'write',path:'new.txt',expectedText:null,text:'new'}, {action:'write',path:'a.txt',expectedText:before[0],text:'unsafe'}]});
 throw new Error('stale write accepted');
} catch(error) { if(error.code !== 'BASE_REVISION_MISMATCH') throw error; }
console.log('protected transaction and undo verified');`
    const f = await fixture(
      t,
      async function* (_input, _signal, call) {
        assert(call <= 2)
        yield {
          type: 'tool-call',
          value:
            call === 1
              ? { id: 'protected-edit', name: 'exec', input: { code } }
              : { id: 'finish', name: 'done', input: { message: '事务验证完成。' } },
        }
        yield { type: 'finish', reason: 'stop' }
      },
      { fixtureNativeTools: true }
    )
    await writeFile(join(f.workspace, 'a.txt'), 'original a\n')
    await writeFile(join(f.workspace, 'b.txt'), 'original b\r\n')
    const run = f.runtime
      .resolve('session')
      .submit({}, request(f.workspace, 'Verify one protected transaction and undo.'))
    await run.accepted
    await run.completed
    const executed = f.events
      .filter((event) => event.kind === 'conversation-script' && event.payload.kind === 'execute')
      .at(-1)?.payload
    assert.equal(executed?.status, 'succeeded', JSON.stringify(executed))
    assert.match(executed.processOutput, /protected transaction and undo verified/u)
    assert.equal(await readFile(join(f.workspace, 'a.txt'), 'utf8'), 'external')
    assert.equal(await readFile(join(f.workspace, 'b.txt'), 'utf8'), 'original b\r\n')
    await assert.rejects(readFile(join(f.workspace, 'new.txt')), { code: 'ENOENT' })
    const calls = executed.calls.filter((call) => call.moduleId === 'velaros:project')
    assert.deepEqual(
      calls.map((call) => call.operation),
      ['edit', 'undo', 'edit']
    )
  }
)

test(
  'Desktop sends through the real ScriptAct loop, edits a file, runs a command, streams and restores context',
  { timeout: 30000 },
  async (t) => {
    const f = await fixture(t, async function* (input, _signal, call) {
      if (call === 1) {
        yield {
          type: 'text',
          text: execute(
            input,
            "import {read,edit} from 'velaros:project';import {execaCommand} from 'execa';import {output} from 'velaros';const [file]=(await read({files:[{path:'hello.txt'}]})).files;if(file.text!=='before\\n')throw new Error('unexpected text');await edit({steps:[{action:'replace',path:'hello.txt',oldText:'before',newText:'after'}]});output((await execaCommand('printf verified > shell-proof.txt',{shell:true})).exitCode);"
          ),
        }
      } else yield { type: 'text', text: done(input, `回答 ${call}`) }
      yield { type: 'finish', reason: 'stop' }
    })
    await writeFile(join(f.workspace, 'hello.txt'), 'before\n')
    const port = f.runtime.resolve('session')
    const run = port.submit({}, request(f.workspace))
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
    assert(
      f.events.some(
        (event) => event.kind === 'conversation-text' && event.payload.phase === 'preview'
      )
    )
    assert(
      f.events.some(
        (event) => event.kind === 'conversation-text' && event.payload.phase === 'accepted'
      )
    )
    const scripts = f.events.filter((event) => event.kind === 'conversation-script')
    const calls = scripts.flatMap((event) => event.payload.calls)
    assert(
      calls.some(
        (call) =>
          call.moduleId === 'velaros:project' &&
          call.operation === 'edit' &&
          call.status === 'succeeded'
      )
    )
    assert(scripts.some((event) => event.payload.status === 'succeeded' && event.payload.source))
    assert.equal(
      new Set(scripts.map((event) => JSON.stringify(event.payload))).size,
      scripts.length,
      'unchanged script cards are delivered once'
    )
    const { createRuntime } = await import('@velaros-ai/velaros')
    const historyRuntime = await createRuntime({
      dataDir: join(f.options.dataDir, createHash('sha256').update('session').digest('hex')),
      project: false,
      agents: false,
      search: false,
      memory: false,
    })
    try {
      const history = await historyRuntime.trace('session')
      assert(
        history.turns.some((turn) =>
          turn.invocations.some(
            (call) =>
              call.summary.moduleId === 'velaros:project' &&
              call.summary.operation === 'edit' &&
              call.summary.status === 'succeeded'
          )
        ),
        'execution history is readable after the execution owner closed, without a model'
      )
    } finally {
      await historyRuntime.close()
    }
    assert.equal((await port.status()).running, false)
    await f.runtime.close()
    const reopened = createConversationRuntime(f.options)
    t.after(() => reopened.close())
    const continuation = reopened
      .resolve('session')
      .submit({}, request(f.workspace, '还记得之前的任务吗'))
    await continuation.accepted
    await continuation.completed
    assert.equal(f.configurations(), 2, 'each send refreshes the host model configuration')
    assert(
      JSON.stringify(f.frames.at(-1)).includes('检查工作区'),
      'original user input survives runtime close/reopen'
    )
  }
)

test('ordinary text and links complete without control calls or protocol repair', async (t) => {
  let calls = 0
  const reply = '普通回复。\n[示例链接](https://example.com)'
  const f = await fixture(t, async function* () {
    calls++
    yield { type: 'text', text: reply }
    yield { type: 'finish', reason: 'stop' }
  })
  const run = f.runtime.resolve('session').submit({}, request(f.workspace))
  await run.accepted
  await run.completed
  assert.equal(calls, 1)
  assert.equal(f.events.at(-1).payload.kind, 'done')
  const texts = f.events.filter((event) => event.kind === 'conversation-text')
  assert.equal(texts.at(-1).payload.phase, 'accepted')
  assert.equal(texts.at(-1).payload.text, reply)
  assert(!texts.some((event) => event.payload.phase === 'rejected'))
  assert(!f.events.some((event) => event.kind === 'conversation-script'))
})

test('invalid control calls retain text and links before a repaired answer is committed', async (t) => {
  const reply = '保留正文。\n[示例链接](https://example.com)'
  const f = await fixture(t, async function* (input, _signal, call) {
    if (call === 1) yield { type: 'text', text: `${reply}\n` }
    yield {
      type: 'text',
      text: call === 1 ? `${marker(input)} execute({broken})\n` : done(input, 'accepted answer'),
    }
    yield { type: 'finish', reason: 'stop' }
  })
  const run = f.runtime.resolve('session').submit({}, request(f.workspace))
  await run.accepted
  await run.completed
  const rejected = f.events.find(
    (event) => event.kind === 'conversation-text' && event.payload.phase === 'rejected'
  )
  assert(rejected)
  assert.equal(rejected.payload.text.trim(), reply)
  const accepted = f.events.filter(
    (event) => event.kind === 'conversation-text' && event.payload.phase === 'accepted'
  )
  assert.equal(accepted.length, 1)
  assert(accepted[0].payload.text.includes('accepted answer'))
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
  const run = f.runtime.resolve('session').submit({}, request(f.workspace))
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
  // eslint-disable-next-line require-yield -- 模型一个字也不吐，只等取消
  const f = await fixture(t, async function* (_input, signal) {
    await new Promise((resolve) => {
      if (signal.aborted) resolve()
      else signal.addEventListener('abort', resolve, { once: true })
    })
    signal.throwIfAborted()
  })
  const port = f.runtime.resolve('session')
  const run = port.submit({}, request(f.workspace))
  await run.accepted
  assert.throws(() => port.submit({}, request(f.workspace)), /正在运行/)
  assert.equal((await port.cancel()).aborted, true)
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'aborted')
  assert.equal((await port.status()).running, false)
})

test(
  'confirmation identity is checked and user approval resumes the same execution',
  { timeout: 30000 },
  async (t) => {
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
    const run = port.submit({}, request(f.workspace))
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
  }
)

test(
  'a choice question becomes a choice card and the answer reaches the script as chosen ids',
  { timeout: 30000 },
  async (t) => {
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
    const run = port.submit({}, { ...request(f.workspace), locale: 'en-US' })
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
    await port.answer(pending.interaction.confirmationId, { choices: ['staging'] })
    await run.completed
    assert.equal(f.events.at(-1).payload.kind, 'done')
  }
)

test('shutdown during asynchronous setup cancels admission and closes newly-created resources', async (t) => {
  let release
  const barrier = new Promise((resolve) => {
    release = resolve
  })
  let closed = false
  const f = await fixture(t, async function* () {}, {
    open: async () => {
      await barrier
      return {
        session: { cancel() {} },
        close: async () => {
          closed = true
        },
      }
    },
  })
  const run = f.runtime.resolve('session').submit({}, request(f.workspace))
  await pause(50)
  const closing = f.runtime.close()
  release()
  await assert.rejects(run.accepted)
  await closing
  assert.equal(closed, true)
})

test(
  'guidance skips a waiting question and resumes with the new direction',
  { timeout: 30000 },
  async (t) => {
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
    const run = port.submit({}, request(f.workspace))
    await run.accepted
    await until(async () => (await port.pending('confirmation')).available)
    const pending = await port.pending('confirmation')
    await port.guidance({ ...message('跳过选择，改查网络'), messageId: 'skip-guidance' })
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
  }
)

test(
  'async script completion updates its old card while the next model turn is still running',
  { timeout: 30000 },
  async (t) => {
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
    const run = f.runtime.resolve('session').submit({}, request(f.workspace))
    await run.accepted
    await run.completed
    assert.equal(f.events.at(-1).payload.kind, 'done')
    assert.ok(f.frames.length >= 2)
  }
)

test('model budget waiting is visible before stop and never reports a network reconnect', async (t) => {
  const retryAfterMs = 16 * 60 * 60 * 1000
  const f = await fixture(t, async function* () {}, {
    open: async () => ({
      session: {
        async *submit() {
          yield {
            type: 'input',
            source: 'submit',
            runId: 'limited',
            ref: { sessionId: 'session', id: 'input' },
          }
          yield { type: 'throttled', runId: 'limited', retryAfterMs }
          yield { type: 'state', runId: 'limited', status: 'cancelled' }
        },
      },
      close: async () => {},
    }),
  })
  const started = Date.now()
  const run = f.runtime.resolve('session').submit({}, request(f.workspace))
  await run.accepted
  await run.completed
  const waiting = f.events.find((event) => event.payload?.modelWait)
  assert.equal(waiting.payload.kind, 'phase')
  assert(waiting.payload.modelWait.retryAt >= started + retryAfterMs)
  assert.match(waiting.payload.modelWait.message, /960/)
  assert.equal(
    f.events.some((event) => event.payload?.kind === 'reconnecting'),
    false
  )
  assert.equal(f.events.at(-1).payload.kind, 'aborted')
})

test('a changed workspace fails admission instead of reopening context on a different resource', async (t) => {
  const f = await fixture(t, async function* (input) {
    yield { type: 'text', text: done(input) }
    yield { type: 'finish', reason: 'stop' }
  })
  const first = f.runtime.resolve('session').submit({}, request(f.workspace))
  await first.accepted
  await first.completed
  const other = join(f.workspace, 'another')
  await mkdir(other)
  const second = f.runtime.resolve('session').submit({}, request(other))
  await assert.rejects(second.accepted, /工作区已经变化/)
  await assert.rejects(second.completed, /工作区已经变化/)
})

test(
  'live guidance queues until the current model finishes and applies FIFO once while preserving the current tools',
  { timeout: 30000 },
  async (t) => {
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
    const run = port.submit({}, request(f.workspace))
    try {
      await run.accepted
      await until(() => firstSignal !== undefined)
      await Promise.all([
        port.guidance({ ...message('请先核对蓝鲸颜色'), messageId: 'guidance-1' }),
        port.guidance({ ...message('然后核对海豚颜色'), messageId: 'guidance-2' }),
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
      assert.equal(
        await readFile(join(f.workspace, 'current-guidance-tool.txt'), 'utf8'),
        'executed'
      )
    } finally {
      release()
      await port.cancel()
      await run.completed
    }
  }
)

test(
  'stop still cancels the current model with queued guidance and retains unapplied input',
  { timeout: 15000 },
  async (t) => {
    let firstSignal
    // eslint-disable-next-line require-yield -- 模型保持请求在途，直到用户明确停止。
    const f = await fixture(t, async function* (_input, signal) {
      firstSignal = signal
      await new Promise((resolve) => {
        if (signal.aborted) resolve()
        else signal.addEventListener('abort', resolve, { once: true })
      })
      signal.throwIfAborted()
    })
    const port = f.runtime.resolve('session')
    const run = port.submit({}, request(f.workspace))
    try {
      await run.accepted
      await until(() => firstSignal !== undefined)
      await port.guidance({ ...message('停止后保留方向'), messageId: 'queued-before-stop' })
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
  }
)

test('a failed state before the first model turn never confirms input admission', async (t) => {
  let closed = false
  let admitted = false
  const f = await fixture(t, async function* () {}, {
    open: async () => ({
      session: {
        trace: async () => ({ executions: [], invocations: [], records: [] }),
        context: { inspect: async () => ({ cursor: 1, protected: [{}] }) },
        async *submit() {
          yield { type: 'error', runId: 'failed', message: 'context unavailable' }
          yield { type: 'state', runId: 'failed', status: 'failed' }
        },
      },
      close: async () => {
        closed = true
      },
    }),
  })
  const run = f.runtime.resolve('session').submit({}, request(f.workspace), () => {
    admitted = true
  })
  await assert.rejects(run.accepted, /context unavailable/)
  await assert.rejects(run.completed, /context unavailable/)
  assert.equal(admitted, false)
  assert.equal(closed, true)
})

test('every run end notifies settled listeners, whether it succeeded or failed', async (t) => {
  const settled = []
  const succeeding = await fixture(t, async function* (input) {
    yield { type: 'text', text: done(input) }
    yield { type: 'finish', reason: 'stop' }
  })
  const unsubscribe = succeeding.runtime.subscribeRunSettled((sessionId) => settled.push(sessionId))
  const run = succeeding.runtime.resolve('session').submit({}, request(succeeding.workspace))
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
          yield { type: 'error', runId: 'failed', message: 'context unavailable' }
          yield { type: 'state', runId: 'failed', status: 'failed' }
        },
      },
      close: async () => {},
    }),
  })
  failing.runtime.subscribeRunSettled((sessionId) => settled.push(`failed:${sessionId}`))
  const failed = failing.runtime.resolve('session').submit({}, request(failing.workspace))
  await assert.rejects(failed.completed, /context unavailable/)
  await assert.rejects(failed.accepted, /context unavailable/)
  assert.deepEqual(settled, ['session', 'failed:session'])
})

test('every run end reports its outcome with what the run said, keyed by the message it handled', async (t) => {
  const outcomes = []
  const succeeding = await fixture(t, async function* (input) {
    yield { type: 'text', text: done(input, '订单 42 已发货') }
    yield { type: 'finish', reason: 'stop' }
  })
  succeeding.runtime.subscribeRunOutcome((outcome) => outcomes.push(outcome))
  assert.equal(succeeding.runtime.isRunning('session'), false)
  const withId = request(succeeding.workspace, '查订单')
  withId.message.messageId = 'peer-1'
  const run = succeeding.runtime.resolve('session').submit({}, withId)
  assert.equal(succeeding.runtime.isRunning('session'), true)
  await run.accepted
  await run.completed
  assert.equal(succeeding.runtime.isRunning('session'), false)
  assert.equal(outcomes.length, 1)
  assert.equal(outcomes[0].sessionId, 'session')
  assert.equal(outcomes[0].messageId, 'peer-1')
  assert.equal(outcomes[0].status, 'completed')
  assert.match(outcomes[0].answer, /订单 42 已发货/)
  assert.equal(outcomes[0].reason, null)

  const failing = await fixture(t, async function* () {}, {
    open: async () => ({
      session: {
        trace: async () => ({ executions: [], invocations: [], records: [] }),
        context: { inspect: async () => ({ cursor: 1, protected: [{}] }) },
        async *submit() {
          yield { type: 'error', runId: 'failed', message: 'context unavailable' }
          yield { type: 'state', runId: 'failed', status: 'failed' }
        },
      },
      close: async () => {},
    }),
  })
  failing.runtime.subscribeRunOutcome((outcome) => outcomes.push(outcome))
  const failed = failing.runtime.resolve('session').submit({}, request(failing.workspace))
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
    }),
  })
  const port = f.runtime.resolve('session')
  const run = port.submit({}, request(f.workspace))
  await run.accepted
  assert.equal(
    f.events.some((event) => event.payload?.kind === 'turn-start'),
    false
  )
  await port.guidance({ ...message('new direction'), messageId: 'retained-guide' })
  await until(async () => (await port.status()).queuedInputs === 1)
  assert.equal(
    f.events.some((event) => event.payload?.kind === 'input-applied'),
    false
  )
  const receipt = await port.cancel()
  await run.completed
  assert.deepEqual(receipt, { aborted: true, retainedInputIds: ['retained-guide'] })
})

test('Desktop retains workspace binding and project access across submissions', async (t) => {
  const f = await fixture(t, async function* (input, _signal, call) {
    yield {
      type: 'text',
      text:
        call === 2
          ? execute(
              input,
              "import {read} from 'velaros:project';import {output} from 'velaros';output(await read({files:[{path:'proof.txt'}]}));"
            )
          : done(input),
    }
    yield { type: 'finish', reason: 'stop' }
  })
  await writeFile(join(f.workspace, 'proof.txt'), 'project-capability-available')
  const port = f.runtime.resolve('session')
  const first = port.submit({}, request(f.workspace))
  await first.accepted
  await first.completed
  const enabled = port.submit({}, request(f.workspace))
  await enabled.accepted
  await enabled.completed
  assert(JSON.stringify(f.frames.at(-1)).includes('project-capability-available'))
  const other = join(f.workspace, 'other')
  await mkdir(other)
  const changed = port.submit({}, request(other))
  await assert.rejects(changed.accepted, /工作区已经变化/)
  await assert.rejects(changed.completed, /工作区已经变化/)
})

test('Desktop project transactions reject symlink and parent-directory escapes', async (t) => {
  const f = await fixture(t, async function* (input, _signal, call) {
    yield {
      type: 'text',
      text:
        call <= 2
          ? execute(
              input,
              `import {edit} from 'velaros:project';console.log(JSON.stringify(await edit({steps:[{action:'write',path:${JSON.stringify(
                call === 1 ? '../outside/boundary-proof.txt' : 'escape/boundary-proof.txt'
              )},text:'escaped'}]})));`
            )
          : done(input),
    }
    yield { type: 'finish', reason: 'stop' }
  })
  const outside = join(f.workspace, '../outside')
  await mkdir(outside)
  await symlink(outside, join(f.workspace, 'escape'))
  const run = f.runtime.resolve('session').submit({}, request(f.workspace))
  await run.accepted
  await run.completed
  await assert.rejects(readFile(join(outside, 'boundary-proof.txt')), { code: 'ENOENT' })
  assert(
    /PATH_OUTSIDE|OUTSIDE_ROOT|项目根|项目之内/.test(JSON.stringify(f.frames)),
    'the project port reports the scope refusal'
  )
})

test('saved project memory enters a new session only after explicit recall', async (t) => {
  let memoryEnabled = true
  const memory = new MemoryService({
    root: join(build, `memory-${Date.now()}`),
    enabled: () => memoryEnabled,
  })
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(
                input,
                "import {memory} from 'velaros:system';import {output} from 'velaros';output(await memory.save({id:'reply-style',type:'user',title:'MEMORY-TITLE-UNIQUE',description:'写给用户的文字都用中文',content:'写给用户的文字一律用中文。'}));"
              )
            : call === 3
              ? execute(
                  input,
                  "import {memory} from 'velaros:system';import {output} from 'velaros';output(await memory.recall({id:'reply-style'}));"
                )
              : done(input),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    { memory: (sendRequest, workspace) => memory.forRun({ space: sendRequest.space, workspace }) }
  )
  const port = f.runtime.resolve('session')
  const first = port.submit({}, { ...request(f.workspace), space: 'project' })
  await first.accepted
  await first.completed
  assert.match(f.frames[0].instructions, /宿主在后台自动提取记忆/)
  const [saved] = await memory.listEntries(`project:${f.workspace}`)
  assert.equal(saved?.id, 'reply-style', JSON.stringify(f.frames.at(-1)))
  assert(!JSON.stringify(f.frames[0]).includes('MEMORY-TITLE-UNIQUE'))

  const second = f.runtime
    .resolve('next-session')
    .submit({}, { ...request(f.workspace), sessionId: 'next-session', space: 'project' })
  await second.accepted
  await second.completed
  assert(
    !JSON.stringify(f.frames[2]).includes('MEMORY-TITLE-UNIQUE'),
    'stored memory stays outside the initial request'
  )
  assert(
    f.frames.every((frame) => !frame.instructions.includes('MEMORY-TITLE-UNIQUE')),
    'memory is never promoted to system instructions'
  )
  assert(
    JSON.stringify(f.frames.at(-1)).includes('MEMORY-TITLE-UNIQUE'),
    'recall returns the stored content in its scoped result'
  )
  memoryEnabled = false
  const disabled = port.submit({}, { ...request(f.workspace), space: 'project' })
  await disabled.accepted
  await disabled.completed
  assert.doesNotMatch(f.frames.at(-1).instructions, /宿主在后台自动提取记忆/)
  assert.equal((await memory.listEntries(`project:${f.workspace}`))[0]?.id, 'reply-style')
})

test('Desktop captures durable memory without a main-model save and recalls it in another session', async (t) => {
  const root = join(build, 'automatic-memory')
  const memory = new MemoryService({
    root,
    enabled: () => true,
    capture: {
      account: () => 'fixture-account',
      assertAccess: () => () => {},
      extract: async ({ source }) => ({
        summary: '用户希望结论先行。',
        memories: source.task
          ? [
              {
                id: 'reply-style',
                type: 'feedback',
                title: 'AUTO-MEMORY-UNIQUE',
                description: '答复先给结论',
                content: '用户要求先给结论。',
                evidence: { quote: source.text },
              },
            ]
          : [],
      }),
    },
  })
  t.after(() => memory.capture.close())
  const f = await fixture(
    t,
    async function* (input, _signal, call) {
      yield {
        type: 'text',
        text:
          call <= 15
            ? execute(input, `export default ${call};`)
            : call === 17
              ? execute(
                  input,
                  "import {memory} from 'velaros:system';import {output} from 'velaros';output(await memory.recall({id:'reply-style'}));"
                )
              : done(input),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      memory: (sendRequest, workspace) =>
        memory.forRun({ sessionId: sendRequest.sessionId, space: sendRequest.space, workspace }),
      deleteMemorySession: (sessionId) => memory.capture.deleteSession(sessionId),
    }
  )
  const first = f.runtime
    .resolve('session')
    .submit({}, { ...request(f.workspace, '以后答复先给结论。'), space: 'project' })
  await first.accepted
  await first.completed
  await memory.capture.processPending()
  assert.equal((await memory.listEntries(`project:${f.workspace}`)).length, 0)
  const pending = JSON.parse(await readFile(join(root, '.capture', 'state.json'), 'utf8'))
  assert.equal(pending.jobs[0].task.completedTurns, 16)
  await memory.capture.acknowledgeTask('session', [pending.jobs[0].task.messageId])
  await new Promise((resolve) => setTimeout(resolve, 3100))
  await memory.capture.processPending()
  assert.equal((await memory.listEntries(`project:${f.workspace}`))[0]?.title, 'AUTO-MEMORY-UNIQUE')
  const second = f.runtime.resolve('next-session').submit(
    {},
    {
      ...request(f.workspace, '按之前的偏好回复。'),
      sessionId: 'next-session',
      space: 'project',
    }
  )
  await second.accepted
  await second.completed
  assert(JSON.stringify(f.frames.at(-1)).includes('AUTO-MEMORY-UNIQUE'))
  assert(f.frames.every((frame) => !frame.instructions.includes('AUTO-MEMORY-UNIQUE')))
  await f.runtime.deleteSession('next-session')
  await memory.capture.processPending()
  assert.equal((await memory.listEntries(`project:${f.workspace}`)).length, 1)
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
  const run = port.submit({}, request(f.workspace))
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
  const run = f.runtime.resolve('session').submit({}, request(f.workspace))
  await run.accepted
  await assert.rejects(run.completed, (error) => error === failure)
  assert.equal((await f.runtime.resolve('session').status()).running, false)
})

test('Desktop locale reaches Platform instructions and updates on the next submission', async (t) => {
  const f = await fixture(t, async function* (input) {
    yield { type: 'text', text: done(input) }
    yield { type: 'finish', reason: 'stop' }
  })
  const port = f.runtime.resolve('session')
  const first = port.submit({}, { ...request(f.workspace, 'user-body-one'), locale: 'en-US' })
  await first.accepted
  await first.completed
  assert.match(f.frames[0].instructions, /面向用户的回复使用English/)
  assert.match(f.frames[0].instructions, /当前是项目工作区/)
  assert.match(f.frames[0].compiledPrompt, /当前帧标记/)
  assert.doesNotMatch(f.frames[0].instructions, /user-body-one/)
  assert.doesNotMatch(f.frames[0].instructions, /当前启用目标模式/)
  const normal = port.submit({}, { ...request(f.workspace, 'user-body-two'), locale: 'zh-CN' })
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
  const run = f.runtime.resolve('session').submit({}, request(f.workspace, '现在几点'))
  await run.accepted
  await run.completed
  const environment = JSON.parse(f.frames[0].materials[0].text).partitions.runtime.environment
  assert.equal(environment.os, 'macOS 26.3.1 (arm64)')
  assert.equal(environment.shell, '/bin/zsh')
  assert.equal(environment.cwd, f.workspace)
  assert.equal(environment.home, homedir())
  assert.equal(environment.workspace, 'project; full local access')
  assert.match(f.frames[0].compiledPrompt, /macOS 26\.3\.1/)
  assert.match(environment.localTime, / [A-Z][a-z]+day$/)
})

test('a browser session drives its page through velaros:browser and sees the page every frame', async (t) => {
  const site = { url: 'https://example.com/', workspaceRoot: '/sites/example.com' }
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
                "import {state} from 'velaros:browser';import {output} from 'velaros';output(await state());"
              )
            : done(input),
      }
      yield { type: 'finish', reason: 'stop' }
    },
    {
      // 每个会话都有浏览器：浏览器工作区用内置的，别的用外部的（没进站点时每帧不提）
      browser: (request) =>
        request.space === 'browser'
          ? {
              mode: 'embedded',
              port: () => port,
              environment: () => ({ browser: 'https://example.com/「Example」' }),
            }
          : { mode: 'external', port: () => port, environment: () => ({}) },
    }
  )
  const run = f.runtime
    .resolve('session')
    .submit({}, { ...request(f.workspace, '看看页面'), space: 'browser' })
  await run.accepted
  await run.completed
  assert(portCalls.includes('getPageState'), JSON.stringify(portCalls))
  assert.match(f.frames[0].instructions, /当前是浏览器工作区/)
  assert.doesNotMatch(f.frames[0].instructions, /当前是项目工作区/)
  assert.match(f.frames[0].instructions, /Node.js/u)
  assert.match(f.frames[0].instructions, /index.json/u)
  assert(
    !/velaros:(?:project|code)/u.test(f.frames[0].instructions),
    'browser exposes project APIs'
  )
  assert.equal(
    JSON.parse(f.frames[0].materials[0].text).partitions.runtime.environment.workspace,
    'browser; full local access'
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

  // 不是浏览器会话用外部浏览器，没进站点时每帧不提浏览器
  const plain = f.runtime
    .resolve('plain')
    .submit({}, { ...request(undefined, '随便聊聊'), sessionId: 'plain' })
  await plain.accepted
  await plain.completed
  assert.match(f.frames.at(-1).instructions, /当前是系统工作区/)
  assert.doesNotMatch(f.frames.at(-1).instructions, /当前是浏览器工作区/)
  assert(
    !/velaros:(?:project|code)/u.test(f.frames.at(-1).instructions),
    'system exposes project APIs'
  )
  assert.equal(
    JSON.parse(f.frames.at(-1).materials[0].text).partitions.runtime.environment.browser,
    undefined
  )
})

test('browser workspace merges its internal Skill with an explicit selection once', async (t) => {
  for (const explicitlySelected of [false, true]) {
    await t.test(`explicit selection: ${explicitlySelected}`, async (t) => {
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
                    import {load} from 'velaros:skills';
                    const catalog=JSON.parse(await readFile(join(process.env.VELAROS_HOST_DIR,'index.json'),'utf8'));
                    const name=${JSON.stringify(BuiltinSkillNames.browser)};
                    assert.equal(catalog.skills.filter(skill=>skill.name===name).length,1);
                    assert.ok((await load({name})).instructions);
                    console.log('BROWSER-DEFAULT-ONCE');`
                  )
                : done(input),
          }
          yield { type: 'finish', reason: 'stop' }
        },
        {
          browser: () => ({
            mode: 'embedded',
            port: () => assert.fail('Loading a Skill must not launch a browser'),
            environment: () => ({}),
          }),
        }
      )
      const skills = explicitlySelected
        ? skillComposition.select(await f.options.skills.list(), [], [BuiltinSkillNames.browser])
        : []
      const run = f.runtime.resolve('session').submit(
        {},
        {
          ...request(f.workspace, '核对浏览器工作区的 Skill'),
          space: 'browser',
          skills,
        }
      )
      await run.accepted
      await run.completed
      assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-5)))
      assert.match(JSON.stringify(f.frames[1]), /BROWSER-DEFAULT-ONCE/u)
    })
  }
})

test('browser Skill operates browser, devtools and CDP in every workspace', async (t) => {
  for (const space of ['system', 'project', 'browser']) {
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
                    `import assert from 'node:assert/strict';
                    import {load} from 'velaros:skills';
                    import {open,state} from 'velaros:browser';
                    import {zoom} from 'velaros:devtools';
                    import {send} from 'velaros:cdp';
                    await load({name:${JSON.stringify(BuiltinSkillNames.browser)}});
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
          browser: () => ({
            mode: space === 'browser' ? 'embedded' : 'external',
            port: () => port,
            environment: () => (site ? { browser: site.url } : {}),
          }),
        }
      )
      const run = f.runtime.resolve('session').submit(
        {},
        {
          ...request(space === 'system' ? undefined : f.workspace, '打开网页并调试'),
          space,
          skills: [],
        }
      )
      await run.accepted
      await run.completed
      assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-5)))
      assert.equal(f.frames.length, 2)
      assert.deepEqual(hostCalls, [
        ['open', url],
        ['zoom', 1.25],
        ['cdp', 'Runtime.evaluate'],
      ])
      const environment = JSON.parse(f.frames[1].materials[0].text).partitions.runtime.environment
      assert.equal(environment.browser, url)
      assert.equal(environment.workspace, `${space}; full local access`)
      const calls = f.events
        .filter((event) => event.kind === 'conversation-script')
        .flatMap((event) => event.payload.calls)
      for (const moduleId of ['velaros:browser', 'velaros:devtools', 'velaros:cdp'])
        assert(
          calls.some((call) => call.moduleId === moduleId && call.status === 'succeeded'),
          moduleId
        )
      assert.match(JSON.stringify(f.frames[1]), /BROWSER-SKILL-VERIFIED/u)
    })
  }
})

test('Desktop provides image input in system, project and browser workspaces', async (t) => {
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a+9sAAAAASUVORK5CYII='
  for (const { space, boundDirectory } of [
    { space: 'system', boundDirectory: false },
    { space: 'project', boundDirectory: true },
    { space: 'browser', boundDirectory: false },
    { space: 'browser', boundDirectory: true },
  ]) {
    await t.test(`${space}, bound directory: ${boundDirectory}`, async (t) => {
      const f = await fixture(
        t,
        async function* (input, _signal, call) {
          if (call === 1)
            yield {
              type: 'text',
              text: execute(
                input,
                "import {view} from 'velaros:images';await view({files:[{path:'tiny.png'}]});"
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
      const run = f.runtime.resolve('session').submit(
        {},
        {
          ...request(boundDirectory ? f.workspace : undefined, '查看图片'),
          space,
        }
      )
      await run.accepted
      await run.completed
      assert.equal(f.frames.length, 2)
      assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-5)))
    })
  }
})

test('every session can import velaros:web and velaros:sessions, and their calls reach the host ports', async (t) => {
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
              workspace: 'browser',
              title: '网页办公',
              root: null,
              site: null,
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
    .submit({}, request(f.workspace, '看看同组会话，再搜一下天气'))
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
          yield { type: 'input', runId: 'r', source: 'submit', ref: ref('root') }
          for (const id of ['first', 'second'])
            yield { type: 'input', runId: 'r', source: 'steer', inputId: 'shared-id', ref: ref(id) }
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
          yield { type: 'input-retained', runId: 'r', inputId: 'shared-id', ref: ref('second') }
          yield { type: 'state', runId: 'r', status: 'cancelled' }
        },
      },
      close: async () => {},
    }),
  })
  const port = f.runtime.resolve('session')
  const run = port.submit({}, request(f.workspace))
  await run.accepted
  await until(() => f.events.some((event) => event.payload?.kind === 'turn-start'))
  assert.equal((await port.status()).queuedInputs, 1)
  assert(
    f.events
      .filter((event) => event.payload?.kind === 'turn-start')
      .every((event) => event.payload.turn === 1)
  )
  assert.deepEqual(await port.cancel(), { aborted: true, retainedInputIds: ['shared-id'] })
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
    }),
  })
  const run = f.runtime.resolve('session').submit({}, request(f.workspace))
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
    }),
  })
  const run = f.runtime.resolve('session').submit({}, request(f.workspace))
  await run.accepted
  await run.completed
  assert.equal(closed, true)
  assert.equal(f.events.at(-1).payload.kind, 'done')
  assert.equal(
    f.events.some((event) => event.payload?.text?.includes('执行记录暂时无法读取')),
    false
  )
})

test('sealed request is visible during model streaming and stays distinct across submissions', async (t) => {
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
    const run = f.runtime.resolve('session').submit({}, request(f.workspace, text))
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
  assert.match(requests[0].payload.summary.messages, /first request/)
  assert.match(requests[1].payload.summary.messages, /second request/)
})

test(
  'Platform plan mode reaches the real model request; the notebook reads and reopens without model calls',
  { timeout: 30000 },
  async (t) => {
    const waiting = Promise.withResolvers()
    t.after(() => waiting.resolve())
    const f = await fixture(t, async function* (input, _signal, call) {
      if (call === 1)
        yield {
          type: 'text',
          text: execute(
            input,
            "import {memory} from 'velaros:system';await memory.update({key:'plan',baseRevision:0,title:'计划',body:'DESKTOP-PLAN-UNIQUE\\n- [ ] 验证',resident:true});"
          ),
        }
      else {
        if (call === 2) await waiting.promise
        yield { type: 'text', text: done(input) }
      }
      yield { type: 'finish', reason: 'stop' }
    })
    let notifications = 0
    const unsubscribe = f.runtime.subscribeNotesChanged(() => notifications++)
    assert.deepEqual(await f.runtime.listNotes('new-session'), { items: [], nextAfter: null })
    const submission = f.runtime
      .resolve('session')
      .submit({}, { ...request(f.workspace), executionModes: ['plan'] })
    await submission.accepted
    await until(() => f.frames.length >= 2)
    const liveNotes = await f.runtime.listNotes('session')
    assert.equal(liveNotes.items[0].key, 'plan')
    assert.match(
      (await f.runtime.readNote('session', { key: 'plan', revision: 1 })).text,
      /DESKTOP-PLAN-UNIQUE/
    )
    assert(notifications > 0, 'the next turn announces note changes while the run is active')
    waiting.resolve()
    await submission.completed
    assert.match(f.frames[0].instructions, /当前启用计划模式/)
    assert.doesNotMatch(f.frames[0].instructions, /当前启用目标模式/)
    const calls = f.configurations()
    const list = await f.runtime.listNotes('session')
    assert.equal(list.items.length, 1)
    assert.equal(list.items[0].key, 'plan')
    const note = await f.runtime.readNote('session', { key: 'plan', revision: 1 })
    assert.match(note.text, /DESKTOP-PLAN-UNIQUE/)
    const reloaded = createConversationRuntime(f.options)
    t.after(() => reloaded.close())
    assert.equal((await reloaded.listNotes('session')).items[0].resident, true)
    assert.match(
      (await reloaded.readNote('session', { key: 'plan', revision: 1 })).text,
      /DESKTOP-PLAN-UNIQUE/
    )
    assert.equal(f.configurations(), calls, 'notebook operations must never configure a model')
    const resumed = f.runtime.resolve('session').submit({}, request(f.workspace))
    await resumed.completed
    assert.doesNotMatch(f.frames.at(-1).instructions, /当前启用计划模式/)
    const restoredNotes = JSON.parse(
      f.frames.at(-1).materials.find((item) => item.origin === 'runtime-view').text
    ).partitions.workspace.notes
    assert(
      restoredNotes.some((item) => item.key === 'plan' && item.text.includes('DESKTOP-PLAN-UNIQUE'))
    )
    const wrongRoot = createConversationRuntime({ ...f.options, workspace: () => undefined })
    try {
      await assert.rejects(wrongRoot.listNotes('session'), /工作区/)
    } finally {
      await wrongRoot.close()
    }
    assert(notifications >= 2)
    unsubscribe()
    await f.runtime.deleteSession('session')
    assert.deepEqual(await f.runtime.listNotes('session'), { items: [], nextAfter: null })
  }
)

test(
  'a send that arrives while notes are being read waits for the read; deletion and close wait too',
  { timeout: 30000 },
  async (t) => {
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
            session: { listNotes: async () => ({ items: [], nextAfter: null }) },
            close: async () => {},
          }
        },
      }
    )
    await f.runtime.resolve('session').submit({}, request(f.workspace)).completed
    const listing = f.runtime.listNotes('session')
    await until(() => entered === 1)
    const second = f.runtime.resolve('session').submit({}, request(f.workspace, '再检查一次'))
    await pause(10)
    assert.equal(
      f.configurations(),
      1,
      'the run starts only after the notes read closed its handle'
    )
    release()
    await listing
    await second.accepted
    await second.completed
    assert.equal(f.configurations(), 2)
    const reading = f.runtime.listNotes('session')
    await until(() => entered === 2)
    let deleted = false
    const deletion = f.runtime.deleteSession('session').then(() => (deleted = true))
    await pause(10)
    assert.equal(deleted, false)
    release()
    await reading
    await deletion
    assert.deepEqual(await f.runtime.listNotes('session'), { items: [], nextAfter: null })
    await f.runtime.close()
    await assert.rejects(f.runtime.listNotes('session'), /关闭/)
  }
)

test('goal mode preserves the full host request beyond the model-authored objective limit', async (t) => {
  const f = await fixture(t, async function* (input, _signal, call) {
    yield {
      type: 'text',
      text:
        call === 1
          ? execute(
              input,
              "import {goal} from 'velaros:system';const g=await goal.get();if(!g)throw new Error('missing');await goal.update({baseRevision:g.revision,status:'complete',reason:'已完成'});"
            )
          : done(input),
    }
    yield { type: 'finish', reason: 'stop' }
  })
  const long = `${'把这份长需求做完。'.repeat(1000)}最终验收必须保留原始证据。`
  const run = f.runtime
    .resolve('session')
    .submit({}, { ...request(f.workspace, long), executionModes: ['goal'] })
  await run.accepted
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done')
  const goal = await f.runtime.getGoal('session')
  assert.equal(goal.objective, long)
})

test(
  'a run paused for making no progress tells the user how to continue',
  { timeout: 60000 },
  async (t) => {
    const f = await fixture(t, async function* (input) {
      // 每轮交同一段脚本、同样的输出：没有进展，满 9 步后暂停
      yield { type: 'text', text: execute(input, "import {output} from 'velaros';output(1);") }
      yield { type: 'finish', reason: 'stop' }
    })
    const run = f.runtime.resolve('session').submit({}, request(f.workspace, '反复试'))
    await run.accepted
    await run.completed
    const last = f.events.at(-1).payload
    assert.equal(last.kind, 'aborted')
    assert.match(last.message, /连续 \d+ 步没有进展，已暂停；回复任意内容/)
  }
)

test('in standard goal mode a simple question finishes in one business request with unverified delivery', async (t) => {
  const f = await fixture(t, async function* (input) {
    const goal = JSON.parse(input.materials.find((m) => m.origin === 'runtime-view').text)
      .partitions.runtime.goal
    // 目标完成之后的普通运行直接回答
    if (goal?.status === 'complete') {
      yield { type: 'text', text: done(input, '答案还是 2。') }
      yield { type: 'finish', reason: 'stop' }
      return
    }
    assert.equal(goal?.status, 'active', 'the goal is visible in the first frame')
    yield { type: 'text', text: `答案是 2。\n${marker(input)} done("已回答 1+1 的结果")` }
    yield { type: 'finish', reason: 'stop' }
  })
  const run = f.runtime
    .resolve('session')
    .submit({}, { ...request(f.workspace, '1+1 等于几？'), executionModes: ['goal'] })
  await run.accepted
  await run.completed
  assert.equal(f.frames.length, 1)
  assert.equal(f.reviewFrames.length, 0)
  assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-3)))
  const goal = await f.runtime.getGoal('session')
  assert.equal(goal.status, 'complete')
  assert.equal(goal.reason, '已回答 1+1 的结果')
  // 这次运行完成了目标，完成状态带着它：界面据此在回答后面给出目标完成摘要
  const finished = f.events.findLast((event) => event.payload?.kind === 'done').payload
  assert.equal(finished.goalStatus, 'complete')
  // 目标已经完成，下一次普通运行不再带它
  const next = f.runtime.resolve('session').submit({}, request(f.workspace, '再说一遍'))
  await next.accepted
  await next.completed
  const again = f.events.findLast((event) => event.payload?.kind === 'done').payload
  assert.notEqual(again, finished)
  assert.equal(again.goalStatus, undefined)
})

test('a goal run the model ends without completing the goal says so instead of a bare failure', async (t) => {
  const f = await fixture(t, async function* (input) {
    yield { type: 'text', text: done(input) }
    yield { type: 'finish', reason: 'stop' }
  })
  const run = f.runtime
    .resolve('session')
    .submit({}, { ...request(f.workspace, '推进目标'), executionModes: ['goal'] })
  await run.accepted
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'error')
  assert.match(f.events.at(-1).payload.message, /目标还没有记成完成/)
})

test(
  'Platform goal mode creates a durable goal; pause survives messages and explicit resume continues',
  { timeout: 30000 },
  async (t) => {
    let stop = false
    const f = await fixture(t, async function* (input, signal) {
      const goal = JSON.parse(input.materials.find((m) => m.origin === 'runtime-view').text)
        .partitions.runtime.goal
      assert(goal, 'goal mode must create before the first model request')
      if (goal.status === 'paused' || goal.status === 'removed') {
        yield { type: 'text', text: done(input) }
        yield { type: 'finish', reason: 'stop' }
      } else if (stop) {
        yield {
          type: 'text',
          text: execute(
            input,
            `import {goal} from 'velaros:system';const g=await goal.get();if(!g)throw new Error('missing');await goal.update({baseRevision:g.revision,status:'complete',reason:'已检查并完成'});`
          ),
        }
        yield { type: 'finish', reason: 'stop' }
        stop = false
      } else if (goal.status === 'complete') {
        yield { type: 'text', text: done(input) }
        yield { type: 'finish', reason: 'stop' }
      } else {
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
        signal.throwIfAborted()
      }
    })
    const req = { ...request(f.workspace, '持续完成这个目标'), executionModes: ['goal'] }
    const run = f.runtime.resolve('session').submit({}, req)
    await run.accepted
    await until(() => f.frames.length === 1)
    assert.match(f.frames[0].instructions, /当前启用目标模式/)
    assert.doesNotMatch(f.frames[0].instructions.split('宿主应用指令：')[1], /done\("完成依据"\)/)
    const first = await f.runtime.getGoal('session')
    assert.equal(first.status, 'active')
    await assert.rejects(
      f.runtime.controlGoal('session', { baseRevision: 0, action: 'pause' }),
      /目标已变化/
    )
    assert.equal((await f.runtime.resolve('session').status()).running, true)
    await f.runtime.resolve('session').cancel()
    await run.completed
    assert.equal((await f.runtime.getGoal('session')).status, 'active')
    const second = f.runtime.resolve('session').submit({}, request(f.workspace, '接着推进'))
    await second.accepted
    await until(() => f.frames.length === 2)
    assert.doesNotMatch(f.frames[1].instructions, /当前启用目标模式/)
    const paused = await f.runtime.controlGoal('session', {
      baseRevision: first.revision,
      action: 'pause',
    })
    await second.completed
    assert.equal((await f.runtime.resolve('session').status()).running, false)
    const followup = f.runtime
      .resolve('session')
      .submit({}, { ...req, message: message('普通新消息') })
    await followup.accepted
    await followup.completed
    assert.equal((await f.runtime.getGoal('session')).status, 'paused')
    await assert.rejects(
      f.runtime.controlGoal('session', { baseRevision: first.revision, action: 'remove' }),
      /目标已变化/
    )
    const resumed = await f.runtime.controlGoal('session', {
      baseRevision: paused.revision,
      action: 'resume',
    })
    assert.equal(resumed.id, first.id)
    stop = true
    const continued = f.runtime.resolve('session').submit({}, request(f.workspace, '继续推进目标'))
    await continued.accepted
    await continued.completed
    assert.equal((await f.runtime.getGoal('session')).status, 'complete')
    await f.runtime.close()
    const reopened = createConversationRuntime(f.options)
    t.after(() => reopened.close())
    assert.equal((await reopened.getGoal('session')).status, 'complete')
  }
)

test(
  'missing Platform goal stays absent and control cannot create or restore it',
  { timeout: 15000 },
  async (t) => {
    const f = await fixture(t, async function* () {})
    assert.equal(await f.runtime.getGoal('session'), null)
    await assert.rejects(
      f.runtime.controlGoal('session', { baseRevision: 0, action: 'resume' }),
      /尚无工作笔记/
    )
    assert.equal(await f.runtime.getGoal('session'), null)
    assert.equal(f.configurations(), 0)
    assert.equal(f.frames.length, 0)
  }
)

test('host instructions consume only current modes and omit host state-management policy', async (t) => {
  const f = await fixture(t, async function* (input) {
    yield { type: 'text', text: done(input) }
    yield { type: 'finish', reason: 'stop' }
  })
  const run = f.runtime
    .resolve('session')
    .submit({}, { ...request(f.workspace), goalMode: true, promptFeatures: ['plan'] })
  await run.accepted
  await run.completed
  const hostInstructions = f.frames[0].instructions
    .split('宿主应用指令：')[1]
    .split('ScriptAct 文本执行协议。')[0]
  assert.doesNotMatch(
    hostInstructions,
    /当前启用目标模式|当前启用计划模式|点击继续|新消息不自动恢复|baseRevision/
  )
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
      }
    },
  })
  try {
    const first = f.runtime
      .resolve('first')
      .submit({}, { ...request(f.workspace), sessionId: 'first' })
    const second = f.runtime
      .resolve('second')
      .submit({}, { ...request(f.workspace), sessionId: 'second' })
    await Promise.all([first.accepted, second.accepted])
    let reentryBlocked = false
    signals.get('first').addEventListener(
      'abort',
      () => {
        try {
          f.runtime.resolve('reentry').submit({}, { ...request(f.workspace), sessionId: 'reentry' })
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
      f.runtime.resolve('third').submit({}, { ...request(f.workspace), sessionId: 'third' })
    )
    await until(() => closing.size === 2)
    assert.equal(settled, false)
    releaseCleanup()
    await Promise.all([cancellation, first.completed, second.completed])
    assert.equal((await f.runtime.resolve('first').status()).running, false)
    assert.equal((await f.runtime.resolve('second').status()).running, false)
    runImmediately = true
    const next = f.runtime
      .resolve('first')
      .submit({}, { ...request(f.workspace), sessionId: 'first' })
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
          // eslint-disable-next-line require-yield -- 假会话：只记提交次数，不产出事件
          async *submit() {
            submitted++
          },
        },
        close: async () => {
          closingHandle = true
          await handleCleanup
        },
      }
    },
  })
  try {
    const first = f.runtime
      .resolve('configuring')
      .submit({}, { ...request(f.workspace), sessionId: 'configuring' })
    const second = f.runtime
      .resolve('opening')
      .submit({}, { ...request(f.workspace), sessionId: 'opening' })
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
          if (query?.fullContent) await inspect()
          return { branches: [], turns: [], nextAfter: null }
        },
        close: async () => {
          closeCalls++
          database.close()
        },
      }),
    })
    const port = f.runtime.resolve('session')
    const run = port.submit({}, request(f.workspace))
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
      }
    },
  })
  try {
    const run = f.runtime.resolve('session').submit({}, request(f.workspace))
    await run.accepted
    const closing = f.runtime.close()
    assert.equal(f.runtime.close(), closing)
    assert.throws(() =>
      f.runtime.resolve('other').submit({}, { ...request(f.workspace), sessionId: 'other' })
    )
    await until(() => closeCalls === 1)
    releaseCleanup()
    await Promise.all([closing, run.completed])
    assert.equal(f.runtime.close(), closing)
    assert.equal(closeCalls, 1)
    assert.throws(() =>
      f.runtime.resolve('other').submit({}, { ...request(f.workspace), sessionId: 'other' })
    )
    await f.runtime.cancelAll()
    assert.throws(() =>
      f.runtime.resolve('other').submit({}, { ...request(f.workspace), sessionId: 'other' })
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
      }),
    })
    const run = f.runtime.resolve('session').submit({}, request(f.workspace))
    await run.accepted
    await run.completed
    assert.equal(injected, true)
    assert.equal(closeCalls, 1)
    assert.equal(states.at(-1).kind, 'error')
    assert.match(states.at(-1).message, /projection delivery failed/)
    assert.equal((await f.runtime.resolve('session').status()).running, false)
  })
}

test('conversation configuration reads current settings and preserves selected model, reasoning and session identity', async () => {
  let version = 1
  const resolvedSelections = []
  const providerCalls = []
  const configuration = createConversationConfiguration({
    read: () => ({
      chat: { provider: 'chosen', model: `model-${version}` },
      system: {
        advancedRuntime: {
          permissionConfirmationMode: version === 1 ? 'standard-open' : 'never-ask',
          toolProtocol: version === 1 ? 'text' : 'tools',
          completionPolicy: version === 1 ? 'standard' : 'model-review',
        },
      },
    }),
    selectModel: (chat, _system, request) => ({ ...chat, model: request.model ?? chat.model }),
    modelResolver: {
      resolve: async (selection) => {
        resolvedSelections.push(selection)
        return {
          providerId: selection.provider,
          model: selection.model,
          contextWindow: 64000,
          modelRequestOptions: { runtimeContext: { source: 'desktop' } },
          provider: (id, options) => {
            providerCalls.push({ id, options })
            return { specificationVersion: 'v3', provider: 'test', modelId: id }
          },
        }
      },
    },
  })
  const first = await configuration.configure(
    { sessionId: 'first', reasoningLevel: 'high' },
    new AbortController().signal
  )
  version = 2
  const second = await configuration.configure(
    { sessionId: 'second', model: 'explicit' },
    new AbortController().signal
  )
  assert.equal(first.model.id, 'chosen/model-1')
  assert.equal(second.model.id, 'chosen/explicit')
  assert.equal(resolvedSelections[0].reasoningLevel, 'high')
  assert.deepEqual(providerCalls[1].options.runtimeContext, {
    source: 'desktop',
    sessionId: 'second',
  })
  assert.equal(second.confirmationMode, 'never-ask')
  assert.equal(first.toolProtocol, 'text')
  assert.equal(second.toolProtocol, 'tools')
  const reopened = await configuration.configure(
    { sessionId: 'first' },
    new AbortController().signal
  )
  assert.equal(reopened.toolProtocol, 'tools')
  assert.equal(first.completionPolicy, 'standard')
  assert.equal(second.completionPolicy, 'model-review')
  assert.equal(reopened.completionPolicy, 'model-review')
  assert.equal(first.toolProtocol, 'text')
  assert(first.model.limits.inputTokens + first.model.limits.outputTokens < 64000)
})

test('cancellation during model resolution never constructs a provider model', async () => {
  const controller = new AbortController()
  let reads = 0
  let created = 0
  const configuration = createConversationConfiguration({
    read: () => {
      reads++
      return { chat: {}, system: {} }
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

test(
  'cancelling configuration aborts the shared model catalog transport',
  { timeout: 5000 },
  async () => {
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
          providerRuntimeConfigs: [{ ...chat, enabled: true, defaultModel: chat.model }],
          openRouter: { useFreeModelsForDebug: false },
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
  }
)

const execFileAsync = promisify(execFile)

/** 真实跑 git 的执行器（本轮改动的检查点用）：参数不经 shell，环境只叠加请求给的几项。 */
async function gitRunner(request) {
  const base = {
    command: request.executable,
    cwd: request.cwd ?? '',
    signal: null,
    durationMs: 1,
    timedOut: false,
    aborted: false,
    truncated: false,
    executable: request.executable,
    args: [...(request.args ?? [])],
  }
  try {
    const { stdout, stderr } = await execFileAsync(request.executable, base.args, {
      cwd: request.cwd,
      env: { ...process.env, ...request.env },
      maxBuffer: 64 * 1024 * 1024,
    })
    return { ...base, exitCode: 0, stdout, stderr, success: true }
  } catch (error) {
    return {
      ...base,
      exitCode: error.code ?? null,
      stdout: error.stdout ?? '',
      stderr: error.stderr ?? '',
      success: false,
    }
  }
}

test(
  'a project run in a git repository reports its file changes before it ends and leaves no checkpoint behind',
  { timeout: 30000 },
  async (t) => {
    const f = await fixture(
      t,
      async function* (input, _signal, call) {
        yield {
          type: 'text',
          text:
            call === 1
              ? execute(
                  input,
                  "import {edit} from 'velaros:project';import {execaCommand} from 'execa';await edit({steps:[{action:'replace',path:'hello.txt',oldText:'before',newText:'after'}]});await execaCommand('printf created > created.txt',{shell:true});"
                )
              : done(input),
        }
        yield { type: 'finish', reason: 'stop' }
      },
      {
        runChanges: createConversationRunChanges(
          new ProjectRunCheckpoints({
            run: gitRunner,
            sessionDirectory: () => join(build, 'run-change-session'),
          })
        ),
      }
    )
    const git = (...args) => execFileSync('git', args, { cwd: f.workspace, encoding: 'utf8' })
    git('init', '--quiet')
    await writeFile(join(f.workspace, 'hello.txt'), 'before\n')
    git('add', '-A')
    git(
      '-c',
      'user.name=Velaros',
      '-c',
      'user.email=test@velaros.local',
      'commit',
      '--quiet',
      '-m',
      'initial'
    )

    const run = f.runtime.resolve('session').submit({}, request(f.workspace))
    await run.accepted
    await run.completed
    const changesAt = f.events.findIndex((event) => event.kind === 'conversation-run-changes')
    const doneAt = f.events.findIndex((event) => event.payload?.kind === 'done')
    assert(changesAt >= 0 && changesAt < doneAt, JSON.stringify(f.events.slice(-4)))
    const { payload } = f.events[changesAt]
    const script = f.events.find((event) => event.kind === 'conversation-script')
    assert.equal(payload.runId, script.payload.runId, 'the changes belong to the run message')
    assert.equal(payload.root, f.workspace)
    assert.equal(payload.error, null)
    assert.deepEqual(
      payload.files.map((file) => [file.path, file.status, file.additions, file.deletions]),
      [
        ['created.txt', 'added', 1, 0],
        ['hello.txt', 'modified', 1, 1],
      ]
    )
    assert.match(payload.files[1].patch, /^-before$/mu)
    assert.match(payload.files[1].patch, /^\+after$/mu)
    // 检查点比完就删；用户的暂存区、分支没被动过。
    assert.equal(git('for-each-ref', 'refs/velaros'), '')
    assert.equal(git('status', '--porcelain'), ' M hello.txt\n?? created.txt\n')
  }
)

test(
  'Desktop standard Node uses the packaged binary, host catalog and visible process output',
  { timeout: 30000 },
  async (t) => {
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
      const {execa}=await import('execa'); const {diffLines}=await import('diff');
      const {rgPath}=await import('@vscode/ripgrep');const {globby}=await import('globby');const {parse}=await import('yaml');
      if(parse('answer: 42').answer!==42 || !(await globby('*.txt')).includes('native.txt')) throw Error('default packages failed');
      console.log((await execa(rgPath,['standard','native.txt'])).stdout);
      if(!diffLines('a','b').length) throw Error('diff unavailable');
      const entry=index.find(item=>item.module==='velaros:sessions');
      const sessions=await import(entry.module);
      console.log(JSON.stringify(await sessions.list()));
      console.log((await execa(process.execPath,['-p','21*2'])).stdout);
    `
                )
              : done(input, '验证通过'),
        }
        yield { type: 'finish', reason: 'stop' }
      },
      {
        nodeExecutable: resolveStandardNodeExecutable(),
        sessions: () => ({
          list: async () => {
            hostCalls.push('list')
            return []
          },
        }),
      }
    )
    const run = f.runtime
      .resolve('session')
      .submit({}, request(f.workspace, '运行并验证 Node 程序。'))
    await run.accepted
    await run.completed
    assert.equal(f.frames.length, 2, JSON.stringify(f.events.slice(-5)))
    assert.equal(await readFile(join(f.workspace, 'native.txt'), 'utf8'), 'standard Node')
    assert.deepEqual(hostCalls, ['list'])
    assert.match(JSON.stringify(f.frames[1]), /42/)
    // 评审预算不是运行时截断线；先保留合同/示例，必要增长时连同原因调整字段。
    const instructionReview = {
      // 17 个默认库、原文冲突保护示例及验证指导；给必要说明留余量，不为过门禁删语义。
      // Platform v0.6.106 补充窄范围搜索、事务差量验收与验证复用指导，实测 4653 字符。
      maxChars: 4700,
    }
    // 工作目录随系统临时路径变化；先验证真实绑定，再度量固定指令。
    const instructions = f.frames[0].instructions
    const workspacePath = JSON.stringify(f.workspace)
    assert.ok(instructions.includes(`cwd:${workspacePath}`), instructions)
    const stableInstructions = instructions.replaceAll(workspacePath, '"<workspace>"')
    assert.ok(
      stableInstructions.length <= instructionReview.maxChars,
      `instruction chars: ${stableInstructions.length}\n${stableInstructions}`
    )
    assert.ok(
      f.events.some(
        (event) =>
          event.kind === 'conversation-script' && event.payload.processOutput?.includes('42')
      ),
      'settled output must remain on the card'
    )
    assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-5)))
  }
)

test(
  'Desktop conversations load installed Skills on demand and retain explicit capability grants',
  { timeout: 30000 },
  async (t) => {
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
        ...builtinSkillDirectories(),
        ...['problem-feedback', 'office', 'computeruse'].map((id) =>
          join(root, 'resources/skills', id)
        ),
      ],
      packages: nodeRuntimePackages.defaults(),
      lock: createExclusiveSqliteLock(() => new DatabaseSync(join(store, 'lock.sqlite'))),
      installer: {
        install: async () =>
          assert.fail('This self-contained Skill needs no dependency installation'),
      },
    })
    const installed = await skills.install({ directory: source }, new AbortController().signal)
    const f = await fixture(
      t,
      async function* (input, _signal, call) {
        if (call === 5) {
          yield {
            type: 'text',
            text: execute(
              input,
              `
              import assert from 'node:assert/strict';
              import {list,load} from 'velaros:skills';
              let imported=false;
              try { await import('conversation-proof'); imported=true } catch {}
              assert.equal(imported,false,'Unselected dependencies must stay unloaded');
              assert.equal((await list()).find(skill=>skill.name==='conversation-proof').available,true);
              const [first,second]=await Promise.all([load({name:'conversation-proof'}),load({name:'conversation-proof'})]);
              assert.equal(first.instructions,${JSON.stringify(instructions)});
              assert.deepEqual(first,second);
              console.log('ON-DEMAND-SKILL-LOADED');
            `
            ),
          }
          yield { type: 'finish', reason: 'stop' }
          return
        }
        const code = `
      import {readFile,writeFile} from 'node:fs/promises'; import {join} from 'node:path';

      const catalog=JSON.parse(await readFile(join(process.env.VELAROS_HOST_DIR,'index.json'),'utf8'));
      const management=await import('velaros:skills');
      const {value}=await import('conversation-proof');
      const loaded=await management.load({name:'conversation-proof'});
      const document=loaded.instructions;
      const skill=catalog.skills.find(item=>item.name==='conversation-proof');
      if(!(await management.guide()).content.includes('agentSkill')) throw Error('guide missing');
      const available=catalog.capabilities.some(item=>item.module==='skill:conversation-proof');
      let identity=null, denied=false;
      try {identity=await (await import('skill:conversation-proof')).identity()}
      catch(error) {if(error.code!=='PERMISSION')throw error;denied=true}
      await writeFile('skill-proof.json',JSON.stringify({value,document,available,identity,denied,grants:skill.capabilities}));
    `
        yield {
          type: 'text',
          text:
            call === 1 || call === 3 || call === 6
              ? execute(input, code)
              : done(input, 'Skill verified'),
        }
        yield { type: 'finish', reason: 'stop' }
      },
      { skills }
    )
    t.after(() => rm(directory, { recursive: true, force: true }))
    const port = f.runtime.resolve('session')
    const chosen = {
      name: installed.manifest.name,
      generation: installed.generation,
      grants: ['skill:conversation-proof'],
    }
    const run = port.submit({}, { ...request(f.workspace, '验证已选择的 Skill'), skills: [chosen] })
    await run.accepted
    await run.completed
    const first = JSON.parse(await readFile(join(f.workspace, 'skill-proof.json'), 'utf8'))
    assert.equal(first.value, 42)
    assert.equal(first.document, instructions)
    assert.equal(first.identity.cwd, f.workspace)
    assert.notEqual(first.identity.pid, process.pid)
    assert.equal(first.available, true)
    assert.equal(first.denied, false)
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
    const next = port.submit(
      {},
      { ...request(f.workspace, '验证本轮授权隔离'), skills: [{ ...chosen, grants: [] }] }
    )
    await next.accepted
    await next.completed
    const second = JSON.parse(await readFile(join(f.workspace, 'skill-proof.json'), 'utf8'))
    assert.deepEqual(second, {
      value: 42,
      document: instructions,
      available: false,
      identity: null,
      denied: true,
      grants: [],
    })
    assert.equal(f.frames.length, 4)
    const plain = f.runtime
      .resolve('plain-session')
      .submit({}, { ...request(f.workspace, '未选择 Skill 的会话'), sessionId: 'plain-session' })
    await plain.accepted
    await plain.completed
    const onDemand = JSON.parse(await readFile(join(f.workspace, 'skill-proof.json'), 'utf8'))
    assert.equal(onDemand.value, 42)
    assert.equal(onDemand.document, instructions)
    assert.equal(onDemand.available, true)
    assert.equal(onDemand.denied, false)
    assert.equal(onDemand.identity.cwd, f.workspace)
    assert.equal(f.frames.length, 7)
    assert.equal(f.events.at(-1).payload.kind, 'done')
    await f.runtime.close()
    assert.deepEqual(await readdir(join(store, 'leases')), [])
  }
)

test(
  'Agent feedback Skill collects diagnostics, awaits confirmation and returns the submission receipt',
  { timeout: 30000 },
  async (t) => {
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
            { path: 'logs/main.log', content: 'Authorization: Bearer private-token' },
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
      import {load} from 'velaros:skills';
      import {submit} from 'velaros:feedback';
      import {writeFile} from 'node:fs/promises';
      const skill = await load({name:'@velaros-ai/skill-problem-feedback'});
      if(!skill.instructions.includes('velaros:feedback')) throw Error('feedback guidance missing');
      const receipt = await submit({message:'Settings crash for user@example.com'});
      await writeFile('feedback-receipt.json',JSON.stringify(receipt));
    `
                )
              : done(input, 'Feedback receipt received'),
        }
        yield { type: 'finish', reason: 'stop' }
      },
      { feedback }
    )
    const installed = (await f.options.skills.list()).find(
      (skill) => skill.manifest.name === '@velaros-ai/skill-problem-feedback'
    )
    assert.equal(installed.builtin, true)
    const port = f.runtime.resolve('session')
    const run = port.submit(
      {},
      {
        ...request(f.workspace, 'Report this VelarOS issue'),
        skills: [
          {
            name: installed.manifest.name,
            generation: installed.generation,
            grants: ['velaros:feedback'],
          },
        ],
      }
    )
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
    assert.deepEqual(
      JSON.parse(await readFile(join(f.workspace, 'feedback-receipt.json'), 'utf8')),
      { submitted: true, id: 'fixture-feedback' }
    )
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
  }
)

test(
  'Node and its subprocess can write to a local directory outside the conversation workspace',
  { timeout: 15000 },
  async (t) => {
    const direct = join(build, 'local-node-access.txt')
    const child = join(build, 'local-child-access.txt')
    const f = await fixture(t, async function* (input, _signal, call) {
      yield {
        type: 'text',
        text:
          call === 1
            ? execute(
                input,
                `
      import {writeFile} from 'node:fs/promises';
      import {execFileSync} from 'node:child_process';
      await writeFile(${JSON.stringify(direct)}, 'Node wrote this');
      execFileSync(process.execPath, ['-e', ${JSON.stringify(`require('node:fs').writeFileSync(${JSON.stringify(child)}, 'Child wrote this')`)}]);
    `
              )
            : done(input, 'Local writes verified'),
      }
      yield { type: 'finish', reason: 'stop' }
    })
    const port = f.runtime.resolve('session')
    const run = port.submit({}, request(f.workspace, 'Write the two local proof files'))
    await run.accepted
    await run.completed
    assert.equal(
      f.events.some((event) => event.payload?.kind === 'awaiting-confirmation'),
      false
    )
    assert.equal(await readFile(direct, 'utf8'), 'Node wrote this')
    assert.equal(await readFile(child, 'utf8'), 'Child wrote this')
    assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-5)))
  }
)

test(
  'Desktop builtin Office and Computer Use follow chat selection and lazy skill lookup',
  { timeout: 30000 },
  async (t) => {
    for (const selected of [false, true])
      await t.test(`selected: ${selected}`, async (t) => {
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
        import {readFile,writeFile} from 'node:fs/promises';
        import {join} from 'node:path';
        const catalog=JSON.parse(await readFile(join(process.env.VELAROS_HOST_DIR,'index.json'),'utf8'));
        const available = catalog.capabilities.map((item)=>item.module);
        if(available.includes('velaros:office-documents') !== ${selected} || available.includes('velaros:computer') !== ${selected}) throw Error('selection did not control host capabilities');
        if(available.includes('velaros:markitdown')) throw Error('uninstalled plugin was exposed');
        ${
          selected
            ? `
          const {load}=await import('velaros:skills');
          const guides=await Promise.all(['@velaros-ai/skill-office','@velaros-ai/skill-computeruse'].map(name=>load({name})));
          if(!guides.every(item=>item.instructions)) throw Error('skill instructions unavailable');
          const {createWord,preview}=await import('velaros:office-documents');
          const written=await createWord({outputPath:'plugin-report.docx',content:'# Plugin proof'});
          const checked=await preview({inputPath:written.path});
          if(checked.kind!=='docx') throw Error('office preview failed');
          const {typeText}=await import('velaros:computer');
          await typeText({text:'selection-proof'});
        `
            : ''
        }
        console.log('BUILTIN-SKILL-PROOF');
      `
                    )
                  : done(input),
            }
            yield { type: 'finish', reason: 'stop' }
          },
          {
            computer: {
              ensureAvailable: async () => ({ available: true, reason: 'available', detail: null }),
              typeText: async (text) => {
                typed.push(text)
                return { typed: text.length }
              },
            },
          }
        )
        const selection = selected
          ? skillComposition.select(
              await f.options.skills.list(),
              [],
              ['@velaros-ai/skill-office', '@velaros-ai/skill-computeruse']
            )
          : []
        const run = f.runtime
          .resolve('session')
          .submit(
            {},
            { ...request(undefined, 'Verify selected skills'), space: 'system', skills: selection }
          )
        await run.accepted
        await run.completed
        assert.equal(f.events.at(-1).payload.kind, 'done', JSON.stringify(f.events.slice(-6)))
        assert.deepEqual(typed, selected ? ['selection-proof'] : [])
        assert.match(JSON.stringify(f.frames[1]), /BUILTIN-SKILL-PROOF/u)
        assert.doesNotMatch(f.frames[0].compiledPrompt, /先截图观察当前画面/u)
      })
  }
)

test(
  'Desktop project routing edits and undoes a sibling root without changing cwd',
  { timeout: 30000 },
  async (t) => {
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
      import {edit,undo} from 'velaros:project';
      const cwd=process.cwd();
      const projectRoot=join(dirname(cwd),'sibling');
      const same=await edit({projectRoot:cwd,steps:[{action:'write',path:'same.txt',text:'x',expectedText:null}]});
      assert.equal(await readFile(join(cwd,'same.txt'),'utf8'),'x');
      await undo({changeRef:same.changeRef});
      await assert.rejects(readFile(join(cwd,'same.txt')));
      await assert.rejects(edit({projectRoot:dirname(cwd),steps:[{action:'write',path:'blocked.txt',text:'x',expectedText:null}]}));
      await mkdir(projectRoot);
      await writeFile(join(projectRoot,'proof.txt'),'before');
      const result=await edit({projectRoot,steps:[{action:'write',path:'proof.txt',text:'after',expectedText:'before'}]});
      assert.equal(await readFile(join(projectRoot,'proof.txt'),'utf8'),'after');
      await assert.rejects(undo({changeRef:result.changeRef}));
      assert.equal(await readFile(join(projectRoot,'proof.txt'),'utf8'),'after');
      await undo({projectRoot,changeRef:result.changeRef});
      assert.equal(await readFile(join(projectRoot,'proof.txt'),'utf8'),'before');
      await assert.rejects(edit({projectRoot,steps:[{action:'write',path:'../escape.txt',text:'escape',expectedText:null}]}));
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
      .submit({}, request(f.workspace, 'Verify sibling project transactions'))
    await run.accepted
    await run.completed
    assert.ok(
      JSON.stringify(f.frames[1]).includes('CROSS-PROJECT-PASS'),
      JSON.stringify(f.events.slice(-8))
    )
    assert.equal(f.events.at(-1).payload.kind, 'done')
  }
)

test(
  'Desktop historical instruction manifest is bound to the persisted request',
  { timeout: 30000 },
  async (t) => {
    const f = await fixture(t, async function* (frame) {
      yield { type: 'text', text: done(frame, 'Manifest proof') }
      yield { type: 'finish', reason: 'stop' }
    })
    const run = f.runtime.resolve('session').submit({}, request(f.workspace))
    await run.accepted
    await run.completed
    const summary = await f.runtime.debugTrace('session')
    assert.ok(summary.turns.length > 0)
    const detail = await f.runtime.debugTrace('session', {
      detailSequence: summary.turns[0].sequence,
    })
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
  }
)

test(
  'Desktop parent reply reaches the next child request once and projects incoming text',
  { timeout: 30000 },
  async (t) => {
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
      else if (
        JSON.stringify(frame).includes(marker) &&
        frame.instructions.includes('子任务只在本次分配范围内理解全貌')
      ) {
        childRequests++
        text = done(frame, 'Child received parent reply.')
      } else text = done(frame, 'Parent finished.')
      yield { type: 'text', text }
      yield { type: 'finish', reason: 'stop' }
    })
    const run = f.runtime.resolve('session').submit({}, request(f.workspace, 'Verify parent reply'))
    await run.accepted
    await run.completed
    assert.equal(f.events.at(-1).payload.kind, 'done')
    assert.equal(childRequests, 1)
    const activity =
      f.events.filter((event) => event.kind === 'conversation-agent').at(-1)?.payload.activity ?? []
    const replies = activity.filter((item) =>
      item.payload.id.startsWith('conversation:communication:reply:')
    )
    assert.equal(replies.length, 1, JSON.stringify(activity))
    assert.equal(replies[0].payload.text, marker)
    assert(!activity.some((item) => item.payload.text === 'child-question-unique-7391'))
  }
)

test(
  'Desktop parent send survives real execution and cold trace replay exactly once',
  { timeout: 45000 },
  async (t) => {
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
        else if (frame.instructions.includes('子任务只在本次分配范围内理解全貌')) {
          assert(
            JSON.stringify(frame).includes(marker),
            'next child model request must contain send'
          )
          childReceived++
          text = done(frame, 'Child consumed send.')
        } else text = done(frame, 'Parent complete.')
        yield { type: 'text', text }
        yield { type: 'finish', reason: 'stop' }
      },
      {
        control: async (options) => {
          controlOptions = options
          return new WorkspaceSession(undefined, f.shells).openControl(options)
        },
      }
    )
    const run = f.runtime.resolve('session').submit({}, request(f.workspace, 'Verify formal send'))
    await run.accepted
    await run.completed
    assert.equal(f.events.at(-1).payload.kind, 'done')
    assert.equal(childReceived, 1)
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
    const coldHandle = await new WorkspaceSession(undefined, f.shells).openControl(controlOptions)
    try {
      const restored = []
      const board = new ConversationAgentBoard((value) => restored.push(value))
      let after = 0
      do {
        const page = await coldHandle.trace({ after, limit: 32, fullContent: true })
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
  }
)

test('read-only session ignores changes from another session in the same workspace', async (t) => {
  const f = await fixture(t, async function* (input) {
    await writeFile(join(f.workspace, 'other-session.txt'), 'written by another session')
    yield { type: 'text', text: done(input, 'No files changed by this session.') }
    yield { type: 'finish', reason: 'stop' }
  })
  const run = f.runtime.resolve('session').submit({}, request(f.workspace))
  await run.completed
  assert.equal(f.events.at(-1).payload.kind, 'done')
  assert(
    !f.events.some(
      (event) =>
        event.kind === 'conversation-run-changes' ||
        event.kind === 'conversation-transaction-changes'
    )
  )
  const assembly = await readFile(
    join(root, 'src/main/bootstrap/assembly/ConversationAssembly.ts'),
    'utf8'
  )
  assert(
    !assembly.includes('runChanges:'),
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
    }),
  })
  const run = f.runtime.resolve('session').submit({}, request(f.workspace))
  await run.completed
  assert.deepEqual(finalReads, ['turn-19'])
  assert.equal(f.events.at(-1).payload.kind, 'done')
})
