import { z } from 'zod'

import { AppError } from '@shared/error'
import type { ExecutionTaskPlanStep, ToolExecutionPlanItemStatus } from '@shared/types'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { VelaTool } from '../../ToolTypes'

export type UserPlanStatus = Extract<
  ToolExecutionPlanItemStatus,
  'pending' | 'in_progress' | 'completed' | 'failed' | 'skipped'
>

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
  plan: Array<{
    /** 稳定步骤 id；已有步骤可复用。 */
    id?: string
    /** 步骤标题。 */
    step: string
    /** 可选步骤目标。 */
    objective?: string
    /** 当前步骤状态。 */
    status: UserPlanStatus
  }>
}

export function resolvePlanLifecycle(input: UpdatePlanInput): 'active' | 'completed' | 'archived' {
  if (input.lifecycle === 'completed' || input.lifecycle === 'archived') {
    return input.lifecycle
  }

  const hasSteps = !input.plan.isEmpty
  const allTerminal =
    hasSteps && input.plan.every((step) => step.status === 'completed' || step.status === 'skipped')
  return allTerminal ? 'completed' : 'active'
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

