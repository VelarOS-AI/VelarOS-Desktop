import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { Log, toOptional } from '@velaros-ai/core'
import { HTML_PREVIEW_PROMPT_EVENT } from '@velaros-ai/ui/conversation/html-preview/htmlPreviewConstants'

import type { SystemModOverview } from '@velaros/ipc'

import { useEventListener } from '@hooks/generic'
import {
  requestShellPanelOpen,
  ShellModContributionsChangedEventName,
} from '@utils/shell/shellContributionEvents'
import { rendererIpc } from '@/ipc'

import { loadShellNativeModule } from './modNativeModuleLoader'
import type {
  ShellCapabilityInvocationRequest,
  ShellCodeHandlerInvocation,
  ShellIntentPorts,
} from './shellContributionIntents'
import { syncShellSlotRegistrations } from './shellSlotRegistry'

const log = Log.tag('shell-contributions')

/**
 * T3 代码 handler 的签名：入参是**审计身份**，不是壳内部对象。
 *
 * 为什么不把端口 / store 递进去：handler 已经在渲染树里跑，想要什么自己拿得到；把壳内部对象
 * 作为参数递出去等于把它冻结成生态契约，而这正是 10.5 要消灭的东西。
 */
type ShellCodeHandlerExport = (context: {
  contributionId: string
  modId: string
}) => void | Promise<void>

/**
 * 壳三轴的运行态接线：mod 快照 + 意图端口。
 *
 * **免重启**：快照来自 `listMods()`，mod 启停 / 安装后由设置页广播
 * `ShellModContributionsChangedEventName` 触发重取——ModService 的 activatePack / deactivate
 * 已是进程内即时生效，界面上的注册项因此随激活态增删（「装了才出现」）。
 */
/**
 * 快照是**进程内共享的**：三根轴分散在不同组件子树（头部 Dock / 舞台按钮区 / 右侧栏），
 * 每处各自拉一次 `listMods()` 会在每次会话切换时重复读 pack 注册表。共享一份 + 订阅广播，
 * 消费者数量因此不影响 IPC 次数。
 */
let sharedModOverview: Nullable<SystemModOverview> = null
let inFlightModOverviewLoad: Nullable<Promise<void>> = null
const modOverviewSubscribers = new Set<() => void>()

async function loadSharedModOverview(): Promise<void> {
  const result = await rendererIpc.settings.listMods()
  // 读不到就保持上一份快照：壳 UI 不因为一次 IPC 失败而抖掉已经显示的贡献。
  if (!result.ok) return

  sharedModOverview = result.data
  // 槽位表跟着**快照**走，不跟着组件走：它是进程内单表，同步点只能有一个，否则某个宿主表面
  // 没挂载时槽位就会停在上一份声明上（mod 停用了、替换件还在）。
  syncShellSlotRegistrations(result.data)
  for (const notify of modOverviewSubscribers) notify()
}

function refreshSharedModOverview(force: boolean): void {
  if (inFlightModOverviewLoad) return
  if (!force && sharedModOverview) return

  inFlightModOverviewLoad = loadSharedModOverview().finally(() => {
    inFlightModOverviewLoad = null
  })
}

/**
 * main 侧 mod 激活真值在 renderer 的**唯一投影**（按 mod id 问，不认识任何具体 mod）。
 *
 * `partial` 与 `active` 同判开：部分激活的包该出的贡献已经出了，按「没激活」处理会让界面与
 * main 侧的工具档给出相反结论。快照未到达（`null`）时判关：门开着才放行，不确定当关着。
 */
export function isAgentModActiveInOverview(
  overview: LooseOptional<SystemModOverview>,
  modId: string
): boolean {
  return (
    overview?.packs.some(
      (pack) =>
        pack.id === modId && pack.enabled && (pack.status === 'active' || pack.status === 'partial')
    ) ?? false
  )
}

/**
 * 页面/导航等壳注册点共享的激活集合。
 *
 * 可启停 pack 与恒加载 bundled 都纳入同一份集合；快照未到达时返回空集，让所有 Mod 页面
 * fail closed。调用方不需要知道 ModService 为什么把两类描述符分栏展示。
 */
export function getActiveAgentModIdsInOverview(
  overview: LooseOptional<SystemModOverview>
): ReadonlySet<string> {
  if (!overview) return new Set()

  return new Set(
    [...overview.packs, ...overview.bundled]
      .filter((pack) => pack.enabled && (pack.status === 'active' || pack.status === 'partial'))
      .map((pack) => pack.id)
  )
}

/**
 * 同步 renderer resolver 读取的只读快照。
 *
 * React 表面仍必须用 {@link useShellModOverview} 订阅变化；本函数只让 catalog
 * 中的同步 render/resolve 回调读到与页面门控同一份真值。
 */
export function readShellModOverviewSnapshot(): Nullable<SystemModOverview> {
  return sharedModOverview
}

