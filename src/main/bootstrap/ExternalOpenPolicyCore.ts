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
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return null
  }

  if (!AllowedExternalProtocols.has(parsed.protocol)) return null
  return parsed.toString()
}

export { resolveAllowedExternalUrl }
