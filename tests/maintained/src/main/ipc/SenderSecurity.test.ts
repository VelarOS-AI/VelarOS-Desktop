// 用途：锁住 IPC 发送方安全门的**默认方向**——默认校验来源，豁免必须是显式且带理由的一条记录。
//
// 这个函数是全应用 IPC 的安全总闸，历史上零测试覆盖；一旦有人把默认值改回「名单外放行」、
// 把 fail-closed 分支改回 fail-open，或者往豁免表里悄悄塞一条空理由，这个文件必须直接变红。
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { IpcChannel } from '@velaros/ipc'

import { validateIpcRequestArgs } from '../../../../../src/main/platform/adapters/ipc/requestSchemas'
import { assertTrustedIpcSender, isHighRiskRendererIpcChannel } from '../../../../../src/main/platform/adapters/ipc/senderPolicy'
import { HighRiskRendererIpcChannels, SenderTrustExemptRendererIpcChannels } from '../../../../../src/main/platform/adapters/ipc/senderPolicy'
import IpcDisconnectedChannels from '../../../../../scripts/checks/ipcDisconnectedChannels.json'

const DevOrigin = 'http://localhost:5173'
const TrustedOrigins = [DevOrigin] as const
const TrustedUrls = ['file:///app/index.html', 'app://velaros/index.html', DevOrigin] as const

interface SenderFrameStub {
  url?: string
  top?: SenderFrameStub
}

/** 主 frame：Electron 里 `mainFrame.top === mainFrame`。 */
function mainFrameEvent(url?: string): { senderFrame: SenderFrameStub } {
  const frame: SenderFrameStub = { url }
  frame.top = frame
  return { senderFrame: frame }
}

/** 子 frame（iframe / webview）：`top` 指向别的帧。 */
function subFrameEvent(url: string): { senderFrame: SenderFrameStub } {
  return { senderFrame: { url, top: { url: 'file:///app/index.html' } } }
}

/** 高危抽样：这几条一旦对任意来源开放，等于把本机执行权交出去。 */
const CriticalChannels = [
  IpcChannel.System_StartConsoleCommand,
  IpcChannel.Config_Set,
  IpcChannel.System_WriteLocalAttachmentFile,
  IpcChannel.Execution_ResolveConfirmation,
] as const

/** 低危抽样：只读查询，历史上不在高危名单里——反转默认后它们同样要过来源门。 */
const OrdinaryChannels = [
  IpcChannel.Chat_LoadFolderRegistry,
  IpcChannel.Project_ListDirectory,
] as const

void describe('IPC 发送方安全门', () => {
  void test('可信来源的主 frame 一律放行', () => {
    for (const channel of [...CriticalChannels, ...OrdinaryChannels]) {
      for (const url of TrustedUrls) {
        assert.doesNotThrow(
          () =>
            assertTrustedIpcSender(channel, mainFrameEvent(url), {
              trustedOrigins: TrustedOrigins,
            }),
          `${channel} @ ${url} 不应被拒绝`
        )
      }
    }
  })

  void test('默认校验来源：不在高危名单里的通道同样拒绝不可信来源', () => {
    for (const channel of OrdinaryChannels) {
      assert.equal(
        isHighRiskRendererIpcChannel(channel),
        false,
        `${channel} 抽样前提：不在高危名单`
      )
      assert.throws(
        () =>
          assertTrustedIpcSender(channel, mainFrameEvent('https://evil.example/x'), {
            trustedOrigins: TrustedOrigins,
          }),
        /拒绝非可信 renderer 来源/,
        `${channel} 必须拒绝外部 origin`
      )
    }
  })

  void test('高危通道拒绝不可信来源与 about:blank', () => {
    for (const channel of CriticalChannels) {
      for (const url of ['https://evil.example/x', 'about:blank']) {
        assert.throws(
          () =>
            assertTrustedIpcSender(channel, mainFrameEvent(url), {
              trustedOrigins: TrustedOrigins,
            }),
          /拒绝非可信 renderer 来源/,
          `${channel} @ ${url} 必须被拒绝`
        )
      }
    }
  })

  void test('子 frame 一律拒绝，哪怕它自己是可信来源', () => {
    for (const channel of [...CriticalChannels, ...OrdinaryChannels]) {
      assert.throws(
        () =>
          assertTrustedIpcSender(channel, subFrameEvent('file:///app/index.html'), {
            trustedOrigins: TrustedOrigins,
          }),
        /拒绝非主 frame/,
        `${channel} 的子 frame 调用必须被拒绝`
      )
    }
  })

  void test('senderFrame 缺失或 top 读不到时 fail-closed', () => {
    assert.throws(
      () =>
        assertTrustedIpcSender(
          IpcChannel.System_StartConsoleCommand,
          {},
          { trustedOrigins: TrustedOrigins }
        ),
      /拒绝非主 frame/
    )
    // 帧已销毁时 Electron 可能把 top 读成空。这条分支历史上是 fail-open。
    assert.throws(
      () =>
        assertTrustedIpcSender(
          IpcChannel.System_StartConsoleCommand,
          { senderFrame: { url: 'file:///app/index.html' } },
          { trustedOrigins: TrustedOrigins }
        ),
      /拒绝非主 frame/
    )
  })

  void test('senderFrame.url 缺失时回落到 sender.getURL', () => {
    assert.doesNotThrow(() =>
      assertTrustedIpcSender(
        IpcChannel.System_StartConsoleCommand,
        { ...mainFrameEvent(), sender: { getURL: () => 'file:///app/index.html' } },
        { trustedOrigins: TrustedOrigins }
      )
    )
  })
})

