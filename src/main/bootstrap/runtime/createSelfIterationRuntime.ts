import { SelfIterationDomainService } from '../../domain/selfIteration'
import { SelfIterationRunStore } from '../../storage/selfIteration/SelfIterationRunStore'
import { SelfIterationTargetInspector } from '../../storage/selfIteration/SelfIterationTargetInspector'
import { SelfIterationTargetProcessStore } from '../../storage/selfIteration/SelfIterationTargetProcessStore'
import { SelfIterationTargetWorkspaceStore } from '../../storage/selfIteration/SelfIterationTargetWorkspaceStore'
import type { SelfIterationRuntime } from './MainProcessRuntimeTypes'

/**
 * 创建自迭代 runtime。
 *
 * 自迭代会拉起一个受控的 runtime target 进程，并维护它的运行记录、
 * 进程状态、目标工作区和健康检查信息。
 */
function createSelfIterationRuntime(): SelfIterationRuntime {
  // 自迭代领域服务直接组合四个 Store；当前没有额外 Helper 层。
  return {
    selfIterationDomainService: new SelfIterationDomainService(
      new SelfIterationRunStore(),
      new SelfIterationTargetProcessStore(),
      new SelfIterationTargetInspector(),
      new SelfIterationTargetWorkspaceStore()
    ),
  }
}

export { createSelfIterationRuntime }
