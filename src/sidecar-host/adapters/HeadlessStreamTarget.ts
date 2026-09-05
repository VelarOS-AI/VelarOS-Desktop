import type { BrowserWindow } from 'electron'

/**
 * `ChatExecutionCoordinator.run` / `ChatStreamBridge` 要的那个「窗口」在 headless 下的替身。
 *
 * ## 它不是窗口，是一枚流目标令牌
 * 0002 规格 §2 最后一行把窗口域整个划给壳：`BrowserWindow` 不进 sidecar。但执行链上有一个
 * 位置形参声明成 `BrowserWindow`，而链路对它只读三样东西：
 *
 * | 读取点 | 用途 | headless 语义 |
 * | --- | --- | --- |
 * | `window.id` | 写进 `AgentExecutionConfig.windowId`（诊断字段）与流桥日志 | 恒为 {@link HeadlessStreamTargetId}：sidecar 只有一个流目标 |
 * | `window.isDestroyed()` | 关窗后不再 send，避免 IPC 抛错 | 恒 false：连接的生死由 transport 的连接表管，不由这里 |
 * | `window.webContents` | `typedIpc.renderer.send` 的收件人，并检查其销毁态 | id 被 headless typed-ipc 丢弃；销毁态恒 false，连接由 transport 管理 |
 *
 * 三样都不需要 Electron。所以这里给的不是「假窗口」，是一枚只满足这三处读取的令牌——
 * 名字照实叫 stream target，免得下一个读代码的人以为 sidecar 里真有窗口。
 *
 * ## 为什么要 cast
 * `ChatExecutionCoordinator.run(window: BrowserWindow, …)` 的形参类型来自真 `electron` 的
 * 类型（typecheck 走的是真 Electron 类型，只有**打包**才把模块换成替身）。要么改产品签名，
 * 要么在这里 cast——改签名会动到正在发版的 Electron 路径，是判决线另一侧的事（程序规则：
 * additive only）。所以 cast 收在本文件一处，并由上表逐行说明它凭什么成立。
 */

/** headless 唯一的流目标 id；与 Electron 侧任何真实 `BrowserWindow.id` 不冲突（真 id 从 1 起）。 */
const HeadlessStreamTargetId = 0

/** 令牌的真实形状——上表那三样，一样不多。 */
interface HeadlessStreamTarget {
  readonly id: number
  isDestroyed(): boolean
  readonly webContents: { readonly id: number; isDestroyed(): boolean }
}

const headlessStreamTarget: HeadlessStreamTarget = {
  id: HeadlessStreamTargetId,
  isDestroyed: () => false,
  webContents: { id: HeadlessStreamTargetId, isDestroyed: () => false },
}

/**
 * 交给执行链的那一枚令牌。
 *
 * 单例而不是每次 run 新建：`windowId` 在执行配置里是**同一个宿主**的标识，每轮换一个值会让
 * 按 windowId 聚合的诊断记录把一次会话拆成 N 份。
 */
function resolveHeadlessStreamTarget(): BrowserWindow {
  return headlessStreamTarget as unknown as BrowserWindow
}

export { HeadlessStreamTargetId, resolveHeadlessStreamTarget }
export type { HeadlessStreamTarget }
