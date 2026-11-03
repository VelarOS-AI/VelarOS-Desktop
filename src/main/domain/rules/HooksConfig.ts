import { isArray, isPlainObject, isPresent, isString } from '@velaros-ai/velaros/core'

const ConfiguredSecretMarker = '[configured]'

/** 按配置字段名识别凭据。 */
function isSensitiveConfigKey(key: string): boolean {
  const normalized = key.replace(/[^a-z0-9]/giu, '').toLowerCase()
  return (
    normalized === 'apikey' ||
    normalized.endsWith('apikey') ||
    normalized.endsWith('token') ||
    normalized.endsWith('secret') ||
    normalized.endsWith('password') ||
    normalized.endsWith('credential') ||
    normalized.endsWith('credentials') ||
    normalized === 'privatekey'
  )
}

/** 隐去字符串中的 bearer、参数和常见令牌值。 */
function redactInlineConfigSecrets(value: string): string {
  return value
    .replace(/\bBearer\s+[^\s,;]+/giu, `Bearer ${ConfiguredSecretMarker}`)
    .replace(
      /([?&](?:api[-_]?key|access[-_]?token|token|secret|password)=)[^&\s]+/giu,
      `$1${ConfiguredSecretMarker}`
    )
    .replace(
      /(--(?:api[-_]?key|access[-_]?token|token|secret|password)(?:=|\s+))[^\s]+/giu,
      `$1${ConfiguredSecretMarker}`
    )
    .replace(
      /\b(?:sk|pk|ghp|github_pat|xox[baprs]|ya29)[-_][A-Za-z0-9._-]{12,}\b/giu,
      ConfiguredSecretMarker
    )
}

/**
 * Hook 是应用控制面，不是凭据导出面。读取或写入后的回执保留配置形状和“是否已配置”信息，
 * 但不把 API key、token、MCP env 密钥或藏在参数字符串里的 bearer 凭据交给外部 Agent。
 */
function redactControlPlaneConfig(value: unknown, key = ''): unknown {
  if (isSensitiveConfigKey(key)) {
    if (isString(value)) return value.trim() ? ConfiguredSecretMarker : ''
    return isPresent(value) ? ConfiguredSecretMarker : value
  }
  if (isArray(value)) return value.map((entry) => redactControlPlaneConfig(entry))
  if (isPlainObject(value))
    return Object.fromEntries(
      Object.entries(value).map(([childKey, childValue]) => [
        childKey,
        redactControlPlaneConfig(childValue, childKey),
      ])
    )
  return isString(value) ? redactInlineConfigSecrets(value) : value
}

export { redactControlPlaneConfig }

/** 嵌套对象递归合并，数组和标量整体替换；键始终作为自有数据写入。 */
export function mergeHookConfigPatch<T extends object>(
  current: T,
  patch: Record<string, unknown>
): T {
  const entries = Object.entries(patch).map(([key, value]) => {
    const existing = Object.hasOwn(current, key)
      ? (current as Record<string, unknown>)[key]
      : undefined
    return [
      key,
      isPlainObject(existing) && isPlainObject(value)
        ? mergeHookConfigPatch(existing, value)
        : value,
    ]
  })
  return { ...current, ...Object.fromEntries(entries) }
}
