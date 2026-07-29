import type { ModShellNativeModule } from '@velaros/ipc'

/**
 * 壳贡献的命令路由 —— **声明式意图闭集 + 一处收口的执行器**（蓝图 §十 10.4）。
 *
 * 三轴的 `command` 字段**不是函数，是意图**：声明式意图可被索引、可被权限审计、可在 headless
 * 宿主上不激活（裁决 9 判据原句）。v1 闭集恰好四条：
 *  - `send-prompt`       往当前会话投一条预置提示词（mod 想「做点什么」的绝大多数场景，
 *                        本质是驱动 agent，不是驱动 UI）；
 *  - `open-panel`        打开一个已注册的 `ui.sidePanels` 项（唯一的导航原语，不给任意路由跳转）；
 *  - `invoke-capability` 调用能力 —— **必须经 Ring 0 permission broker**，默认 deny；
 *  - `open-url`          外链交宿主 URL 策略（不给它，mod 就会用 T2 沙箱里的 window.open 绕）。
 *
 * 另有两个**非声明式**成员，各有明确的把门规则：
 *  - `builtin-callback`：壳自身注册项的回调位。**仅 `source === null` 可用**，manifest 解析器
 *    物理不产出它，注册表索引再拦一道（见 registry 的校验④）。自食狗粮要求官方件走同一张
 *    注册表，而「切换文件树」这类纯壳内 UI 状态没有对应意图——给它硬造一条意图，才是把
 *    壳内部形状对外冻结成生态契约。
 *  - `code-handler`：T3 档的代码 handler 位。**信任级门在解析期**（未放行的 mod 物理产不出
 *    这条命令），执行器这里只判宿主有没有装载出口；缺席回不可用而不是静默无响应。
 *
 * 执行器一处收口的意义：**UI 不是绕开权限门的后门**。任何贡献想产生副作用，只有经过这里，
 * 因此「哪些副作用可能发生」是可枚举的——端口缺席即失败关闭（fail-closed），不做尽力而为。
 */

/** 10.4 的声明式意图闭集（mod 能声明的全部命令）。 */
export const ShellDeclarativeIntentKinds = [
  'send-prompt',
  'open-panel',
  'invoke-capability',
  'open-url',
] as const

export type ShellDeclarativeIntentKind = (typeof ShellDeclarativeIntentKinds)[number]

export type ShellDeclarativeIntent =
  | { kind: 'send-prompt'; prompt: string }
  | {
      kind: 'invoke-capability'
      capabilityId: string
      /** callable capability 的操作名（能力是一张操作表，没有「默认操作」）。 */
      operation: string
      input: Nullable<Record<string, unknown>>
    }
  | { kind: 'open-panel'; panelId: string }
  | { kind: 'open-url'; url: string }

/**
 * T3 档的代码 handler 位 —— 一个原生模块导出的函数。
 *
 * 只挂在**轴项**上（dock / actions），不进 T1 词表：一张能跑原生代码的声明式卡就不是 T1 了。
 * 信任级门与 T3 渲染档是同一道（解析期判完，未放行的 mod 物理拿不到这条命令）。
 */
export interface ShellCodeHandlerCommand {
  kind: 'code-handler'
  module: ModShellNativeModule
}

/** 壳自身注册项的回调位（仅 builtin）。 */
export interface ShellBuiltinCallbackCommand {
  kind: 'builtin-callback'
  run: () => void
}

export type ShellCommand =
  | ShellDeclarativeIntent
  | ShellCodeHandlerCommand
  | ShellBuiltinCallbackCommand

export interface ShellCapabilityInvocationRequest {
  capabilityId: string
  operation: string
  input: Nullable<Record<string, unknown>>
  /** 谁发起的（贡献 id + 来源 mod），供 broker 审计。 */
  origin: { contributionId: string; modId: Nullable<string> }
}

export interface ShellCodeHandlerInvocation {
  module: ModShellNativeModule
  origin: { contributionId: string; modId: Nullable<string> }
}

/**
 * 执行端口 —— 由壳在渲染点注入的真实副作用出口。
 *
 * 全部可选：某个表面提供不了某条意图（例如应用头部 Dock 没有会话上下文）时端口缺席，
 * 执行器回 `unavailable`，**不静默吞、也不找替代路径**。
 */
