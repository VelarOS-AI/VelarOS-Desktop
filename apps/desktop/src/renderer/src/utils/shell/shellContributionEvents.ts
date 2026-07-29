/**
 * 壳贡献的窗口事件名（跨表面的松耦合桥）。
 *
 * 为什么走 window 事件而不是新开 IPC 通道或全局 store：这两条桥的两端都在**同一个渲染进程**，
 * 且发送方与接收方分属不同的组件子树（设置页 ↔ 头部；任意贡献 ↔ 拥有右侧栏的舞台）。
 * 沿用仓内既有惯例（`OnboardingCloseWorkspaceDockMenusEventName`、
 * `HTML_PREVIEW_PROMPT_EVENT`）——多一条 IPC 通道就多一处需要被 headless 宿主实现的协议面。
 */

/** mod 启停 / 安装后，壳三轴注册表需要重取快照。 */
export const ShellModContributionsChangedEventName = 'velaros:shell-mod-contributions-changed'

/** `open-panel` 意图：请求打开某个已注册的 `ui.sidePanels` 项。 */
export const ShellOpenPanelEventName = 'velaros:shell-open-panel'

export function notifyShellModContributionsChanged(): void {
  window.dispatchEvent(new CustomEvent(ShellModContributionsChangedEventName))
}

export function requestShellPanelOpen(panelId: string): void {
  window.dispatchEvent(new CustomEvent(ShellOpenPanelEventName, { detail: { panelId } }))
}

/** 从事件里取面板 id；形状不对返回 null（事件是外部输入，永远不假设 detail 的形状）。 */
export function readShellOpenPanelRequest(event: Event): Nullable<string> {
  if (!(event instanceof CustomEvent)) return null
  const panelId = (event.detail as LooseOptional<{ panelId?: unknown }>)?.panelId
  return typeof panelId === 'string' && panelId.trim().length > 0 ? panelId.trim() : null
}
