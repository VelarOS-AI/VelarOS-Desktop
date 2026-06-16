import { asRecord, readFirstString, readString } from '@utils'

import type { ToolCallBlock } from '@velaros/core/types'

export interface PlanToolStepPreview {
  id: Nullable<string>
  title: string
  objective: Nullable<string>
  status: string
}

const GoalStateToolNames = new Set(['create_goal', 'update_goal'])
const GoalTerminalStatuses = new Set(['complete', 'blocked'])

function readPlanSteps(value: any): PlanToolStepPreview[] {
  if (!isArray(value)) return []

  return value.flatMap((item): PlanToolStepPreview[] => {
    const record = asRecord(item)
    const title = readFirstString(record?.title, record?.step)

    if (!title) return []

    return [
      {
        id: readString(record, 'id'),
        title,
        objective: readString(record, 'objective'),
        status: readString(record, 'status') ?? 'pending',
      },
    ]
  })
}

function getGoalRecord(block: Pick<ToolCallBlock, 'result'>): Nullable<Record<string, unknown>> {
  const resultRecord = asRecord(block.result)
  return toNullable(asRecord(resultRecord?.goal))
}

function getGoalArgs(block: Pick<ToolCallBlock, 'args'>): Nullable<Record<string, unknown>> {
  return toNullable(asRecord(block.args))
}

function getGoalSteps(block: Pick<ToolCallBlock, 'args' | 'result'>): PlanToolStepPreview[] {
  const goalRecord = getGoalRecord(block)
  const resultSteps = readPlanSteps(goalRecord?.steps)

  if (!resultSteps.isEmpty) return resultSteps

  const argsRecord = getGoalArgs(block)
  return readPlanSteps(argsRecord?.steps)
}

export function isGoalToolStateToolName(toolName: string): boolean {
  return GoalStateToolNames.has(toolName)
}

export function getGoalToolBlockObjective(
  block: Pick<ToolCallBlock, 'args' | 'result'>
): Nullable<string> {
  const goalRecord = getGoalRecord(block)
  const argsRecord = getGoalArgs(block)

  return readFirstString(goalRecord?.objective, argsRecord?.objective)
}

export function getGoalToolBlockStatus(
  block: Pick<ToolCallBlock, 'args' | 'result'> & { toolName?: string }
): Nullable<string> {
  if (!isGoalToolStateToolName(block.toolName ?? '')) return null

  const resultRecord = asRecord(block.result)
  const goalRecord = getGoalRecord(block)
  const argsRecord = getGoalArgs(block)
  const status = readFirstString(goalRecord?.status, resultRecord?.status, argsRecord?.status)

  if (status) return status
  if (block.toolName === 'create_goal' && getGoalToolBlockObjective(block)) return 'active'
  if (block.toolName === 'update_goal' && (argsRecord?.objective || argsRecord?.steps))
    return 'active'

  return null
}

export function isGoalToolBlockActive(
  block: Pick<ToolCallBlock, 'args' | 'error' | 'result'> & { toolName?: string }
): boolean {
  if (!isGoalToolStateToolName(block.toolName ?? '') || block.error) return false

  const status = getGoalToolBlockStatus(block)
  if (status && GoalTerminalStatuses.has(status)) return false

  return status === 'active'
}

export function getPlanToolBlockSteps(
  block: Pick<ToolCallBlock, 'args' | 'result'> & { toolName?: string }
): PlanToolStepPreview[] {
  if (isGoalToolStateToolName(block.toolName ?? '')) return getGoalSteps(block)

  const resultRecord = asRecord(block.result)
  const resultSteps = readPlanSteps(resultRecord?.plan)

  return !resultSteps.isEmpty ? resultSteps : readPlanSteps(block.args.plan)
}

export function getPlanToolBlockExplanation(
  block: Pick<ToolCallBlock, 'args' | 'result'>
): Nullable<string> {
  const resultRecord = asRecord(block.result)
  return readFirstString(resultRecord?.explanation, block.args?.explanation)
}

export function arePlanToolStepsCompleted(steps: readonly PlanToolStepPreview[]): boolean {
  return !steps.isEmpty && steps.every((step) => step.status === 'completed')
}

export function isPlanToolBlockComplete(
  block: Pick<ToolCallBlock, 'args' | 'result'> & { toolName?: string }
): boolean {
  return arePlanToolStepsCompleted(getPlanToolBlockSteps(block))
}

export function getPlanToolBlockSignature(
  block: Pick<ToolCallBlock, 'args' | 'result' | 'toolCallId' | 'error'> & { toolName?: string }
): string {
  const steps = getPlanToolBlockSteps(block)
  const explanation = getPlanToolBlockExplanation(block) ?? ''
  const stepSignature = steps
    .map((step) => [step.id ?? '', step.title, step.objective ?? '', step.status].join('|'))
    .join('||')

  return [block.toolCallId, explanation, block.error ?? '', stepSignature].join('::')
}

export function getGoalToolBlockSignature(
  block: Pick<ToolCallBlock, 'args' | 'result' | 'toolCallId' | 'error'> & { toolName?: string }
): string {
  const steps = getPlanToolBlockSteps(block)
  const objective = getGoalToolBlockObjective(block) ?? ''
  const status = getGoalToolBlockStatus(block) ?? ''
  const stepSignature = steps
    .map((step) => [step.id ?? '', step.title, step.objective ?? '', step.status].join('|'))
    .join('||')

  return [block.toolCallId, objective, status, block.error ?? '', stepSignature].join('::')
}
