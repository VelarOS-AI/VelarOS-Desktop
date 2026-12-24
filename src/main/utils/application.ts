import { AppError } from '@velaros-ai/velaros/core/error'

import { readCloudDeployment } from '../domain/rules/AccountRouting'
import type { CloudDeployment } from '../domain/types/AccountTypes'

const InstalledDataName = 'VelarOS Desktop'
const PackagedAppDisplayName = 'VelarOS'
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

/** 用历史应用名向 Electron 查询一次，保留系统默认值以及 --user-data-dir。 */
export function installedElectronUserData(
  app: Pick<Electron.App, 'getName' | 'setName' | 'getPath'>
): () => string {
  let directory: Nullable<string> = null
  return () => {
    if (directory) return directory
    const visibleName = app.getName()
    try {
      app.setName(InstalledDataName)
      directory = app.getPath('userData')
      return directory
    } finally {
      app.setName(visibleName)
    }
  }
}
