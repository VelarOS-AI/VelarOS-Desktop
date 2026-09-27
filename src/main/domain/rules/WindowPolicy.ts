import { toNullable } from '@velaros-ai/core'
import type { RuntimePlatform } from '@velaros-ai/core/platform/contracts'

import {
  BrowserArtifactsWindowFrameName,
  BrowserChatPopoutWindowFrameName,
  BrowserUserScriptsWindowFrameName,
  ChatCommandConsoleWindowFrameName,
  isLinkedChatPopoutWindowFrameName,
} from '@shared/constants/windows'

/**
 * `shell.openExternal` 的协议白名单。
 *
 * openExternal 是把 URL 原样交给操作系统的默认处理器：没有白名单意味着渲染进程触发的
 * `window.open` 能唤起任意已注册 scheme（Windows 的 `ms-msdt:` / `search-ms:` 一系、
 * macOS 上任何第三方 App 注册的自定义协议），或者用 `file:` 以默认程序打开本地文件。
 * 这里只放行真正需要交给浏览器 / 邮件客户端的那几种。
 */
const AllowedExternalProtocols = new Set(['http:', 'https:', 'mailto:'])

/**
 * 解析并校验准备交给系统打开的外部 URL。
 *
 * 返回归一化后的 URL 字符串；不可解析或协议不在白名单时返回 null——调用方必须据此拒绝打开，
 * 不允许回退到原始字符串。
 */
function resolveAllowedExternalUrl(rawUrl: string): Nullable<string> {
  if (!URL.canParse(rawUrl)) return null
  const parsed = new URL(rawUrl)

  if (!AllowedExternalProtocols.has(parsed.protocol)) return null
  return parsed.toString()
}

export { resolveAllowedExternalUrl }

type ManagedWindowFrameOptions = Pick<
  Electron.BrowserWindowConstructorOptions,
  'autoHideMenuBar' | 'titleBarStyle'
>

/**
 * macOS 的交通灯需要 hiddenInset；Windows/Linux 应保留各自的原生标题栏与
 * 最小化/最大化/关闭按钮，同时自动隐藏 Electron 默认菜单栏，避免顶部出现双层导航。
 * Alt 仍可临时唤出原生菜单。未识别的平台也走保守的原生边框策略。
 */
export function resolveManagedWindowFrameOptions(
  platform: RuntimePlatform
): ManagedWindowFrameOptions {
  return platform === 'darwin' ? { titleBarStyle: 'hiddenInset' } : { autoHideMenuBar: true }
}

/** `browser-background` 是浏览器会话的后台页面：装的是网页，不收应用消息，也不算用户开着的窗口。 */
type VelarWindowKind = 'main' | 'browser-preview' | 'browser-background'

interface VelarWindowIdentity {
  kind: VelarWindowKind
}

/** Hook 命令只发送到登记为主窗口的宿主。 */
function selectHookTargetWindow<W>(input: {
  windows: readonly W[]
  identityOf: (window: W) => Nullable<VelarWindowIdentity>
}): Nullable<W> {
  const { windows, identityOf } = input
  return toNullable(windows.find((window) => identityOf(window)?.kind === 'main'))
}

export { selectHookTargetWindow }
export type { VelarWindowIdentity, VelarWindowKind }

type InternalPopoutWindowKind = 'linked-chat' | 'command-console' | 'browser-panel'

/**
 * `window.open` 的内部放行名单。
 *
 * 这里只认受限的 linked-chat 命名空间、固定命令台与浏览器面板 frameName，并且初始地址必须是
 * about:blank；业务内容由现有 renderer 通过 portal 写入，任意 URL 即使冒用 frameName
 * 也必须继续交给外部导航策略。
 */
