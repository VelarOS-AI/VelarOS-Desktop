import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import type {
  ChatStreamDeltaEnvelope,
  ChatStreamEventEnvelope,
  ChatStreamSnapshot,
} from '@velaros-ai/agent/protocol'

import {
  ChatStreamDeltaEnvelopeSchema,
  ChatStreamEventEnvelopeSchema,
} from '../../../../packages/ipc/src/chatStreamEventSchemas'
import {
  ChatGetStreamSnapshotsResponseSchema,
  ChatLoadOlderMessagesResponseSchema,
} from '../../../../packages/ipc/src/sidecarChannelSchemas'

import {
  bootSidecar,
  type BootedSidecar,
  BootTimeoutMs,
  buildSidecarBundle,
  FakeToken,
  type ReceivedPush,
  SidecarClient,
  terminate,
} from './sidecarProcessHarness'

/**
 * chat 执行域的端到端（0003 规格裁决 1 与 3 的验收面）。
 *
 * 跑的是**真的那条链**：真进程、真 socket、真 `ChatExecutionCoordinator` /
 * `ChatStreamBridge` / `chatStreamSnapshotStore`，模型那一端换成一个脚本化 provider。
 *
 * ## 假的只有模型，而且是经产品自己的扩展点进去的
 * provider script（`<cwd>/.velaros/dev.json` + 一个 JS 文件）是产品**既有的**本地 provider
 * 注入机制，不是为测试开的后门：同一个入口在开发机上装着真的 provider（仓库根的
 * `.velaros/` 就有一个）。因此这里没有一行"测试专用"的产品代码——sidecar 不知道自己在被测。
 *
 * 换句话说：把模型换掉之后，剩下的每一层都是发版路径上那一层。
 *
 * ## 为什么 provider script 用环境变量取节奏
 * 同一个脚本要服务两种节奏：快乐路径要一口气流完，中止用例要慢到能在流中途插进一条
 * `chat:abort`。把节奏放进 env 而不是写两个脚本，是为了让两个用例流的是**同一段代码**
 * ——否则"中止时的流"与"正常时的流"会变成两条各自演化的路。
 */

/** 脚本化 provider 的 id 与模型名；与下面脚本里的 manifest 一致。 */
const ScriptedProviderId = 'scripted-stream'
const ScriptedModelId = 'scripted-echo'
/** provider script 读的节奏环境变量。 */
const ScriptedChunksEnv = 'VELAROS_SCRIPTED_CHUNKS'
const ScriptedChunkDelayEnv = 'VELAROS_SCRIPTED_CHUNK_DELAY_MS'
/** 分块之间的分隔符（内容里不会出现）。 */
const ChunkSeparator = '|'
/** 线性主线的 branch id（协议里的 `DEFAULT_ACTIVE_BRANCH_ID`）。 */
const ActiveBranchId = 'main'

/**
 * 脚本化 provider 的源码。
 *
 * 形状是 AI SDK 的 `LanguageModelV3`（与 `tests/maintained/src/main/agent/StreamTurnAbort.test.ts`
 * 里那个内联假模型同款），因为链路最深处 `ModelRequestClient.streamText` 要的就是它。
 * 只实现 `doStream`：纯净聊天路只走流式，`doGenerate` 被调到就是链路走错了，所以让它抛。
 *
 * `abortSignal` 在每个分块前后各查一次：中止用例要的正是"停在半路"，而不是"跑完再丢弃"。
 */
