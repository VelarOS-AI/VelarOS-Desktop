import type { SystemConfig } from '@velaros/ipc'

/**
 * 工具权限迁移期间的保守权限单源：旧身份未经用户确认前，当前注册表里的工具全部禁用。
 */
export function resolveEffectiveDisabledToolNames(
  config: Pick<SystemConfig, 'disabledToolNames' | 'toolPermissionReviewRequired'>,
  knownToolNames: readonly string[]
): string[] {
  const disabled = new Set(config.disabledToolNames)
  if (config.toolPermissionReviewRequired) {
    knownToolNames.forEach((toolName) => disabled.add(toolName))
  }
  return [...disabled]
}
