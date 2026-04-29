import { SelfIterationDomainService } from '../../domain/selfIteration'
import { SelfIterationRunStore } from '../../storage/selfIteration/SelfIterationRunStore'
import { SelfIterationTargetInspector } from '../../storage/selfIteration/SelfIterationTargetInspector'
import { SelfIterationTargetProcessStore } from '../../storage/selfIteration/SelfIterationTargetProcessStore'
import { SelfIterationTargetWorkspaceStore } from '../../storage/selfIteration/SelfIterationTargetWorkspaceStore'
import type { SelfIterationRuntime } from './MainProcessRuntimeTypes'

function createSelfIterationRuntime(): SelfIterationRuntime {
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