const ProviderScriptSource = `
const ProviderId = '${ScriptedProviderId}'

function readPlan() {
  const chunks = (process.env.${ScriptedChunksEnv} || 'Hello${ChunkSeparator} world').split('${ChunkSeparator}')
  const delayMs = Number(process.env.${ScriptedChunkDelayEnv} || '0')
  return { chunks, delayMs }
}

module.exports = {
  manifest: {
    id: ProviderId,
    label: 'Scripted Stream',
    description: 'deterministic scripted stream for sidecar chat-execution integration tests',
    defaultBaseURL: 'http://127.0.0.1:1/scripted',
    defaultApiKey: '',
    apiKeyOptional: true,
    baseURLConfigurable: false,
    enabledByDefault: true,
    defaultModel: '${ScriptedModelId}',
    models: [{ id: '${ScriptedModelId}', label: 'Scripted Echo', contextWindow: 8192, available: true }],
  },
  createLanguageModelFactory: () => (modelId) => ({
    specificationVersion: 'v3',
    provider: ProviderId,
    modelId,
    supportedUrls: {},
    async doGenerate() {
      throw new Error('scripted provider streams only')
    },
    async doStream(options) {
      const { chunks, delayMs } = readPlan()
      const signal = options.abortSignal
      return {
        stream: new ReadableStream({
          async start(controller) {
            controller.enqueue({ type: 'stream-start', warnings: [] })
            controller.enqueue({ type: 'text-start', id: 'text-1' })
            for (const chunk of chunks) {
              if (signal && signal.aborted) break
              if (delayMs > 0) await new Promise((settle) => setTimeout(settle, delayMs))
              if (signal && signal.aborted) break
              controller.enqueue({ type: 'text-delta', id: 'text-1', delta: chunk })
            }
            controller.enqueue({ type: 'text-end', id: 'text-1' })
            controller.enqueue({
              type: 'finish',
              finishReason: { unified: 'stop', raw: 'stop' },
              usage: {
                inputTokens: { total: undefined, noCache: undefined, cacheRead: undefined, cacheWrite: undefined },
                outputTokens: { total: undefined, text: undefined, reasoning: undefined },
              },
            })
            controller.close()
          },
        }),
      }
    },
  }),
}
`

/**
 * 造一个只含脚本化 provider 的工作目录。
 *
 * 返回的目录同时当 sidecar 的 `cwd` 与 `HOME`：`<cwd>/.velaros/dev.json` 是要装的那一份，
 * `<home>/.velaros/dev.json` 是**第二候选**——开发机上真的存在（仓库根那份是 cwd 候选，
 * 开发者个人那份是 home 候选）。两个都指到临时目录，测试进程才与开发机的 provider 隔离。
 */
function createScriptedProviderWorkspace(): string {
  const workspace = mkdtempSync(join(tmpdir(), 'velaros-sidecar-provider-'))
  const scriptsDir = join(workspace, '.velaros/provider-scripts')
  mkdirSync(scriptsDir, { recursive: true })
  writeFileSync(join(scriptsDir, 'scriptedStream.js'), ProviderScriptSource, 'utf8')
  writeFileSync(
    join(workspace, '.velaros/dev.json'),
    JSON.stringify(
      { providerScripts: { enabled: true, scripts: ['provider-scripts/scriptedStream.js'] } },
      undefined,
      2
    ),
    'utf8'
  )
  return workspace
}

/** 起一台装了脚本化 provider 的 sidecar。 */
function bootScriptedSidecar(chunks: readonly string[], chunkDelayMs: number): Promise<BootedSidecar> {
  const workspace = createScriptedProviderWorkspace()
  return bootSidecar({
    cwd: workspace,
    env: {
      HOME: workspace,
      [ScriptedChunksEnv]: chunks.join(ChunkSeparator),
      [ScriptedChunkDelayEnv]: String(chunkDelayMs),
    },
  })
}

/** 把 chat 配置切到脚本化 provider——走的是壳将来会走的那条本地 API-key 写入路径。 */
async function selectScriptedProvider(client: SidecarClient): Promise<void> {
  const chatConfig = (await client.requestOk('cfg-read', 'config:get', 'chat')) as Record<
    string,
    unknown
  >
  await client.requestOk('cfg-write', 'config:set', [
    'chat',
    {
      ...chatConfig,
      provider: ScriptedProviderId,
      model: ScriptedModelId,
      apiKey: 'local-api-key',
      baseURL: 'http://127.0.0.1:1/scripted',
    },
  ])
}

