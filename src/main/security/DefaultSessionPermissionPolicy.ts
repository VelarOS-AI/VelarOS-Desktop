const TrustedRendererProtocols = new Set(['file:', 'app:'])

const AppRendererPermissionAllowList = new Set([
  'media',
  'clipboard-read',
  'clipboard-write',
  'clipboard-sanitized-write',
])

export interface DefaultSessionPermissionPolicyInput {
  permission: string
  url?: Nullable<string>
  requestingUrl?: Nullable<string>
  embeddingOrigin?: Nullable<string>
}

export interface DefaultSessionPermissionPolicyOptions {
  trustedOrigins?: readonly string[]
}

export function resolveDefaultSessionTrustedOrigins(
  env: Record<string, string | undefined> = process.env
): string[] {
  const origin = toOrigin(env['ELECTRON_RENDERER_URL'])
  return origin ? [origin] : []
}

export function shouldAllowDefaultSessionPermission(
  input: DefaultSessionPermissionPolicyInput,
  options: DefaultSessionPermissionPolicyOptions = {}
): boolean {
  const permission = input.permission.trim().toLowerCase()
  if (!AppRendererPermissionAllowList.has(permission)) return false

  const trustedOrigins = new Set(options.trustedOrigins ?? resolveDefaultSessionTrustedOrigins())
  return [input.requestingUrl, input.embeddingOrigin, input.url].some((candidate) =>
    isTrustedRendererSource(candidate, trustedOrigins)
  )
}

function isTrustedRendererSource(
  rawUrl: LooseOptional<string>,
  trustedOrigins: ReadonlySet<string>
): boolean {
  if (!rawUrl) return false

  try {
    const parsed = new URL(rawUrl)
    if (TrustedRendererProtocols.has(parsed.protocol)) return true
    return parsed.origin !== 'null' && trustedOrigins.has(parsed.origin)
  } catch {
    return false
  }
}

function toOrigin(rawUrl: LooseOptional<string>): Nullable<string> {
  if (!rawUrl) return null

  try {
    const parsed = new URL(rawUrl)
    return parsed.origin === 'null' ? null : parsed.origin
  } catch {
    return null
  }
}