function resolveInternalPopoutWindowKind(input: {
  frameName: string
  url: string
}): Nullable<InternalPopoutWindowKind> {
  if (input.url !== 'about:blank') return null
  if (input.frameName === BrowserChatPopoutWindowFrameName) return 'linked-chat'
  if (isLinkedChatPopoutWindowFrameName(input.frameName)) return 'linked-chat'
  if (input.frameName === ChatCommandConsoleWindowFrameName) return 'command-console'
  if (
    input.frameName === BrowserArtifactsWindowFrameName ||
    input.frameName === BrowserUserScriptsWindowFrameName
  )
    return 'browser-panel'
  return null
}

export { resolveInternalPopoutWindowKind }
export type { InternalPopoutWindowKind }

interface BrowserPreviewWorkArea {
  x: number
  y: number
  width: number
  height: number
}

interface BrowserPreviewWindowBounds extends BrowserPreviewWorkArea {}

const BrowserPreviewWindowDefaultSize = { width: 320, height: 180 } as const
export const BrowserPreviewWindowMinimumSize = { width: 240, height: 135 } as const
export const BrowserPreviewWindowChromeHeight = 0

/** 与浏览器 viewport 工具当前允许的 320×2160 到 3840×240 范围保持一致。 */
const BrowserPreviewViewportAspectRatioRange = {
  minimum: 320 / 2160,
  maximum: 3840 / 240,
} as const

const BrowserPreviewWindowMargin = 24
const BrowserPreviewWindowCascadeStep = 24
/** 并排的画中画之间留的缝：窗口按网页比例微调高度时不碰到邻居。 */
const BrowserPreviewWindowGap = 20
const BrowserPreviewWindowMaxCascadeIndex = 5
const BrowserPreviewWindowMinimumPageShortEdge = 135

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum)
}

export function normalizeBrowserPreviewAspectRatio(aspectRatio: number): number {
  if (!Number.isFinite(aspectRatio) || aspectRatio <= 0) return 16 / 9
  return clamp(
    aspectRatio,
    BrowserPreviewViewportAspectRatioRange.minimum,
    BrowserPreviewViewportAspectRatioRange.maximum
  )
}

/**
 * 最小尺寸跟随页面比例变化。普通比例保留可读的短边；极端比例则优先保证窗口能完整落在屏幕内，
 * 而不是再次篡改页面比例。
 */
export function computeBrowserPreviewWindowMinimumSize({
  workArea,
  aspectRatio,
}: {
  workArea: BrowserPreviewWorkArea
  aspectRatio: number
}): Pick<BrowserPreviewWindowBounds, 'width' | 'height'> {
  const safeRatio = normalizeBrowserPreviewAspectRatio(aspectRatio)
  const maximumWidth = Math.max(1, workArea.width - BrowserPreviewWindowMargin * 2)
  const maximumHeight = Math.max(1, workArea.height - BrowserPreviewWindowMargin * 2)
  const maximumPageHeight = Math.max(1, maximumHeight - BrowserPreviewWindowChromeHeight)

  if (safeRatio >= 1) {
    const pageHeight = Math.min(
      BrowserPreviewWindowMinimumPageShortEdge,
      maximumPageHeight,
      maximumWidth / safeRatio
    )
    return {
      width: clamp(Math.round(pageHeight * safeRatio), 1, maximumWidth),
      height: clamp(Math.round(pageHeight + BrowserPreviewWindowChromeHeight), 1, maximumHeight),
    }
  }

  const pageWidth = Math.min(
    BrowserPreviewWindowMinimumPageShortEdge,
    maximumWidth,
    maximumPageHeight * safeRatio
  )
  return {
    width: clamp(Math.round(pageWidth), 1, maximumWidth),
    height: clamp(
      Math.round(pageWidth / safeRatio + BrowserPreviewWindowChromeHeight),
      1,
      maximumHeight
    ),
  }
}

/**
 * 新画中画窗口的位置：从屏幕右下角起往上排，一列排满再往左开一列，挨个避开已经开着的画中画（用户拖过的按它现在的位置算）。
 * 窗口拿到首帧后会按网页比例微调高度（以中心为准），所以相邻窗口之间留一道缝；整块屏幕都排满了，才退回在右下角按个数错开叠放。
 */
