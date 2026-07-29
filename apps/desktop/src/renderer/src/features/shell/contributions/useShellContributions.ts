import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { HTML_PREVIEW_PROMPT_EVENT } from '@velaros-ai/ui/conversation/html-preview/htmlPreviewConstants'

import type { SystemModOverview } from '@velaros/ipc'

import { useEventListener } from '@hooks/generic'
import {
  requestShellPanelOpen,
  ShellModContributionsChangedEventName,
} from '@utils/shell/shellContributionEvents'
import { rendererIpc } from '@/ipc'

import type { ShellIntentPorts } from './shellContributionIntents'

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
  for (const notify of modOverviewSubscribers) notify()
}

function refreshSharedModOverview(force: boolean): void {
  if (inFlightModOverviewLoad) return
  if (!force && sharedModOverview) return

  inFlightModOverviewLoad = loadSharedModOverview().finally(() => {
    inFlightModOverviewLoad = null
  })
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
 * - `invoke-capability`：**刻意不提供端口**。能力调用必须经 Ring 0 permission broker，
 *   而 broker 的渲染进程出口随 W3（命令总线）落地；在那之前执行器一律 deny，
 *   **不给临时直连**——临时直连一旦存在，审计记录就永远缺一块。
 */
export function useShellIntentPorts(overrides: ShellIntentPorts = {}): ShellIntentPorts {
  const { sendPrompt, openPanel, invokeCapability, openUrl } = overrides

  // 引用稳定：端口对象会进 `useMemo` 依赖（面板投影），每次渲染换新对象会让下游 memo 全失效。
  return useMemo(
    () => ({
      sendPrompt: sendPrompt ?? dispatchShellPromptSubmission,
      openPanel: openPanel ?? requestShellPanelOpen,
      openUrl: openUrl ?? openShellExternalUrl,
      ...(invokeCapability ? { invokeCapability } : {}),
    }),
    [invokeCapability, openPanel, openUrl, sendPrompt]
  )
}

function dispatchShellPromptSubmission(prompt: string): void {
  window.dispatchEvent(new CustomEvent(HTML_PREVIEW_PROMPT_EVENT, { detail: { prompt } }))
}

function openShellExternalUrl(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer')
}
