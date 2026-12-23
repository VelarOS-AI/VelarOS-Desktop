import {
  openApiPublicProvider,
  type ControlledAuthorApiSource,
} from '../../adapters/publicApi/ControlledAuthorApiProvider'
import { PublicApiProviderRegistry } from '../../adapters/publicApi/PublicApiCapabilities'
import { PublicApiServer } from '../../adapters/publicApi/PublicApiServer'
import { scheduledTasksPublicApiProvider } from '../../adapters/publicApi/ScheduledTasksPublicApiProvider'
import type { BuiltinFeatureAccess } from '../../application/runtime/BuiltinFeatureAccess'
import type { CloudAccountServiceApi } from '../../application/services/CloudAccountService'
import type { ScheduledTaskService } from '../../application/services/ScheduledTaskService'
import { PublicApiGrantStore } from '../../infrastructure/storage/PublicApiGrantStore'

export function assemblePublicApi(options: {
  grantsPath: string
  resourceRoot: string
  getAccountSession: CloudAccountServiceApi['getAccountSession']
  featureAccess: Pick<BuiltinFeatureAccess, 'isEnabled'>
  scheduledTasks: Pick<ScheduledTaskService, 'list' | 'command' | 'ownsTask'>
  authorOperations?: ControlledAuthorApiSource
  port?: number
}) {
  const registry = new PublicApiProviderRegistry([
    openApiPublicProvider(options.authorOperations),
    scheduledTasksPublicApiProvider(options.scheduledTasks),
  ])
  const publicApiGrants = new PublicApiGrantStore(
    options.grantsPath,
    options.getAccountSession,
    options.resourceRoot,
    (scopes, resources) => registry.validateGrant(scopes, resources)
  )
  const publicApi = new PublicApiServer({
    grants: publicApiGrants,
    registry,
    isApiEnabled: () => options.featureAccess.isEnabled('open-api'),
    isFeatureEnabled: (id) => options.featureAccess.isEnabled(id),
    port: options.port,
  })
  return { publicApi, publicApiGrants }
}
