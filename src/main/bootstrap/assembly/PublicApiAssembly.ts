import {
  mcpHostProvider,
  type ControlledAuthorApiSource,
} from '../../adapters/publicApi/ControlledAuthorApiProvider'
import { focusWindowOperation } from '../../adapters/publicApi/FocusWindowOperation'
import { PublicApiProviderRegistry } from '../../adapters/publicApi/PublicApiCapabilities'
import { PublicApiServer } from '../../adapters/publicApi/PublicApiServer'
import {
  scheduledTasksPublicApiProvider,
  type PublicTaskAccess,
} from '../../adapters/publicApi/ScheduledTasksPublicApiProvider'
import type { BuiltinFeatureAccess } from '../../application/runtime/BuiltinFeatureAccess'
import type { CloudAccountServiceApi } from '../../application/services/CloudAccountService'
import { PublicApiGrantStore } from '../../infrastructure/storage/PublicApiGrantStore'

export function assemblePublicApi(options: {
  grantsPath: string
  resourceRoot: string
  getAccountSession: CloudAccountServiceApi['getAccountSession']
  featureAccess: Pick<BuiltinFeatureAccess, 'isEnabled'>
  scheduledTasks: PublicTaskAccess
  focusPage?: (path: string, recheck: () => void) => Promise<void>
  authorOperations?: ControlledAuthorApiSource
  port?: number
}) {
  const host = mcpHostProvider(options.authorOperations)
  const registry = new PublicApiProviderRegistry([
    options.focusPage
      ? { ...host, operations: [...host.operations, focusWindowOperation(options.focusPage)] }
      : host,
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
    isFeatureEnabled: (id) => options.featureAccess.isEnabled(id),
    port: options.port,
  })
  return { publicApi, publicApiGrants }
}
