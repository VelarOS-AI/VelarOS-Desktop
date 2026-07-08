const TrustedRendererProtocols = new Set(['file:', 'app:'])

const RendererIpcPermissionAllowList = new Set([
  'media',
  'clipboard-read',
  'clipboard-write',
  'clipboard-sanitized-write',
  'notifications',
])

export interface RendererIpcAdmissionInput {
  permission: string
  url?: LooseOptional<string>
  requestingUrl?: LooseOptional<string>
  embeddingOrigin?: LooseOptional<string>
}

export interface RendererIpcAdmissionOptions {
  trustedOrigins?: readonly string[]
}

export function resolveTrustedRendererIpcOrigins(
  env: Record<string, string | undefined> = process.env
): string[] {
  const origin = toOrigin(env['ELECTRON_RENDERER_URL'])
  return origin ? [origin] : []
}

export function shouldAdmitRendererIpcPermission(
  input: RendererIpcAdmissionInput,
  options: RendererIpcAdmissionOptions = {}
): boolean {
  const permission = input.permission.trim().toLowerCase()
  if (!RendererIpcPermissionAllowList.has(permission)) return false

  const trustedOrigins = new Set(options.trustedOrigins ?? resolveTrustedRendererIpcOrigins())
  return [input.requestingUrl, input.embeddingOrigin, input.url].some((candidate) =>
    isTrustedRendererIpcSource(candidate, trustedOrigins)
  )
}

export function isTrustedRendererIpcSource(
  rawUrl: LooseOptional<string>,
  trustedOrigins: ReadonlySet<string>
): boolean {
  if (!rawUrl) return false
  if (!URL.canParse(rawUrl)) return false

  const parsed = new URL(rawUrl)
  if (TrustedRendererProtocols.has(parsed.protocol)) return true
  return parsed.origin !== 'null' && trustedOrigins.has(parsed.origin)
}

function toOrigin(rawUrl: LooseOptional<string>): Nullable<string> {
  if (!rawUrl) return null
  if (!URL.canParse(rawUrl)) return null

  const parsed = new URL(rawUrl)
  return parsed.origin === 'null' ? null : parsed.origin
}
