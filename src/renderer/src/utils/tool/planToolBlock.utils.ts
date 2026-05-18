import { asRecord, readString } from '@utils'

import type { ToolCallBlock } from '@shared/types'

export interface PlanToolStepPreview {
  id: Nullable<string>
  title: string
  objective: Nullable<string>
  status: string
}

function readPlanSteps(value: unknown): PlanToolStepPreview[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value.flatMap((item): PlanToolStepPreview[] => {
    const record = asRecord(item)
    const title = readString(record, 'title') ?? readString(record, 'step')

    if (!title) {
      return []
    }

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

export function getPlanToolBlockSteps(
  block: Pick<ToolCallBlock, 'args' | 'result'>
): PlanToolStepPreview[] {
  const resultRecord = asRecord(block.result)
  const resultSteps = readPlanSteps(resultRecord?.plan)

  return !resultSteps.isEmpty ? resultSteps : readPlanSteps(block.args.plan)
}

export function getPlanToolBlockExplanation(
  block: Pick<ToolCallBlock, 'args' | 'result'>
): Nullable<string> {
  const resultRecord = asRecord(block.result)
  return readString(resultRecord, 'explanation') ?? readString(block.args, 'explanation')
}

export function arePlanToolStepsCompleted(steps: readonly PlanToolStepPreview[]): boolean {
  return steps.length > 0 && steps.every((step) => step.status === 'completed')
}

export function isPlanToolBlockComplete(block: Pick<ToolCallBlock, 'args' | 'result'>): boolean {
  return arePlanToolStepsCompleted(getPlanToolBlockSteps(block))
}

export function getPlanToolBlockSignature(
  block: Pick<ToolCallBlock, 'args' | 'result' | 'toolCallId' | 'error'>
): string {
  const steps = getPlanToolBlockSteps(block)
  const explanation = getPlanToolBlockExplanation(block) ?? ''
  const stepSignature = steps
    .map((step) => [step.id ?? '', step.title, step.objective ?? '', step.status].join('|'))
    .join('||')

  return [block.toolCallId, explanation, block.error ?? '', stepSignature].join('::')
}
