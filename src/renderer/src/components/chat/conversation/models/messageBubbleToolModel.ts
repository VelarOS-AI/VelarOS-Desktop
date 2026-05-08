import type { AppLocale, ToolCallBlock as ToolCallBlockType } from '@shared/types'
import { isCommandToolName, isFileChangeToolName } from '@shared/constants/toolRendering'
import type { ToolResultSummaryKind } from '@/components/business/tool-result'
import type { MergedToolCallGroup } from '@/utils/tool/toolCallRenderGrouping.utils'
import { getToolDetailItems } from '@/utils/tool/toolCallSummary.utils'

interface PlanStepPreview {
  title: string
  objective: string | null
  status: string
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readString(record: Record<string, unknown> | null, key: string): string | null {
  if (!record || typeof record[key] !== 'string') {
    return null
  }

  const value = String(record[key]).trim()
  return value.isBlank ? null : value
}

function readPlanSteps(value: unknown): PlanStepPreview[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value.flatMap((item): PlanStepPreview[] => {
    const record = asRecord(item)
    const title = readString(record, 'title') ?? readString(record, 'step')

    if (!title) {
      return []
    }

    return [
      {
        title,
        objective: readString(record, 'objective'),
        status: readString(record, 'status') ?? 'pending',
      },
    ]
  })
}

function getPlanSteps(block: ToolCallBlockType): PlanStepPreview[] {
  const resultRecord = asRecord(block.result)
  const resultSteps = readPlanSteps(resultRecord?.plan)

  return resultSteps.length ? resultSteps : readPlanSteps(block.args.plan)
}

function getPlanExplanation(block: ToolCallBlockType): string | null {
  const resultRecord = asRecord(block.result)
  return readString(resultRecord, 'explanation') ?? readString(block.args, 'explanation')
}

function getCurrentPlanDetailStep(steps: PlanStepPreview[]): PlanStepPreview | null {
  return (
    steps.find((step) => ['delegated', 'running', 'in_progress'].includes(step.status)) ??
    steps.find((step) => step.status === 'pending') ??
    steps[steps.length - 1] ??
    null
  )
}

function isWorkspaceTargetDetail(detail: string | null): boolean {
  const normalized = detail?.replaceAll(/\s+/g, ' ').trim().toLowerCase()

  if (!normalized) {
    return false
  }

  return (
    /^(写入|保存|输出|生成到).*(session|会话).*(工区|工作区)$/.test(normalized) ||
    /^(write|save|output|export).*\b(session workspace|session work area)\b/.test(normalized)
  )
}

function getVisiblePlanObjective(step: PlanStepPreview): string | null {
  if (!step.objective || isWorkspaceTargetDetail(step.objective)) {
    return null
  }

  return step.objective.replaceAll(/\s+/g, ' ').trim() === step.title.replaceAll(/\s+/g, ' ').trim()
    ? null
    : step.objective
}

function getPlanMergedDetail(block: ToolCallBlockType): string | null {
  const steps = getPlanSteps(block)
  const currentStep = getCurrentPlanDetailStep(steps)
  const explanation = getPlanExplanation(block)
  const visibleExplanation = isWorkspaceTargetDetail(explanation) ? null : explanation

  if (!currentStep) {
    return visibleExplanation
  }

  const objective = getVisiblePlanObjective(currentStep)
  return [currentStep.title, objective ?? visibleExplanation]
    .filter((value): value is string => typeof value === 'string' && !value.isBlank)
    .join(' · ')
}

export function getMergedToolDetails(
  blocks: ToolCallBlockType[],
  formatPathForDisplay?: (path: string) => string,
  locale?: AppLocale
): string[] {
  const seen = new Set<string>()
  const details: string[] = []

  blocks.forEach((block) => {
    const blockDetails =
      block.toolName === 'update_plan'
        ? [getPlanMergedDetail(block)].filter(
            (detail): detail is string => typeof detail === 'string' && !detail.isBlank
          )
        : getToolDetailItems(block, formatPathForDisplay, locale)

    blockDetails.forEach((detail) => {
      if (!detail || seen.has(detail)) {
        return
      }

      seen.add(detail)
      details.push(detail)
    })
  })

  return details
}

function readRawString(record: Record<string, unknown> | null, key: string): string | null {
  if (!record || typeof record[key] !== 'string') {
    return null
  }

  const value = String(record[key])
  return value.trim().isBlank ? null : value
}

function getToolBlockCommand(block: ToolCallBlockType): string | null {
  const resultRecord = asRecord(block.result)
  const argsRecord = asRecord(block.args)
  return readRawString(resultRecord, 'command') ?? readRawString(argsRecord, 'command')
}

export function getMergedCommandCopyValue(group: MergedToolCallGroup): string | null {
  if (!isCommandToolName(group.toolName)) {
    return null
  }

  const seen = new Set<string>()
  const commands: string[] = []

  group.blocks.forEach((block) => {
    const command = getToolBlockCommand(block)
    if (!command || command.trim().isBlank || seen.has(command)) {
      return
    }

    seen.add(command)
    commands.push(command)
  })

  if (!commands.length) {
    return null
  }

  return commands.join('\n')
}

export function getToolResultSummaryKind(toolName: string): ToolResultSummaryKind {
  if (toolName === 'update_plan') {
    return 'plan'
  }

  if (isCommandToolName(toolName)) {
    return 'command'
  }

  if (isFileChangeToolName(toolName)) {
    return 'file-change'
  }

  return 'generic'
}

export function shouldRenderToolBlockCompact(toolName: string): boolean {
  return toolName !== 'apply_edits'
}
