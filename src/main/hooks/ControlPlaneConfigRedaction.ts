import { isPlainObject } from '@velaros-ai/core'

const ConfiguredSecretMarker = '[configured]'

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
    if (typeof value === 'string') return value.trim() ? ConfiguredSecretMarker : ''
    return value === null || value === undefined ? value : ConfiguredSecretMarker
  }
  if (Array.isArray(value)) return value.map((entry) => redactControlPlaneConfig(entry))
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([childKey, childValue]) => [
        childKey,
        redactControlPlaneConfig(childValue, childKey),
      ])
    )
  }
  return typeof value === 'string' ? redactInlineConfigSecrets(value) : value
}

export { redactControlPlaneConfig }