export function useShellModOverview(): Nullable<SystemModOverview> {
  const overview = useSyncExternalStore(
    useCallback((onStoreChange: () => void) => {
      modOverviewSubscribers.add(onStoreChange)
      return () => modOverviewSubscribers.delete(onStoreChange)
    }, []),
    () => sharedModOverview
  )

  useEffect(() => {
    refreshSharedModOverview(false)
  }, [])

  useEventListener(ShellModContributionsChangedEventName, () => {
    refreshSharedModOverview(true)
  })
  // 本机 Hook 控制面可能在设置页未挂载时经同一个主进程 ModService 切换 Mod。
  // 窗口重新获得焦点就是外部控制的汇合点：刷新一次，让空间、舞台和卡片门控
  // 观察同一份官方激活态，不另造第二个 Loader。
  useEventListener('focus', () => {
    refreshSharedModOverview(true)
  })

  return overview
}

/**
 * 意图端口的宿主绑定（蓝图 §10.4 的四条落点）。
 *
 * - `send-prompt`：走**壳既有的**提示词投递通道（T2 沙箱 widget 用的同一个事件），
 *   由聊天页的 composer 桥接收——它已经处理了「正在等待交互时回落成草稿」等边界。
 *   **不新开第二条投递路**：两条路意味着两套发送前校验，最弱的那条决定实际水位。
 * - `open-panel`：广播开面板请求，由拥有右侧栏的舞台接住（跨子树，见 shellContributionEvents）。
 * - `open-url`：`window.open` + noopener/noreferrer —— 主进程的窗口策略会把它交给系统浏览器
 *   （壳惯例，与浏览器地址栏的「在外部浏览器打开」同一条路）。
 * - `invoke-capability`：**唯一出口 = 主进程 broker 通道**（`rendererIpc.settings.invokeModCapability`）。
 *   渲染层不解释权限、不缓存判定、不做「先跑起来」的降级：整条判定链（激活态回查 → 能力解析 →
 *   操作元数据 → Ring 0 permission broker → invoke → 审计）都在主进程，本端口只是它的把手。
 * - `code-handler`：T3 原生模块的函数导出。装载走与渲染档同一个模块装载器（同一份缓存、
 *   同一条 Blob import 路），不为命令位另起一套装载。
 */
export function useShellIntentPorts(overrides: ShellIntentPorts = {}): ShellIntentPorts {
  const { sendPrompt, openPanel, invokeCapability, openUrl, runCodeHandler } = overrides

  // 引用稳定：端口对象会进 `useMemo` 依赖（面板投影），每次渲染换新对象会让下游 memo 全失效。
  return useMemo(
    () => ({
      sendPrompt: sendPrompt ?? dispatchShellPromptSubmission,
      openPanel: openPanel ?? requestShellPanelOpen,
      openUrl: openUrl ?? openShellExternalUrl,
      invokeCapability: invokeCapability ?? invokeShellModCapability,
      runCodeHandler: runCodeHandler ?? runShellNativeCodeHandler,
    }),
    [invokeCapability, openPanel, openUrl, runCodeHandler, sendPrompt]
  )
}

function dispatchShellPromptSubmission(prompt: string): void {
  window.dispatchEvent(new CustomEvent(HTML_PREVIEW_PROMPT_EVENT, { detail: { prompt } }))
}

function openShellExternalUrl(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer')
}

/**
 * 能力调用的渲染侧把手。
 *
 * 只做三件事：把 origin 折成主进程要的形状、发一次 IPC、把非 ok 的判定写进日志。
 * **不重试、不降级、不改判**——判定是主进程的，渲染层复述一遍就会出现第二套权限语义。
 */
async function invokeShellModCapability(request: ShellCapabilityInvocationRequest): Promise<void> {
  const { capabilityId, operation, input, origin } = request
  if (origin.modId === null) {
    log.warn('shell_capability_missing_origin', { capabilityId, operation })
    return
  }

  const result = await rendererIpc.settings.invokeModCapability({
    capabilityId,
    operation,
    contributionId: origin.contributionId,
    modId: origin.modId,
    input: toOptional(input),
  })
  if (!result.ok) {
    log.warn('shell_capability_invocation_failed', {
      capabilityId,
      operation,
      modId: origin.modId,
      error: result.error.message,
    })
    return
  }
  if (result.data.status !== 'ok') {
    log.warn('shell_capability_invocation_rejected', {
      capabilityId,
      operation,
      modId: origin.modId,
      status: result.data.status,
      reason: result.data.reason,
    })
  }
}

/** T3 代码 handler：装载模块 → 调用导出函数（入参是审计身份，不是壳内部对象）。 */
async function runShellNativeCodeHandler(invocation: ShellCodeHandlerInvocation): Promise<void> {
  const { module, origin } = invocation
  if (origin.modId === null) {
    log.warn('shell_code_handler_missing_origin', { moduleId: module.moduleId })
    return
  }
  try {
    const handler = await loadShellNativeModule<ShellCodeHandlerExport>(origin.modId, module)
    await handler({ contributionId: origin.contributionId, modId: origin.modId })
  } catch (error) {
    // handler 崩溃是常态事件：留可读日志，界面照常——一个坏 handler 不许把壳带走。
    log.warn('shell_code_handler_failed', {
      moduleId: module.moduleId,
      modId: origin.modId,
      contributionId: origin.contributionId,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