/** 一条纯净聊天发送请求（P2a 的形态：无工具、文本 + 代码块）。 */
function scriptedSendRequest(sessionId: string, text: string): Record<string, unknown> {
  return {
    agentSurfaceId: 'chat',
    locale: 'zh-CN',
    messages: [{ role: 'user', textBlocks: [text], toolCalls: [] }],
    pureChatMode: true,
    sessionId,
  }
}

/** 推送里的文本增量（按到达序）。 */
function deltaEnvelopes(pushes: readonly ReceivedPush[]): ChatStreamDeltaEnvelope[] {
  return pushes
    .filter((push) => push.channel === 'chat:stream-delta')
    .map((push) => {
      const parsed = ChatStreamDeltaEnvelopeSchema.safeParse(push.payload)
      assert.equal(parsed.success, true, `推送的 delta 载荷不合 wire schema：${JSON.stringify(push)}`)
      return parsed.data as ChatStreamDeltaEnvelope
    })
}

/** 推送里的结构化事件（按到达序）。 */
function eventEnvelopes(pushes: readonly ReceivedPush[]): ChatStreamEventEnvelope[] {
  return pushes
    .filter((push) => push.channel === 'chat:stream-event')
    .map((push) => {
      const parsed = ChatStreamEventEnvelopeSchema.safeParse(push.payload)
      assert.equal(parsed.success, true, `推送的 event 载荷不合 wire schema：${JSON.stringify(push)}`)
      return parsed.data as ChatStreamEventEnvelope
    })
}

/** 某个 runtime state kind 是否已经到过。 */
function hasStateKind(pushes: readonly ReceivedPush[], kind: string): boolean {
  return eventEnvelopes(pushes).some(
    (envelope) => envelope.event.type === 'state' && envelope.event.payload.kind === kind
  )
}

/** 把推送折成 `(sequence, 内容)` 序列，用于与快照逐项比对。 */
function pushTimeline(pushes: readonly ReceivedPush[]): Array<[number, string]> {
  return pushes
    .filter((push) => push.channel === 'chat:stream-delta' || push.channel === 'chat:stream-event')
    .map((push) => {
      const payload = push.payload as { sequence?: number }
      const sequence = payload.sequence ?? -1
      const body =
        push.channel === 'chat:stream-delta'
          ? `delta:${(push.payload as ChatStreamDeltaEnvelope).text}`
          : `event:${JSON.stringify((push.payload as ChatStreamEventEnvelope).event)}`
      return [sequence, body] as [number, string]
    })
}

/** 快照折成同一种 `(sequence, 内容)` 序列。 */
function snapshotTimeline(snapshot: ChatStreamSnapshot): Array<[number, string]> {
  return snapshot.items.map((item) =>
    item.kind === 'delta'
      ? ([item.sequence, `delta:${item.text}`] as [number, string])
      : ([item.sequence, `event:${JSON.stringify(item.event)}`] as [number, string])
  )
}

/** 拿单会话快照；没有就抛（断言消息里带上服务端答的原样）。 */
function requireSnapshot(result: unknown, sessionId: string): ChatStreamSnapshot {
  const parsed = ChatGetStreamSnapshotsResponseSchema.safeParse(result)
  assert.equal(parsed.success, true, `快照响应不合契约：${JSON.stringify(result)}`)
  const snapshots = parsed.data as ChatStreamSnapshot[]
  const snapshot = snapshots.find((item) => item.sourceSessionId === sessionId)
  assert.ok(snapshot, `快照里没有会话 ${sessionId}：${JSON.stringify(snapshots)}`)
  return snapshot
}

/** 收敛并清掉临时数据根。 */
async function shutdown(sidecar: BootedSidecar): Promise<void> {
  if (sidecar.child.exitCode === null) await terminate(sidecar.child)
  rmSync(sidecar.dataRoot, { force: true, recursive: true })
}

