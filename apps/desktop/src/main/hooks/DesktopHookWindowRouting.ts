import { randomUUID } from 'node:crypto'

import { isNonBlankString } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import type { BrowserWindow } from 'electron'

import { IpcChannel } from '@velaros/ipc'

import { typedIpc } from '../ipc/TypedIpc'

import { velarHookBridgePing, velarHookBridgeReady } from './VelarHookBridgeReady'

/** 新开/冷启动窗口的 renderer 完成水合并挂上 hook 桥订阅的等待上限。 */
const HookRendererBridgeReadyTimeoutMs = 15_000

/** 截图前留给 React 提交 + 合成一帧的预算（ms）。capturePage 没有"绘制完成"信号可等。 */
const WindowFrameSettleMs = 180
/** 落定屏障里 ping 往返的上限：桥不活时不拖慢截图，按尽力而为继续拍。 */
const WindowFrameSettlePingTimeoutMs = 2_000

/**
 * 界面落定屏障：等 renderer 把此前排队的界面指令消费完，再给一帧预算。
 *
 * ping/pong 走的是同一个 webContents 的有序通道，pong 回来即证明先发的那条指令（会话选中 /
 * 路由跳转）的回调已经执行过；但 React 提交与合成还在后面，所以补一段固定帧预算。这不是
 * "猜多久够"——是 Electron 没有给 capturePage 提供绘制完成信号，只能用可解释的下界代替。
 *
 * 两个调用点共用一份：**带会话截图**（前面刚发过选中）与 **navigate 之后**（前面刚改过 hash）。
 * 两处各写一份就会像上一轮那样只修好一处——而控制面自证路径恰恰走的是没修的那条：
 * 不带 `--session` 的 screenshot（带了会把主窗口拉回聊天页）。
 *
 * 覆盖不到的一格（刻意）：首次进设置页要现下载懒 chunk，屏障管不到网络/磁盘往返；那一格
 * 靠重拍一张，不假装屏障是全的。
 */
async function settleHookWindowFrame(window: BrowserWindow): Promise<void> {
  const nonce = `hook-window-settle-${randomUUID()}`
  const pong = velarHookBridgePing.waitForPong(nonce, WindowFrameSettlePingTimeoutMs)
  typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookBridgePing, { nonce })
  await pong
  await TimerScope.sleep(WindowFrameSettleMs, { label: 'hook.window.settle' })
}

/** Desktop hook 会话恒路由主窗口聊天面。 */
type HookSessionSurface = 'chat'

function normalizeHookText(value: unknown): Nullable<string> {
  return isNonBlankString(value) ? value.trim() : null
}

interface DesktopHookWindowRouterDependencies {
  /** 解析 hook 目标会话的 surface 与项目根（ChatService 提供）。 */
  resolveHookSessionSurface: (
    sessionId: string
  ) => Promise<{ surface: HookSessionSurface; projectRoot: Nullable<string> }>
  /** hook 目标窗口窄查询（WindowIdentity 标签判定，由装配注入避免反向依赖 bootstrap）。 */
  resolveHookTargetWindow: () => Nullable<BrowserWindow>
}

/**
 * hook 目标窗口解析+聚焦（所有可见性操作的共同前置）。
 * 界面反馈硬要求：不论 send/focus/screenshot，都要把用户视线带到实际操作的会话上。
 * 所有 Desktop hook 会话都路由主窗口聊天面。
 * 随后 restore/show/focus，可选等 renderer hook 桥就绪（发消息前必须等，避免丢事件）。
 */
class DesktopHookWindowRouter {
  constructor(private readonly deps: DesktopHookWindowRouterDependencies) {}

  public async resolveAndFocusHookWindow(
    sessionId: string,
    options: { waitBridgeReady?: boolean; assertCurrent?: () => void } = {}
  ): Promise<{
    window: BrowserWindow
    surface: HookSessionSurface
    projectRoot: Nullable<string>
  }> {
    const { resolveHookTargetWindow } = this.deps
    const { surface, projectRoot } = await this.deps.resolveHookSessionSurface(sessionId)
    options.assertCurrent?.()
    const window = resolveHookTargetWindow()
    options.assertCurrent?.()
    if (!window) {
      throw new AppError('VALIDATION', 'No Velar window is available for the hook session.')
    }

    if (options.waitBridgeReady) {
      const ready = await velarHookBridgeReady.waitFor(
        window.webContents,
        HookRendererBridgeReadyTimeoutMs
      )
      options.assertCurrent?.()
      if (!ready) {
        throw new AppError('TIMEOUT', 'Window renderer did not become hook-ready in time.')
      }
    }

    options.assertCurrent?.()
    if (window.isMinimized()) window.restore()
    if (!window.isVisible()) window.show()
    window.focus()
    // 界面反馈硬要求的另一半:窗口前置只是 OS 级,聊天界面还要真的切到目标会话。
    // 通知 renderer 把目标会话选中(等价侧边栏点击;成员/folder id 由 renderer 解析,
    // 不存在的目标由 renderer 静默忽略——send 新建路径会自己激活)。缺这一步时 focus/send
    // 对已存在会话只聚焦窗口、界面永远停在原成员(真机踩坑)。
    typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookFocusSession, { sessionId })
    return { window, surface, projectRoot }
  }
}

export {
  DesktopHookWindowRouter,
  HookRendererBridgeReadyTimeoutMs,
  normalizeHookText,
  settleHookWindowFrame,
}
export type { HookSessionSurface }
