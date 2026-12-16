import { toNullable } from '@velaros-ai/velaros/core'
import type { RuntimePlatform } from '@velaros-ai/velaros/core/platform/contracts'

import { ChatCommandConsoleWindowFrameName } from '@shared/constants/windows'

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

type VelarWindowKind = 'main' | 'browser' | 'web-search' | 'computer-overlay'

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

type InternalPopoutWindowKind = 'command-console'

/**
 * `window.open` 的内部放行名单。
 *
 * 只接受命令台的固定 frameName，初始地址必须是
 * about:blank；业务内容由现有 renderer 通过 portal 写入，任意 URL 即使冒用 frameName
 * 也必须继续交给外部导航策略。
 */
function resolveInternalPopoutWindowKind(input: {
  frameName: string
  url: string
}): Nullable<InternalPopoutWindowKind> {
  if (input.url !== 'about:blank') return null
  if (input.frameName === ChatCommandConsoleWindowFrameName) return 'command-console'
  return null
}

export { resolveInternalPopoutWindowKind }
export type { InternalPopoutWindowKind }