test(
  '脚本化 provider 一轮真发送：流式 delta 下行、快照重放与推送逐项等价',
  { timeout: BootTimeoutMs },
  async () => {
    buildSidecarBundle()
    const chunks = ['Hello', ', ', 'sidecar', '!']
    const sidecar = await bootScriptedSidecar(chunks, 0)
    const sessionId = 'sess-stream'

    try {
      const client = await SidecarClient.connect(sidecar.port, FakeToken)
      try {
        await selectScriptedProvider(client)

        const accepted = await client.request('send-1', 'chat:send', scriptedSendRequest(sessionId, '你好'))
        assert.equal(accepted.ok, true, `chat:send 未被受理：${JSON.stringify(accepted.error)}`)
        assert.equal(accepted.result, null, 'chat:send 是「受理」语义，答 null 而不是等 run 结束')

        await client.waitForPushes(
          (pushes) => hasStateKind(pushes, 'done'),
          '流走到 done 终态',
          BootTimeoutMs
        )

        // 1. 文本按分块逐条下行，拼起来正是脚本写的那句话。
        const deltas = deltaEnvelopes(client.pushes)
        assert.deepEqual(
          deltas.map((envelope) => envelope.text),
          chunks,
          '每个脚本分块都应当作为一条独立 delta 下行（逐 token 揭示的前提）'
        )
        for (const envelope of deltas) {
          assert.equal(envelope.sourceSessionId, sessionId, 'delta 必须带会话 id 供壳侧路由')
        }

        // 2. sequence 单调递增——重连按 cursor 补发的全部依据。
        const timeline = pushTimeline(client.pushes)
        const sequences = timeline.map(([sequence]) => sequence)
        assert.ok(
          sequences.every((sequence) => sequence > 0),
          `每帧推送都必须带 sequence：${JSON.stringify(timeline)}`
        )
        assert.deepEqual(
          sequences,
          [...sequences].sort((left, right) => left - right),
          `推送 sequence 必须单调递增：${JSON.stringify(sequences)}`
        )

        // 3. 重放等价：快照里的条目与推送逐项同序同内容同 sequence。
        //    这是「断线重连后重放一致」（0003 §3 验收）在服务侧唯一可机械化的那一半。
        const snapshot = requireSnapshot(
          await client.requestOk('snap-all', 'chat:get-stream-snapshots', null),
          sessionId
        )
        assert.deepEqual(
          snapshotTimeline(snapshot),
          timeline,
          '快照重放必须与推送逐项等价（同序、同内容、同 sequence）'
        )
        assert.equal(snapshot.isStreaming, false, 'done 之后快照不应再自称 streaming')
        assert.equal(
          snapshot.latestSequence,
          sequences[sequences.length - 1],
          'latestSequence 必须等于最后一帧的 sequence'
        )

        // 4. 带游标的重放只补尾巴——壳重连时正是这么调。
        const cursor = sequences[Math.floor(sequences.length / 2)]!
        const tail = requireSnapshot(
          await client.requestOk('snap-tail', 'chat:get-stream-snapshots', {
            cursors: [{ afterSequence: cursor, sessionId }],
          }),
          sessionId
        )
        assert.deepEqual(
          snapshotTimeline(tail),
          timeline.filter(([sequence]) => sequence > cursor),
          'afterSequence 之后的条目才该补发'
        )
      } finally {
        client.close()
      }
    } finally {
      await shutdown(sidecar)
    }
  }
)