export function computeBrowserPreviewWindowBounds(
  workArea: BrowserPreviewWorkArea,
  occupied: readonly BrowserPreviewWindowBounds[]
): BrowserPreviewWindowBounds {
  const availableWidth = Math.max(1, workArea.width - BrowserPreviewWindowMargin * 2)
  const availableHeight = Math.max(1, workArea.height - BrowserPreviewWindowMargin * 2)
  const width = Math.min(BrowserPreviewWindowDefaultSize.width, availableWidth)
  const height = Math.min(BrowserPreviewWindowDefaultSize.height, availableHeight)
  const right = workArea.x + workArea.width - BrowserPreviewWindowMargin
  const bottom = workArea.y + workArea.height - BrowserPreviewWindowMargin
  const columns = Math.max(
    1,
    Math.floor((availableWidth + BrowserPreviewWindowGap) / (width + BrowserPreviewWindowGap))
  )
  const rows = Math.max(
    1,
    Math.floor((availableHeight + BrowserPreviewWindowGap) / (height + BrowserPreviewWindowGap))
  )
  for (let column = 0; column < columns; column += 1) {
    for (let row = 0; row < rows; row += 1) {
      const slot = {
        x: right - width - column * (width + BrowserPreviewWindowGap),
        y: bottom - height - row * (height + BrowserPreviewWindowGap),
        width,
        height,
      }
      if (!occupied.some((bounds) => overlaps(bounds, slot))) return slot
    }
  }
  const cascadeIndex = occupied.length % (BrowserPreviewWindowMaxCascadeIndex + 1)
  const offset = Math.min(
    cascadeIndex * BrowserPreviewWindowCascadeStep,
    Math.max(0, Math.min(availableWidth - width, availableHeight - height))
  )
  return { x: right - width - offset, y: bottom - height - offset, width, height }
}

/** 两个窗口有没有重叠（贴边不算）。 */
function overlaps(a: BrowserPreviewWindowBounds, b: BrowserPreviewWindowBounds): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

/** 保持窗口中心点附近不跳屏，并把自动比例变化后的窗口完整约束在当前屏幕内。 */
export function fitBrowserPreviewWindowToAspectRatio({
  bounds,
  workArea,
  aspectRatio,
}: {
  bounds: BrowserPreviewWindowBounds
  workArea: BrowserPreviewWorkArea
  aspectRatio: number
}): BrowserPreviewWindowBounds {
  const safeRatio = normalizeBrowserPreviewAspectRatio(aspectRatio)
  const maximumWidth = Math.max(1, workArea.width - BrowserPreviewWindowMargin * 2)
  const maximumHeight = Math.max(1, workArea.height - BrowserPreviewWindowMargin * 2)
  const minimumSize = computeBrowserPreviewWindowMinimumSize({ workArea, aspectRatio: safeRatio })
  let width = clamp(bounds.width, minimumSize.width, maximumWidth)
  let height = Math.round(width / safeRatio + BrowserPreviewWindowChromeHeight)

  if (height > maximumHeight) {
    height = maximumHeight
    width = Math.round((height - BrowserPreviewWindowChromeHeight) * safeRatio)
  }

  if (height < minimumSize.height) {
    height = minimumSize.height
    width = Math.round((height - BrowserPreviewWindowChromeHeight) * safeRatio)
  }

  width = clamp(width, 1, maximumWidth)
  height = clamp(height, 1, maximumHeight)

  const centerX = bounds.x + bounds.width / 2
  const centerY = bounds.y + bounds.height / 2
  const x = clamp(
    Math.round(centerX - width / 2),
    workArea.x + BrowserPreviewWindowMargin,
    workArea.x + workArea.width - BrowserPreviewWindowMargin - width
  )
  const y = clamp(
    Math.round(centerY - height / 2),
    workArea.y + BrowserPreviewWindowMargin,
    workArea.y + workArea.height - BrowserPreviewWindowMargin - height
  )

  return { x, y, width, height }
}
