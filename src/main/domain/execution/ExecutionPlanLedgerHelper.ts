import type {
  AgentRoleId,
  ExecutionTaskPlanStep,
  ExecutionTaskPlanStepStatus,
  ExecutionTaskRecord,
  ToolExecutionPlanItemStatus,
  ToolExecutionPlanUpdate,
} from '@shared/types'
import type { ExecutionRoutingCoordinator } from './ExecutionRoutingCoordinator'

type PlanChangePayload = Record<string, unknown> & {
  stepCount: number
  addedStepIds: string[]
  removedStepIds: string[]
  statusChangedSteps: Array<{
    id: string
    title: string
    previousStatus: ExecutionTaskPlanStepStatus
    status: ExecutionTaskPlanStepStatus
  }>
}

let executionPlanStepCounter = 0

class ExecutionPlanLedgerHelper {
  constructor(private readonly routingCoordinator: ExecutionRoutingCoordinator) {}

  mergeExecutionPlan(
    currentPlan: ExecutionTaskPlanStep[],
    nextPlan: ExecutionTaskPlanStep[],
  ): ExecutionTaskPlanStep[] {
    if (!currentPlan.length) {
      return nextPlan
    }

    if (!nextPlan.length) {
      return currentPlan
    }

    const currentById = new Map(currentPlan.map((step) => [step.id, step]))
    return this.routingCoordinator.refreshExecutionPlan(nextPlan.map((step) => {
      const existing = currentById.get(step.id)
      return existing
        ? {
          ...step,
          status: existing.status,
          taskId: existing.taskId,
          updatedAt: existing.updatedAt,
        }
        : step
    }))
  }

  buildManualExecutionPlan(
    currentPlan: ExecutionTaskPlanStep[],
    input: ToolExecutionPlanUpdate,
    defaults: {
      now: number
      roleId: AgentRoleId
      kind: ExecutionTaskPlanStep['kind']
    },
  ): ExecutionTaskPlanStep[] {
    const currentById = new Map(currentPlan.map((step) => [step.id, step]))
    const currentByTitle = new Map(
      currentPlan.map((step) => [this.normalizePlanTitle(step.title), step])
    )
    const usedIds = new Set<string>()

    return input.plan.map((item) => {
      const title = item.step.trim()
      const existingStep = item.id
        ? currentById.get(item.id.trim()) ?? currentByTitle.get(this.normalizePlanTitle(title))
        : currentByTitle.get(this.normalizePlanTitle(title))
      const id = this.resolveManualPlanStepId(item.id, title, existingStep, usedIds)

      return {
        id,
        title,
        roleId: item.roleId ?? existingStep?.roleId ?? defaults.roleId,
        objective: item.objective?.trim() || existingStep?.objective || title,
        kind: item.kind ?? existingStep?.kind ?? defaults.kind,
        mode: item.mode ?? existingStep?.mode ?? 'self',
        required: item.required ?? existingStep?.required ?? true,
        dependsOn: item.dependsOn ?? existingStep?.dependsOn ?? [],
        actionable: existingStep?.actionable ?? false,
        status: this.toExecutionPlanStepStatus(item.status),
        taskId: null,
        updatedAt: defaults.now,
      }
    })
  }

  buildPlanChangePayload(
    previousPlan: ExecutionTaskPlanStep[],
    nextPlan: ExecutionTaskPlanStep[],
  ): PlanChangePayload {
    const previousById = new Map(previousPlan.map((step) => [step.id, step]))
    const nextById = new Map(nextPlan.map((step) => [step.id, step]))
    const addedStepIds = nextPlan
      .filter((step) => !previousById.has(step.id))
      .map((step) => step.id)
    const removedStepIds = previousPlan
      .filter((step) => !nextById.has(step.id))
      .map((step) => step.id)
    const statusChangedSteps = nextPlan
      .map((step) => {
        const previousStep = previousById.get(step.id)
        return previousStep && previousStep.status !== step.status
          ? {
            id: step.id,
            title: step.title,
            previousStatus: previousStep.status,
            status: step.status,
          }
          : null
      })
      .filter((step): step is PlanChangePayload['statusChangedSteps'][number] => !!step)

    return {
      stepCount: nextPlan.length,
      addedStepIds,
      removedStepIds,
      statusChangedSteps,
    }
  }

  resolveManualPlanStepKind(task: ExecutionTaskRecord): ExecutionTaskPlanStep['kind'] {
    switch (task.workflowType) {
      case 'architecture-task':
        return 'synthesize'
      case 'coding-task':
        return 'implement'
      case 'system-task':
        return 'prepare'
      case 'chat':
      default:
        return 'respond'
    }
  }

  private resolveManualPlanStepId(
    explicitId: string | undefined,
    title: string,
    existingStep: ExecutionTaskPlanStep | undefined,
    usedIds: Set<string>,
  ): string {
    const candidates = [
      explicitId,
      existingStep?.id,
      this.slugifyPlanStepTitle(title),
    ]

    for (const candidate of candidates) {
      const normalized = candidate?.trim()
      if (normalized && !usedIds.has(normalized)) {
        usedIds.add(normalized)
        return normalized
      }
    }

    executionPlanStepCounter += 1
    const generatedId = `manual-plan-${Date.now()}-${executionPlanStepCounter}`
    usedIds.add(generatedId)
    return generatedId
  }

  private slugifyPlanStepTitle(title: string): string {
    return title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48)
  }

  private normalizePlanTitle(title: string): string {
    return title.trim().replace(/\s+/g, ' ').toLowerCase()
  }

  private toExecutionPlanStepStatus(
    status: ToolExecutionPlanItemStatus,
  ): ExecutionTaskPlanStep['status'] {
    return status === 'in_progress' ? 'running' : status
  }
}

export { ExecutionPlanLedgerHelper }
export type { PlanChangePayload }
