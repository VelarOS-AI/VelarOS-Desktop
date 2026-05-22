import type { SelfIterationRuntime } from '../bootstrap/RuntimeTypes'

import { SelfIterationDomainService } from './Domain'
import { SelfIterationRunStore } from './RunStore'
import { TargetWorkspaceStore } from './TargetWorkspace'

/** 创建自迭代 runtime。 */
function createSelfIterationRuntime(): SelfIterationRuntime {
  // 自迭代领域服务直接组合 Store；当前没有额外 Helper 层。
  return {
    selfIterationDomainService: new SelfIterationDomainService(
      new SelfIterationRunStore(),
      new TargetWorkspaceStore()
    ),
  }
}

export { createSelfIterationRuntime }
