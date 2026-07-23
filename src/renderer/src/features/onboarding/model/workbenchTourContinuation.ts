import { isNumber,isString } from '@velaros/core'

import type { OnboardingProjectSource } from '@utils/onboarding/onboardingInteractionEvents'

const WorkbenchTourContinuationStorageKey = 'velaros.onboarding.workbench-continuation.v2'
const MainTourContinuationStorageKey = 'velaros.onboarding.main-continuation.v1'
const WorkbenchTourContinuationLifetimeMs = 5 * 60 * 1000
const MainTourContinuationLifetimeMs = 24 * 60 * 60 * 1000

export interface WorkbenchTourContinuationRequest {
  projectRoot: string
  projectSource: OnboardingProjectSource
  requestedAt: number
}

interface MainTourContinuationRequest {
  stepId: string
  requestedAt: number
}

function normalizeRootPath(path: string): string {
  return path.trim().replace(/[\\/]+$/u, '')
}

export function requestWorkbenchTourContinuation(
  input: Pick<WorkbenchTourContinuationRequest, 'projectRoot' | 'projectSource'>
): void {
  const normalizedRoot = normalizeRootPath(input.projectRoot)
  if (!normalizedRoot) return

  const request: WorkbenchTourContinuationRequest = {
    projectRoot: normalizedRoot,
    projectSource: input.projectSource,
    requestedAt: Date.now(),
  }
  localStorage.setItem(WorkbenchTourContinuationStorageKey, JSON.stringify(request))
}

export function clearWorkbenchTourContinuation(): void {
  localStorage.removeItem(WorkbenchTourContinuationStorageKey)
}

export function consumeWorkbenchTourContinuation(
  projectRoot: string
): Nullable<WorkbenchTourContinuationRequest> {
  const raw = localStorage.getItem(WorkbenchTourContinuationStorageKey)
  if (!raw) return null

  let request: Nullable<WorkbenchTourContinuationRequest> = null
  try {
    const candidate = JSON.parse(raw) as Partial<WorkbenchTourContinuationRequest>
    if (
      isString(candidate.projectRoot) &&
      (candidate.projectSource === 'existing' || candidate.projectSource === 'new') &&
      isNumber(candidate.requestedAt)
    ) {
      request = {
        projectRoot: normalizeRootPath(candidate.projectRoot),
        projectSource: candidate.projectSource,
        requestedAt: candidate.requestedAt,
      }
    }
  } catch {
    // 损坏的接力记录直接丢弃，不能影响 Workbench 正常启动。
  }

  if (!request || Date.now() - request.requestedAt > WorkbenchTourContinuationLifetimeMs) {
    clearWorkbenchTourContinuation()
    return null
  }
  if (request.projectRoot !== normalizeRootPath(projectRoot)) return null

  clearWorkbenchTourContinuation()
  return request
}

/** Workbench 演示完成后，让仍在主窗口的 TourHost 从公共尾段继续。 */
export function requestMainTourContinuation(stepId: string): void {
  const normalizedStepId = stepId.trim()
  if (!normalizedStepId) return
  const request: MainTourContinuationRequest = {
    stepId: normalizedStepId,
    requestedAt: Date.now(),
  }
  localStorage.setItem(MainTourContinuationStorageKey, JSON.stringify(request))
}

export function consumeMainTourContinuation(): Nullable<string> {
  const raw = localStorage.getItem(MainTourContinuationStorageKey)
  if (!raw) return null
  localStorage.removeItem(MainTourContinuationStorageKey)

  try {
    const candidate = JSON.parse(raw) as Partial<MainTourContinuationRequest>
    if (
      !isString(candidate.stepId) ||
      !candidate.stepId.trim() ||
      !isNumber(candidate.requestedAt) ||
      Date.now() - candidate.requestedAt > MainTourContinuationLifetimeMs
    )
      return null
    return candidate.stepId.trim()
  } catch {
    return null
  }
}
