import { rendererIpc } from '@/ipc'

export function isSelfIterationTargetRuntime(): boolean {
  return !!rendererIpc.selfIteration.isSelfIterationTarget
}
