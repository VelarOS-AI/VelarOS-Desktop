import { AppError } from '@velaros-ai/core/error'
import type { DesktopUpdateChannel, ExternalAgentBridgeAppEdition } from '@velaros/ipc'

import { readCloudDeployment } from '../domain/rules/AccountRouting'
import type { CloudDeployment } from '../domain/types/AccountTypes'

const PackagedAppDisplayName = 'VelarOS Desktop'
const DevelopmentAppDisplayName = 'VelarOS Desktop Dev'

type ApplicationIconVariant = 'production' | 'development'

export interface ApplicationEnvironmentConfiguration {
  readonly development: boolean
  readonly deployment: CloudDeployment
}

/** 在业务装配前校验宿主配置。 */
export function readApplicationEnvironment(
  variables: Readonly<Record<string, string | undefined>>
): ApplicationEnvironmentConfiguration {
  const mode = variables.NODE_ENV ?? 'production'
  if (!['development', 'production', 'test'].includes(mode)) {
    throw new AppError('VALIDATION', 'NODE_ENV must be development, production or test.')
  }
  return { development: mode === 'development', deployment: readCloudDeployment(variables) }
}

/** 开发版使用独立显示名。 */
export function resolveAppDisplayName(isPackaged: boolean): string {
  return isPackaged ? PackagedAppDisplayName : DevelopmentAppDisplayName
}

/** 开发进程使用带 DEV 标记的图标。 */
export function resolveApplicationIconVariant(isPackaged: boolean): ApplicationIconVariant {
  return isPackaged ? 'production' : 'development'
}

/** 网页桥显示实际构建身份。 */
export function resolveApplicationEdition(
  isPackaged: boolean,
  updateChannel: DesktopUpdateChannel
): ExternalAgentBridgeAppEdition {
  if (!isPackaged) return 'development'
  return updateChannel === 'canary' ? 'preview' : 'stable'
}
