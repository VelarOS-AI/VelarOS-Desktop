import assert from 'node:assert/strict'
import { test } from 'node:test'

import { IpcChannel } from '../../../../packages/ipc/src/channels'
import { SidecarTransport, streamGapFrame } from '../../../../src/sidecar-host/transport'

import { reserveLoopbackPort } from './sidecarProcessHarness'

/**
 * 推送方向的**拒绝纪律**（0002 §3 的出方向校验在推送上的那一半）。
 *
 * 快乐路径已经被 `sidecarChatExecution.test.ts` 逐帧走过——那条测试里的每一帧流事件都经过
 * 这里要测的同一段校验。本文件补的是它走不到的另一半：**推送被拒的那两条路**，以及
 * **背压提示帧**（P2a-3）——它只在丢帧排空时才发，两条测试里都到不了那个现场。
 *
 * 为什么值得单独测：拒绝路径的特点是「平时永远不触发」，因此它退化成静默 no-op 时没有任何
 * 现象——直到某天一条形状不对的流事件悄悄下行，在壳侧变成一次查不出根因的渲染异常。
 * 一条会红的断言是这类代码唯一的保鲜手段。
 *
 * 这里不接客户端：`push` 在校验失败时**先抛**，根本走不到「发给谁」那一步，所以一个起听
 * 但无人连接的 transport 就足以观察这两条路。
 */

/** `push` 不看 router，给一个碰到就红的假件即可（碰到 = 被测方法走错了路）。 */
const unusedRouter = {
  get channels(): readonly string[] {
    return []
  },
  dispatch: (): Promise<unknown> => {
    throw new Error('push 路径不应触碰通道路由')
  },
} as unknown as ConstructorParameters<typeof SidecarTransport>[0]['router']

async function withTransport(run: (transport: SidecarTransport) => void): Promise<void> {
  const port = await reserveLoopbackPort()
  const transport = new SidecarTransport({
    environment: { dataRoot: '/unused', host: '127.0.0.1', port, token: 'f'.repeat(32) },
    router: unusedRouter,
  })
  await transport.listen()
  try {
    run(transport)
  } finally {
    await transport.close()
  }
}

test('未登记 zod 的推送通道被具名拒绝，不静默下行', async () => {
  await withTransport((transport) => {
    assert.throws(
      () =>
        transport.push({
          channel: IpcChannel.Chat_TurnContextChanged,
          event: 'stream',
          payload: { sessionId: 's' },
        }),
      (error: Error) => error.message.includes(IpcChannel.Chat_TurnContextChanged),
      '未登记的推送通道必须以点名通道的错误被拒'
    )
  })
})

test('形状不合契约的推送载荷被具名拒绝', async () => {
  await withTransport((transport) => {
    assert.throws(
      () =>
        transport.push({
          channel: IpcChannel.Chat_StreamDelta,
          event: 'stream',
          // 缺 sourceSessionId：壳无处路由，这一帧发出去只会变成一次沉默的丢失。
          payload: { text: 'hi' },
        }),
      (error: Error) => error.message.includes(IpcChannel.Chat_StreamDelta),
      '载荷不合契约时必须点名通道'
    )

    assert.throws(
      () =>
        transport.push({
          channel: IpcChannel.Chat_StreamEvent,
          event: 'stream',
          payload: { event: { type: 'not-a-real-case' }, sourceSessionId: 's' },
        }),
      (error: Error) => error.message.includes(IpcChannel.Chat_StreamEvent),
      '事件 type 不在 11 支闭集里时必须被拒'
    )
  })
})

test('合契约的推送在无人连接时也不抛（校验通过即算成功送达 0 个对端）', async () => {
  await withTransport((transport) => {
    transport.push({
      channel: IpcChannel.Chat_StreamDelta,
      event: 'stream',
      payload: { sequence: 1, sourceSessionId: 's', text: 'hi' },
    })
  })
})

test('背压提示帧与流事件同规格：构造点拼出来的那一帧，出方向校验当场收下', async () => {
  await withTransport((transport) => {
    // `streamGapFrame` 就是背压排空时真正的构造点，`push` 走的是它发送时的同一段校验。
    // 构造点与 `SidecarPushSchemas` 任何一边改了字段名，这一条当场红——P2a-3 要的正是这个咬合。
    transport.push(streamGapFrame(3, new Set(['s1', 's2'])))
    // 点不了名的退化路径：推送载荷里读不出会话 id 时，空数组是「请全量补」。
    transport.push(streamGapFrame(1, new Set()))
  })
})

test('形状不合的背压提示帧被具名拒绝', async () => {
  await withTransport((transport) => {
    assert.throws(
      () =>
        transport.push({
          channel: IpcChannel.Chat_GetStreamSnapshots,
          event: 'stream-gap',
          // 丢零帧不是缺口：这样一帧发出去只会让壳白跑一次重放。
          payload: { droppedFrames: 0, sourceSessionIds: [] },
        }),
      (error: Error) => error.message.includes(IpcChannel.Chat_GetStreamSnapshots),
      'droppedFrames 至少是 1，否则这一帧没有意义'
    )

    assert.throws(
      () =>
        transport.push({
          channel: IpcChannel.Chat_GetStreamSnapshots,
          event: 'stream-gap',
          // 单个 id 不是「一组会话」：壳照着遍历会拿到一串字符。
          payload: { droppedFrames: 2, sourceSessionIds: 's1' },
        }),
      (error: Error) => error.message.includes(IpcChannel.Chat_GetStreamSnapshots),
      'sourceSessionIds 不是字符串数组时必须被拒'
    )
  })
})
