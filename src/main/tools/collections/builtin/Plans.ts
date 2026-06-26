import { z } from 'zod'

import { AppError } from '@velaros/core/error'
import type { ExecutionTaskPlanStep, ToolExecutionPlanItemStatus } from '@velaros/core/types'

export type UserPlanStatus = Extract<
  ToolExecutionPlanItemStatus,
  'pending' | 'in_progress' | 'completed' | 'failed' | 'skipped'
>

export interface UserPlanStep {
  /** 稳定步骤 id；已有步骤可复用。 */
  id?: string
  /** 步骤标题。 */
  step: string
  /** 可选步骤目标。 */
  objective?: string
  /** 当前步骤状态。 */
  status: UserPlanStatus
}

export type PlanStepEvidenceKind = 'verification' | 'command' | 'diff' | 'files' | 'manual'

export interface PlanStepEvidenceClaim {
  kind: PlanStepEvidenceKind
  summary: string
  command?: string
  paths?: string[]
}

type PlanStepRef = string | number

/** 对模型开放的计划步骤状态，收窄为用户能理解的几种状态。 */
export const planStatusSchema = z.enum([
  'pending',
  'in_progress',
  'completed',
  'failed',
  'skipped',
] satisfies [UserPlanStatus, ...UserPlanStatus[]])

export const planLifecycleSchema = z.enum(['active', 'completed', 'archived'])

/** update_plan 工具入参。 */
export type UpdatePlanInput = {
  /** 本次计划变更的简短说明。 */
  explanation?: LooseOptional<string>
  /** 计划生命周期；完成或用户改变目标时应显式归档。 */
  lifecycle?: 'active' | 'completed' | 'archived'
  /** 当前完整计划列表，而不是增量 patch。 */
  plan?: UserPlanStep[]
  /** 标记当前计划中的一个或多个步骤已完成；传步骤 id、标题或 1-based 序号。 */
  complete_step?: PlanStepRef | PlanStepRef[]
  /** 完成步骤时声明的证据；verification/command/diff/files 会匹配 host evidence。 */
  evidence?: PlanStepEvidenceClaim[]
}

interface PlanStepCompletionResult {
  plan: UserPlanStep[]
  completedStep: UserPlanStep
  completedSteps: UserPlanStep[]
  promotedStep: Nullable<UserPlanStep>
  allStepsResolved: boolean
}

export function resolvePlanLifecycle(input: UpdatePlanInput): 'active' | 'completed' | 'archived' {
  if (input.lifecycle === 'completed' || input.lifecycle === 'archived') return input.lifecycle

  const hasSteps = !!input.plan && !input.plan.isEmpty
  const allTerminal = hasSteps && input.plan!.every(
    (step) =>
      step.status === 'completed' || step.status === 'skipped' || step.status === 'failed'
  )
  return allTerminal ? 'completed' : 'active'
}

export function toUserPlanSteps(plan: readonly ExecutionTaskPlanStep[]): UserPlanStep[] {
  return plan.map((step) => ({
    id: step.id,
    step: step.title,
    objective: step.objective,
    status: toUserPlanStatus(step.status),
  }))
}

export function completePlanStep(
  steps: readonly UserPlanStep[],
  stepRef: PlanStepRef
): PlanStepCompletionResult {
  return completePlanSteps(steps, [stepRef])
}

export function completePlanSteps(
  steps: readonly UserPlanStep[],
  stepRefs: PlanStepRef | readonly PlanStepRef[]
): PlanStepCompletionResult {
  const refs: readonly PlanStepRef[] = isArray(stepRefs)
    ? (stepRefs as readonly PlanStepRef[])
    : [stepRefs as PlanStepRef]
  if (refs.isEmpty) {
    throw new AppError('VALIDATION', 'complete_step requires at least one plan step reference.')
  }

  let nextPlan = steps.map((step) => ({ ...step }))
  const completedSteps: UserPlanStep[] = []
  let promotedStep: Nullable<UserPlanStep> = null

  for (const stepRef of refs) {
    const completion = completeSinglePlanStep(nextPlan, stepRef)
    nextPlan = completion.plan
    completedSteps.push(completion.completedStep)
    if (completion.promotedStep) promotedStep = completion.promotedStep
  }

  return {
    plan: nextPlan,
    completedStep: completedSteps[completedSteps.length - 1]!,
    completedSteps,
    promotedStep,
    allStepsResolved: nextPlan.every((step) =>
      step.status === 'completed' || step.status === 'skipped' || step.status === 'failed'
    ),
  }
}

