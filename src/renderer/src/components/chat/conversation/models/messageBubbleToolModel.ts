import { isCommandToolName } from '@shared/constants/toolRendering'
import type { AppLocale, ToolCallBlock as ToolCallBlockType } from '@shared/types'
import type { ToolResultSummaryKind } from '@components/business/tool-result'
import { inferToolLeadingKind } from '@utils/tool/inferToolLeadingKind'
import type { MergedToolCallGroup } from '@utils/tool/toolCallRenderGrouping.utils'
import { getToolDetailItems, normalizeInline } from '@utils/tool/toolCallSummary.utils'

interface PlanStepPreview {
  title: string
  objective: Nullable<string>
  status: string
}

function asRecord(value: unknown): Nullable<Record<string, unknown>> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readString(record: Nullable<Record<string, unknown>>, key: string): Nullable<string> {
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

function getPlanExplanation(block: ToolCallBlockType): Nullable<string> {
  const resultRecord = asRecord(block.result)
  return readString(resultRecord, 'explanation') ?? readString(block.args, 'explanation')
}

function getCurrentPlanDetailStep(steps: PlanStepPreview[]): Nullable<PlanStepPreview> {
  return (
    (<T,>(value: T) => (isPresent(value) ? value : null))(steps.find((step) => ['delegated', 'running', 'in_progress'].includes(step.status)) ??
    steps.find((step) => step.status === 'pending') ??
    steps[steps.length - 1])
  )
}

function isWorkspaceTargetDetail(detail: Nullable<string>): boolean {
  const normalized = detail ? normalizeInline(detail).toLowerCase() : ''

  if (!normalized) {
    return false
  }

  return (
    /^(写入|保存|输出|生成到).*(session|会话).*(工区|工作区)$/.test(normalized) ||
    /^(write|save|output|export).*\b(session workspace|session work area)\b/.test(normalized)
  )
}

function getVisiblePlanObjective(step: PlanStepPreview): Nullable<string> {
  if (!step.objective || isWorkspaceTargetDetail(step.objective)) {
    return null
  }

  return normalizeInline(step.objective) === normalizeInline(step.title) ? null : step.objective
}

function getPlanMergedDetail(block: ToolCallBlockType): Nullable<string> {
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

function readRawString(record: Nullable<Record<string, unknown>>, key: string): Nullable<string> {
  if (!record || typeof record[key] !== 'string') {
    return null
  }

  const value = String(record[key])
  return value.trim().isBlank ? null : value
}

function getToolBlockCommand(block: ToolCallBlockType): Nullable<string> {
  const resultRecord = asRecord(block.result)
  const argsRecord = asRecord(block.args)
  return readRawString(resultRecord, 'command') ?? readRawString(argsRecord, 'command')
}

export function getMergedCommandCopyValue(group: MergedToolCallGroup): Nullable<string> {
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
  return inferToolLeadingKind(toolName)
}

export function shouldRenderToolBlockCompact(toolName: string): boolean {
  return toolName !== 'apply_edits'
}