void describe('IPC 通道安全等级名单的防腐', () => {
  void test('Hook 提交必须携带匹配命令的实际用户输入，失败回报必须带完整票据', () => {
    const request = {
      sessionId: 'session-a',
      hookSubmission: { commandId: 'command-a', deliveryId: 'delivery-a' },
      messages: [{ role: 'user' as const, messageId: 'command-a', textBlocks: ['Run this task'], toolCalls: [] }],
    }
    assert.deepEqual(validateIpcRequestArgs(IpcChannel.Chat_Send, [request]), [request])
    assert.throws(() => validateIpcRequestArgs(IpcChannel.Chat_Send, [{ ...request, messages: [] }]),
      /Invalid IPC request payload/u)
    assert.throws(() => validateIpcRequestArgs(IpcChannel.Chat_Send, [{
      ...request,
      messages: [{ ...request.messages[0]!, messageId: 'another-command' }],
    }]), /Invalid IPC request payload/u)
    assert.throws(() => validateIpcRequestArgs(IpcChannel.Chat_HookTaskFailed, [{
      commandId: 'command-a', deliveryId: '', error: 'preparation failed',
    }]), /Invalid IPC request payload/u)
  })

  void test('官网页面入口只接受注册页与产品改进数据说明页', () => {
    assert.deepEqual(validateIpcRequestArgs(IpcChannel.Account_OpenWebsitePage, ['register']), [
      'register',
    ])
    assert.deepEqual(
      validateIpcRequestArgs(IpcChannel.Account_OpenWebsitePage, ['privacy-product-improvement']),
      ['privacy-product-improvement']
    )
    assert.throws(
      () =>
        validateIpcRequestArgs(IpcChannel.Account_OpenWebsitePage, [
          'https://evil.example/privacy',
        ] as never),
      /Invalid IPC request payload/
    )
  })

  void test('来源校验豁免表：每条豁免都必须写下理由', () => {
    for (const [channel, reason] of SenderTrustExemptRendererIpcChannels) {
      assert.ok(reason.trim().length >= 8, `豁免通道 ${channel} 缺少可读的豁免理由`)
    }
  })

  void test('要害通道不得进入豁免表', () => {
    for (const channel of CriticalChannels) {
      assert.equal(
        SenderTrustExemptRendererIpcChannels.has(channel),
        false,
        `${channel} 绝不能豁免来源校验`
      )
      assert.equal(isHighRiskRendererIpcChannel(channel), true, `${channel} 必须留在高危名单里`)
    }
  })

  void test('高危名单里的每条通道都必须配有参数 schema', () => {
    // 高危通道缺 schema 时 validateIpcRequestArgs 抛 'Missing IPC request schema'，
    // 这正是名单腐化（加了通道忘了加 schema）的信号；这里把它锁成零容忍。
    // 主进程一侧已断开的通道没有处理者，调用到不了校验，按共享名单暂免。
    const disconnected = new Set<string>(
      IpcDisconnectedChannels.channels.map((name) => IpcChannel[name as keyof typeof IpcChannel])
    )
    for (const channel of HighRiskRendererIpcChannels) {
      if (disconnected.has(channel)) continue
      try {
        validateIpcRequestArgs(channel, [] as never)
      } catch (error) {
        assert.doesNotMatch(
          String((error as Error).message),
          /Missing IPC request schema/,
          `${channel} 在高危名单里却没有 zod schema`
        )
      }
    }
  })
})