function completeSinglePlanStep(
  steps: readonly UserPlanStep[],
  stepRef: PlanStepRef
): PlanStepCompletionResult {
  if (steps.isEmpty) {
    throw new AppError('VALIDATION', 'Active execution plan has no steps to complete.')
  }

  const index = findPlanStepIndex(steps, stepRef)
  if (index < 0) {
    throw new AppError('VALIDATION', `No plan step matches "${String(stepRef)}".`)
  }

  const currentStep = steps[index]!
  if (!isCompletablePlanStepStatus(currentStep.status)) {
    throw new AppError(
      'VALIDATION',
      `Step "${currentStep.step}" is ${currentStep.status}; complete_step requires pending, in_progress, or completed.`
    )
  }

  const nextPlan = steps.map((step) => ({ ...step }))
  const completedStep = {
    ...nextPlan[index]!,
    status: 'completed' as const,
  }
  nextPlan[index] = completedStep

  let promotedStep: Nullable<UserPlanStep> = null
  if (!nextPlan.some((step) => step.status === 'in_progress')) {
    const promotedIndex = findNextPendingPlanStepIndex(nextPlan, index)
    if (promotedIndex >= 0) {
      promotedStep = {
        ...nextPlan[promotedIndex]!,
        status: 'in_progress',
      }
      nextPlan[promotedIndex] = promotedStep
    }
  }

  return {
    plan: nextPlan,
    completedStep,
    completedSteps: [completedStep],
    promotedStep,
    allStepsResolved: nextPlan.every((step) =>
      step.status === 'completed' || step.status === 'skipped' || step.status === 'failed'
    ),
  }
}

export function assertNoUnsignedPlanStepCompletions(
  previousPlan: readonly UserPlanStep[],
  nextPlan: readonly UserPlanStep[]
): void {
  const unsignedCompletedSteps = nextPlan.filter((nextStep, index) => {
    if (nextStep.status !== 'completed') return false
    const previousStep = findPreviousPlanStep(previousPlan, nextStep, index)
    return previousStep?.status !== 'completed'
  })
  if (unsignedCompletedSteps.isEmpty) return

  const labels = unsignedCompletedSteps
    .slice(0, 4)
    .map((step) => step.id || step.step)
    .join(', ')
  throw new AppError(
    'VALIDATION',
    `Full plan updates cannot newly complete execution plan steps without complete_step. Use complete_step first for: ${labels}.`
  )
}

export function formatActivePlanContent(
  explanation: Nullable<string>,
  plan: ExecutionTaskPlanStep[]
): string {
  const lines = [
    explanation?.trim() ? `说明：${explanation.trim()}` : null,
    '步骤：',
    ...plan.map((step, index) => {
      const objective =
        step.objective && step.objective !== step.title ? ` - ${step.objective}` : ''
      return `${index + 1}. [${step.status}] ${step.title}${objective}`
    }),
  ]

  return lines.filter((line): line is string => !!line).join('\n')
}

function toUserPlanStatus(status: ExecutionTaskPlanStep['status']): UserPlanStatus {
  if (status === 'running' || status === 'delegated') return 'in_progress'
  return status
}

function isCompletablePlanStepStatus(status: UserPlanStatus): boolean {
  return status === 'pending' || status === 'in_progress' || status === 'completed'
}

function findNextPendingPlanStepIndex(
  steps: readonly UserPlanStep[],
  completedIndex: number
): number {
  return steps.findIndex((step, index) => index > completedIndex && step.status === 'pending')
}

function findPlanStepIndex(steps: readonly UserPlanStep[], stepRef: string | number): number {
  if (isNumber(stepRef)) return validPlanStepIndex(steps, stepRef)

  const raw = stepRef.trim()
  if (!raw) return -1

  const numeric = Number(raw)
  if (Number.isInteger(numeric) && String(numeric) === raw) return validPlanStepIndex(steps, numeric)

  const byId = steps.findIndex((step) => step.id === raw)
  if (byId >= 0) return byId

  const normalizedRef = normalizePlanStepText(raw)
  const exact = steps.findIndex((step) => normalizePlanStepText(step.step) === normalizedRef)
  if (exact >= 0) return exact

  const containing = steps
    .map((step, index) => ({ index, title: normalizePlanStepText(step.step) }))
    .filter(
      ({ title }) =>
        title.length >= 4 && (title.includes(normalizedRef) || normalizedRef.includes(title))
    )
  return containing.length === 1 ? containing[0]!.index : -1
}

function validPlanStepIndex(steps: readonly UserPlanStep[], oneBased: number): number {
  if (!Number.isInteger(oneBased) || oneBased < 1 || oneBased > steps.length) return -1
  return oneBased - 1
}

function findPreviousPlanStep(
  previousPlan: readonly UserPlanStep[],
  nextStep: UserPlanStep,
  index: number
): Nullable<UserPlanStep> {
  if (nextStep.id) {
    const byId = previousPlan.find((step) => step.id === nextStep.id)
    if (byId) return byId
  }

  const normalizedTitle = normalizePlanStepText(nextStep.step)
  const byTitle = previousPlan.find((step) => normalizePlanStepText(step.step) === normalizedTitle)
  if (byTitle) return byTitle

  return toNullable(previousPlan[index])
}

function normalizePlanStepText(text: string): string {
  return text
    .normalize('NFKC')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/：/g, ':')
    .toLowerCase()
}
