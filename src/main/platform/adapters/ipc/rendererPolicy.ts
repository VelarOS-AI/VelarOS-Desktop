import type { RendererIpcAdmissionInput, RendererIpcAdmissionOptions } from './types'

export const TrustedRendererProtocols = new Set(['file:', 'app:'])

export const RendererIpcPermissionAllowList = new Set([
  'media',
  'clipboard-read',
  'clipboard-write',
  'clipboard-sanitized-write',
  'notifications',
])

/** 从宿主给出的开发环境配置提取可信来源。 */
export function resolveTrustedRendererIpcOrigins(
  env: Record<string, string | undefined>
): string[] {
  const rawUrl = env['ELECTRON_RENDERER_URL']
  if (!rawUrl || !URL.canParse(rawUrl)) return []
  const origin = new URL(rawUrl).origin
  return origin === 'null' ? [] : [origin]
}

/** 按权限名与显式可信来源判定默认会话权限。 */
export function shouldAdmitRendererIpcPermission(
  input: RendererIpcAdmissionInput,
  options: RendererIpcAdmissionOptions = {}
): boolean {
  if (!RendererIpcPermissionAllowList.has(input.permission.trim().toLowerCase())) return false
  const origins = new Set(options.trustedOrigins ?? [])
  return [input.requestingUrl, input.embeddingOrigin, input.url].some((url) =>
    isTrustedRendererIpcSource(url, origins)
  )
}

/** 应用协议和登记的开发来源可以调用 renderer IPC。 */
export function isTrustedRendererIpcSource(
  rawUrl: LooseOptional<string>,
  trustedOrigins: ReadonlySet<string>
): boolean {
  if (!rawUrl || !URL.canParse(rawUrl)) return false
  const parsed = new URL(rawUrl)
  return (
    TrustedRendererProtocols.has(parsed.protocol) ||
    (parsed.origin !== 'null' && trustedOrigins.has(parsed.origin))
  )
}