test('流中途 chat:abort：停在半路、收敛到 aborted 终态、之后不再有增量', { timeout: BootTimeoutMs }, async () => {
  buildSidecarBundle()
  // 八个分块、每块 120ms：足够慢，能在流中途插进一条中止；也足够快，整个用例仍在秒级。
  const chunks = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8']
  const sidecar = await bootScriptedSidecar(chunks, 120)
  const sessionId = 'sess-abort'

  try {
    const client = await SidecarClient.connect(sidecar.port, FakeToken)
    try {
      await selectScriptedProvider(client)
      await client.requestOk('send-abort', 'chat:send', scriptedSendRequest(sessionId, '慢慢说'))

      // 等到确实流起来了（拿到两条增量）再中止——否则测的是「还没开始就停」。
      await client.waitForPushes(
        (pushes) => deltaEnvelopes(pushes).length >= 2,
        '至少两条增量已下行',
        BootTimeoutMs
      )
      const deltasBeforeAbort = deltaEnvelopes(client.pushes).length
      assert.ok(
        deltasBeforeAbort < chunks.length,
        `中止必须发生在流中途，但此刻 ${deltasBeforeAbort} 条增量已经全部到齐了`
      )

      const aborted = await client.requestOk('abort-1', 'chat:abort', { sessionId })
      assert.equal((aborted as { aborted: boolean }).aborted, true, 'chat:abort 对一条在跑的执行应确认 aborted')

      await client.waitForPushes(
        (pushes) => hasStateKind(pushes, 'aborted'),
        '流收敛到 aborted 终态',
        BootTimeoutMs
      )

      // 终态之后不能再有增量：壳靠终态帧收掉「执行中」态，之后还来 delta 会让转录长出
      // 一段没人负责的尾巴。留一段时间窗真等一等，而不是当场断言。
      const deltasAtTerminal = deltaEnvelopes(client.pushes).length
      await new Promise((settle) => {
        const timer = setTimeout(settle, 600)
        timer.unref()
      })
      assert.equal(
        deltaEnvelopes(client.pushes).length,
        deltasAtTerminal,
        'aborted 之后不应再有文本增量下行'
      )
      assert.ok(
        deltasAtTerminal < chunks.length,
        `中止应当截断脚本剩下的分块，但 ${chunks.length} 块全到了`
      )

      // 快照与推送同样等价：中止路径的落盘不能比正常路径少一帧。
      const snapshot = requireSnapshot(
        await client.requestOk('snap-abort', 'chat:get-stream-snapshots', null),
        sessionId
      )
      assert.deepEqual(
        snapshotTimeline(snapshot),
        pushTimeline(client.pushes),
        '中止路径的快照重放同样必须与推送逐项等价'
      )
    } finally {
      client.close()
    }
  } finally {
    await shutdown(sidecar)
  }
})

test('SIGTERM 等待真实执行终止并落盘恢复终态后退出', { timeout: BootTimeoutMs }, async () => {
  buildSidecarBundle()
  const sidecar = await bootScriptedSidecar(Array.from({ length: 40 }, (_, index) => `chunk-${index}`), 100)
  const client = await SidecarClient.connect(sidecar.port, FakeToken)
  try {
    await selectScriptedProvider(client)
    await client.requestOk('send-shutdown', 'chat:send', scriptedSendRequest('sess-shutdown', '继续输出'))
    await client.waitForPushes((pushes) => deltaEnvelopes(pushes).length > 0, '执行已开始', BootTimeoutMs)
    assert.equal(await terminate(sidecar.child), 0)
    const recoveryFiles = readdirSync(sidecar.dataRoot, { recursive: true })
      .filter((path): path is string => typeof path === 'string' && path.endsWith('stream-recovery-v1.jsonl'))
    assert.equal(recoveryFiles.length, 1)
    const recovery = readFileSync(join(sidecar.dataRoot, recoveryFiles[0]!), 'utf8')
    assert.match(recovery, /"kind"\s*:\s*"aborted"/u, '进程退出前必须提交实际取消终态')
    assert.equal(hasStateKind(client.pushes, 'aborted'), true, '摘出口前仍应下行取消终态')
  } finally { client.close(); await shutdown(sidecar) }
})