export interface ShellIntentPorts {
  /** 往当前会话投提示词（壳惯例：与 T2 沙箱 widget 同一条投递通道）。 */
  sendPrompt?: (prompt: string) => void
  /** 打开一个已注册面板。 */
  openPanel?: (panelId: string) => void
  /** 能力调用 —— 实现**必须**是 Ring 0 permission broker 的那条出口，不许旁路。 */
  invokeCapability?: (request: ShellCapabilityInvocationRequest) => void | Promise<void>
  /** 外链（交宿主 URL 策略，系统浏览器打开）。 */
  openUrl?: (url: string) => void
  /** T3 代码 handler 的执行出口（装载 + 调用；缺席即该表面不装载原生模块）。 */
  runCodeHandler?: (invocation: ShellCodeHandlerInvocation) => void | Promise<void>
}

export type ShellIntentOutcome =
  | { status: 'executed' }
  /** 端口缺席 / 该档未实装：能力上做不到。 */
  | { status: 'unavailable'; reason: string }
  /** 权限门拒绝（含 broker 未接线时的默认 deny）。 */
  | { status: 'denied'; reason: string }
  /** 载荷不合法（如非 http(s) 外链）。 */
  | { status: 'rejected'; reason: string }

/** 外链协议白名单：其余协议（file: / velaros-grammar: / javascript: …）一律拒绝。 */
const AllowedExternalUrlProtocols: ReadonlySet<string> = new Set(['http:', 'https:'])

function parseExternalUrl(rawUrl: string): Nullable<URL> {
  try {
    return new URL(rawUrl)
  } catch {
    return null
  }
}

export interface ShellCommandExecutionOrigin {
  contributionId: string
  modId: Nullable<string>
}

/**
 * 意图执行器 —— 三轴共用的**唯一**命令出口。
 *
 * 纯函数式：副作用全在注入的端口里，因此可以被构造级探针直驱（假端口 + 断言路由表）。
 */
export function executeShellCommand(
  command: ShellCommand,
  ports: ShellIntentPorts,
  origin: ShellCommandExecutionOrigin
): ShellIntentOutcome {
  switch (command.kind) {
    case 'builtin-callback':
      command.run()
      return { status: 'executed' }
    case 'send-prompt': {
      const prompt = command.prompt.trim()
      if (prompt.length === 0) return { status: 'rejected', reason: 'send-prompt 的 prompt 为空' }
      if (!ports.sendPrompt) return { status: 'unavailable', reason: '当前表面没有会话可投递提示词' }
      ports.sendPrompt(prompt)
      return { status: 'executed' }
    }
    case 'open-panel': {
      const panelId = command.panelId.trim()
      if (panelId.length === 0) return { status: 'rejected', reason: 'open-panel 的 panelId 为空' }
      if (!ports.openPanel) return { status: 'unavailable', reason: '当前表面没有右侧栏' }
      ports.openPanel(panelId)
      return { status: 'executed' }
    }
    case 'invoke-capability': {
      const capabilityId = command.capabilityId.trim()
      const operation = command.operation.trim()
      if (capabilityId.length === 0) return { status: 'rejected', reason: 'invoke-capability 的 capabilityId 为空' }
      if (operation.length === 0) return { status: 'rejected', reason: 'invoke-capability 的 operation 为空' }
      // 端口缺席 = 默认 deny。能力调用**只有** broker 这一条出口，没有「先跑起来再说」的降级。
      if (!ports.invokeCapability) return { status: 'denied', reason: '能力调用必须经 permission broker，当前宿主未接线' }
      void ports.invokeCapability({
        capabilityId,
        operation,
        input: command.input,
        origin,
      })
      return { status: 'executed' }
    }
    case 'open-url': {
      const url = parseExternalUrl(command.url.trim())
      if (!url) return { status: 'rejected', reason: `open-url 的 url 不可解析：${command.url}` }
      if (!AllowedExternalUrlProtocols.has(url.protocol)) return { status: 'rejected', reason: `外链协议不在白名单内：${url.protocol}` }
      if (!ports.openUrl) return { status: 'unavailable', reason: '宿主未提供外链出口' }
      ports.openUrl(url.toString())
      return { status: 'executed' }
    }
    case 'code-handler': {
      // 端口缺席不是「默认 deny」而是「这个表面不装载原生模块」：信任级门在解析期已经判过，
      // 到这里只剩宿主有没有这条出口。
      if (!ports.runCodeHandler) return {
          status: 'unavailable',
          reason: `当前表面不装载 T3 原生模块（${command.module.moduleId}）`,
        }
      void ports.runCodeHandler({ module: command.module, origin })
      return { status: 'executed' }
    }
  }
}
