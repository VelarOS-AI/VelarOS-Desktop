import { toNullable } from '@velaros/core'

/**
 * 桌面窗口身份（纯逻辑半边，不依赖 Electron）。
 *
 * 窗口类型的唯一真相 = 创建时打的标签（见 `WindowIdentity.ts` / `WindowManager`），
 * 取代旧的「解析 renderer URL hash 反推窗口类型」双份实现（windowTargeting + WindowManager
 * 各一份，曾产出宠物窗劫持坑）。选择逻辑抽成纯函数便于构造级探针验证。
 */
type VelarWindowKind = 'main' | 'workbench' | 'light' | 'pet' | 'browser-preview' | 'file-history'

interface VelarWindowIdentity {
  kind: VelarWindowKind
  /** 仅 standalone Workbench 窗口携带：创建请求里的项目根（projectId-only 窗口为 null）。 */
  projectRoot: Nullable<string>
}

/**
 * 会话 hook 桥宿主判定：主窗口（挂 MainApp，承载 chat + 全部 folder）可承载；
 * 未打标窗口（如 window.open 的聊天弹窗）沿用旧 URL 判定的宽容语义——只有明确已知
 * 不挂主聊天 hook 桥的窗口类型（工作台/画中画/宠物/轻窗/历史窗）被排除。
 */
function canHostSessionHookBridge(identity: Nullable<VelarWindowIdentity>): boolean {
  return !identity || identity.kind === 'main'
}

/**
 * hook 目标窗口选择（与旧 URL 反解版语义对齐）：
 * - 无 projectRoot（chat 会话）：优先第一个可承载主聊天 hook 桥的窗口，兜底第一个窗口；
 * - 有 projectRoot：精确匹配项目根的 standalone Workbench 窗口 → 任一 Workbench 窗口
 *   → 焦点窗口 → 第一个窗口。
 */
function selectHookTargetWindow<W>(input: {
  windows: readonly W[]
  identityOf: (window: W) => Nullable<VelarWindowIdentity>
  focusedWindow: Nullable<W>
  projectRoot?: string
}): Nullable<W> {
  const { windows, identityOf, focusedWindow } = input
  const normalizedProjectRoot = input.projectRoot?.trim()
  if (!normalizedProjectRoot)
    return toNullable(
      windows.find((window) => canHostSessionHookBridge(identityOf(window))) ?? windows[0]
    )

  const matchingWorkbenchWindow = windows.find((window) => {
    const identity = identityOf(window)
    return identity?.kind === 'workbench' && identity.projectRoot === normalizedProjectRoot
  })
  if (matchingWorkbenchWindow) return matchingWorkbenchWindow

  return toNullable(
    windows.find((window) => identityOf(window)?.kind === 'workbench') ??
      focusedWindow ??
      windows[0]
  )
}

export { canHostSessionHookBridge, selectHookTargetWindow }
export type { VelarWindowIdentity, VelarWindowKind }