test('分页转录读取：按用户消息边界对齐，loadedFromIndex 即下一页游标', { timeout: BootTimeoutMs }, async () => {
  buildSidecarBundle()
  const sidecar = await bootScriptedSidecar(['unused'], 0)
  const sessionId = 'sess-paging'
  const messageCount = 12

  try {
    const client = await SidecarClient.connect(sidecar.port, FakeToken)
    try {
      // 先写一份 12 条消息的转录（user / assistant 交替，与真实会话同形）。
      const messages = Array.from({ length: messageCount }, (_unused, index) => ({
        blocks: [{ type: 'text', text: `m${index}` }],
        id: `msg-${index}`,
        role: index % 2 === 0 ? 'user' : 'assistant',
        timestamp: 1_700_000_000_000 + index,
      }))
      // timeline key 必须是 `branch:{activeBranchId}`：写路径按这条键过滤输入
      // （每个会话只有一条线性主线），键对不上就整条 timeline 被丢弃、盘上留下空会话。
      await client.requestOk('save-1', 'chat:save-session-state', {
        sessionId,
        snapshot: {
          session: { activeBranchId: ActiveBranchId, id: sessionId, title: '分页样本' },
          timelines: [{ key: `branch:${ActiveBranchId}`, messages }],
          version: 1,
        },
      })

      // 从尾部往前翻，每次拿 5 条；游标就是上一页答的 loadedFromIndex。
      const seen: string[] = []
      let beforeIndex = messageCount
      let hasMore = true
      let pages = 0
      while (hasMore) {
        const raw = await client.requestOk('page', 'chat:load-older-messages', {
          beforeIndex,
          count: 5,
          sessionId,
        })
        const parsed = ChatLoadOlderMessagesResponseSchema.safeParse(raw)
        assert.equal(parsed.success, true, `分页响应不合契约：${JSON.stringify(raw)}`)
        const page = parsed.data!

        assert.ok(
          page.loadedFromIndex < beforeIndex,
          `每一页都必须真的前进，否则分页不收敛：loadedFromIndex=${page.loadedFromIndex} beforeIndex=${beforeIndex}`
        )
        // 边界对齐的可观察后果：每页第一条永远是 user 消息，不会从半个回合中间切开。
        assert.equal(page.messages[0]?.role, 'user', '每页起点必须对齐到用户消息边界')

        seen.unshift(...page.messages.map((message) => message.id))
        beforeIndex = page.loadedFromIndex
        hasMore = page.hasMore
        pages += 1
        assert.ok(pages <= messageCount, '分页没有收敛（页数超过消息总数）')
      }

      assert.equal(beforeIndex, 0, 'hasMore 转 false 时必须已经翻到 0')
      assert.deepEqual(
        seen,
        messages.map((message) => message.id),
        '逐页翻完必须恰好覆盖整份转录，且不重不漏'
      )

      // 会话不存在 = 分页的正常终点，不是失败。
      const missing = await client.requestOk('page-missing', 'chat:load-older-messages', {
        beforeIndex: 10,
        count: 5,
        sessionId: 'sess-does-not-exist',
      })
      assert.deepEqual(
        missing,
        { hasMore: false, loadedFromIndex: 10, messages: [] },
        '未知会话应答空页而不是报错'
      )
    } finally {
      client.close()
    }
  } finally {
    await shutdown(sidecar)
  }
})

test('云托管 provider 具名拒绝：account 域未点亮时 chat:send 不受理', { timeout: BootTimeoutMs }, async () => {
  buildSidecarBundle()
  const sidecar = await bootScriptedSidecar(['unused'], 0)

  try {
    const client = await SidecarClient.connect(sidecar.port, FakeToken)
    try {
      const chatConfig = (await client.requestOk('cloud-read', 'config:get', 'chat')) as Record<
        string,
        unknown
      >
      await client.requestOk('cloud-write', 'config:set', [
        'chat',
        { ...chatConfig, model: 'velar/chat', provider: 'velar' },
      ])

      const refused = await client.request(
        'cloud-send',
        'chat:send',
        scriptedSendRequest('sess-cloud', '你好')
      )
      assert.equal(refused.ok, false, '云托管 provider 下的发送必须被拒绝')
      const error = JSON.stringify(refused.error)
      assert.match(error, /AUTH/u, '拒绝码必须是 AUTH')
      assert.match(error, /account/u, '拒绝文案必须点名未点亮的 account 域')
    } finally {
      client.close()
    }
  } finally {
    await shutdown(sidecar)
  }
})
