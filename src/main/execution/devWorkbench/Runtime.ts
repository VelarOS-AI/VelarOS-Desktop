import type { DevWorkbenchRuntime } from '../../bootstrap/RuntimeTypes'

import { DevWorkbenchDomainService } from './Domain'
import { devWorkbenchRunStore } from './RunStore'
import { TargetWorkspaceStore } from './RuntimeWorkspace'

/** 创建开发工作台 runtime。 */
function createDevWorkbenchRuntime(): DevWorkbenchRuntime {
  return {
    devWorkbenchDomainService: new DevWorkbenchDomainService(
      devWorkbenchRunStore,
      new TargetWorkspaceStore()
    ),
  }
}

export { createDevWorkbenchRuntime }
