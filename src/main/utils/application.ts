import { AppError } from '@velaros-ai/velaros/core/error'

import { readCloudDeployment } from '../domain/rules/AccountRouting'
import type { CloudDeployment } from '../domain/types/AccountTypes'

const PackagedAppDisplayName = 'VelarOS Desktop'
const DevelopmentAppDisplayName = 'VelarOS Desktop Dev'

interface ApplicationEnvironmentConfiguration {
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
  return { deployment: readCloudDeployment(variables) }
}

/** 开发版使用独立显示名。 */
export function resolveAppDisplayName(isPackaged: boolean): string {
  return isPackaged ? PackagedAppDisplayName : DevelopmentAppDisplayName
}
