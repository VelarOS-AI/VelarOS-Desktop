import type {
  ChatContextBudgetLaneDefinition,
  ChatContextBudgetLaneId,
  ChatContextPipelineProfileId,
  ChatContextPipelineRun,
  ChatContextPipelineStageId,
} from '@velaros/core/types'

type ContextPipelineProfileId = ChatContextPipelineProfileId
type ContextPipelineStageId = ChatContextPipelineStageId
type ContextBudgetLaneId = ChatContextBudgetLaneId

interface ContextPipelineStageDefinition {
  id: ContextPipelineStageId
  required: boolean
  label: string
  description: string
}

type ContextBudgetLaneDefinition = ChatContextBudgetLaneDefinition

interface ContextPipelineDefinition {
  profile: ContextPipelineProfileId
  label: string
  description: string
  stages: ContextPipelineStageDefinition[]
  budgetLanes: ContextBudgetLaneDefinition[]
  notes: string[]
}

interface ContextPipelineProfileDefinition {
  id: ContextPipelineProfileId
  label: string
  description: string
  stageIds?: ContextPipelineStageId[]
  requiredStageOverrides?: Partial<Record<ContextPipelineStageId, boolean>>
  budgetLaneOverrides?: Partial<Record<ContextBudgetLaneId, Partial<ContextBudgetLaneDefinition>>>
  notes?: string[]
}

const DefaultContextPipelineStageDefinitions: ContextPipelineStageDefinition[] = [
  {
    id: 'usage-telemetry',
    required: true,
    label: 'Usage telemetry',
    description: 'Resolve provider usage, preflight counts, local estimates, and cost confidence.',
  },
  {
    id: 'task-boundary',
    required: true,
    label: 'Task boundary',
    description: 'Ensure compaction waits for the whole run to finish before mutating the view.',
  },
  {
    id: 'intent-snapshot',
    required: true,
    label: 'Intent snapshot',
    description: 'Capture recent user intent, current plan, workspace, errors, and validation state.',
  },
  {
    id: 'active-anchor',
    required: true,
    label: 'Active anchors',
    description: 'Protect long-lived plans, decisions, and requirements outside chat history.',
  },
  {
    id: 'work-route-evidence',
    required: true,
    label: 'Work-route evidence',
    description: 'Keep read-before-write evidence fresh and separate from edit actions.',
  },
  {
    id: 'pinned-evidence',
    required: true,
    label: 'Pinned evidence',
    description: 'Retain current-run file reads, diffs, command results, and validation failures inline.',
  },
  {
    id: 'sanitizer',
    required: true,
    label: 'Sanitizer',
    description: 'Move non-core long outputs to payload storage while keeping critical excerpts.',
  },
  {
    id: 'intent-relevance-rank',
    required: true,
    label: 'Intent relevance rank',
    description: 'Score history by recency, path overlap, active plan relation, errors, and tool noise.',
  },
  {
    id: 'retention-planner',
    required: true,
    label: 'Retention planner',
    description: 'Choose keep-full, keep-pinned, summarize, reference-only, or drop per range.',
  },
  {
    id: 'dynamic-discovery',
    required: false,
    label: 'Dynamic discovery',
    description: 'Expose retrieval handles instead of eagerly replaying large old context.',
  },
  {
    id: 'summary-assembler',
    required: true,
    label: 'Summary assembler',
    description: 'Assemble the short derived view around current goal, decisions, risks, and files.',
  },
  {
    id: 'persist-view',
    required: true,
    label: 'Persist view',
    description: 'Store the session-level derived context view with rollback metadata and trace.',
  },
]

const DefaultContextBudgetLanes: ContextBudgetLaneDefinition[] = [
  { id: 'system-tools', priority: 100, minPercent: 8, maxPercent: 18 },
  { id: 'active-context', priority: 95, minPercent: 4, maxPercent: 10 },
  { id: 'pinned-evidence', priority: 90, minPercent: 8, maxPercent: 24 },
  { id: 'recent-turns', priority: 80, minPercent: 18, maxPercent: 34 },
  { id: 'summary', priority: 60, minPercent: 4, maxPercent: 12 },
  { id: 'retrieval-handles', priority: 45, minPercent: 2, maxPercent: 8 },
  { id: 'output-reserve', priority: 40, minPercent: 12, maxPercent: 24 },
]

const DefaultProfileDefinitions: ContextPipelineProfileDefinition[] = [
  {
    id: 'pre-send-discovery',
    label: 'Pre-send discovery',
    description: 'Build only the small handle set needed before a model request.',
    stageIds: [
      'usage-telemetry',
      'intent-snapshot',
      'active-anchor',
      'work-route-evidence',
      'dynamic-discovery',
    ],
    requiredStageOverrides: {
      'dynamic-discovery': true,
    },
    budgetLaneOverrides: {
      'recent-turns': { minPercent: 10, maxPercent: 22 },
      'retrieval-handles': { minPercent: 6, maxPercent: 14 },
      summary: { minPercent: 2, maxPercent: 6 },
    },
    notes: ['Pre-send discovery keeps static context small and prefers retrieval handles.'],
  },
  {
    id: 'post-run-cleanup',
    label: 'Post-run cleanup',
    description: 'Clean and version the session context after a completed run.',
    requiredStageOverrides: {
      'dynamic-discovery': true,
    },
    notes: ['Post-run cleanup can persist a new view because the model task has finished.'],
  },
  {
    id: 'manual-aggressive',
    label: 'Manual aggressive',
    description: 'User-requested compaction that preserves recent intent and trims older turns hard.',
    budgetLaneOverrides: {
      'recent-turns': { minPercent: 24, maxPercent: 42 },
      summary: { minPercent: 3, maxPercent: 8 },
    },
    notes: ['Manual compaction is allowed above 50% and waits for the current run boundary.'],
  },
  {
    id: 'auto-conservative',
    label: 'Auto conservative',
    description: 'Automatic 90% guardrail that protects current-run evidence before old history.',
    budgetLaneOverrides: {
      'pinned-evidence': { minPercent: 12, maxPercent: 30 },
    },
    notes: ['Automatic compaction starts around 90% and prefers evidence safety over history breadth.'],
  },
  {
    id: 'team-worker-minimal',
    label: 'Team worker minimal',
    description: 'Small worker view with handles and active anchors instead of full parent history.',
    requiredStageOverrides: {
      'dynamic-discovery': true,
      'summary-assembler': false,
    },
    budgetLaneOverrides: {
      'active-context': { minPercent: 3, maxPercent: 8 },
      'recent-turns': { minPercent: 12, maxPercent: 24 },
      'retrieval-handles': { minPercent: 6, maxPercent: 16 },
    },
    notes: ['Worker views should start narrow and discover parent context only when needed.'],
  },
  {
    id: 'recovery-safe',
    label: 'Recovery safe',
    description: 'Conservative recovery profile for failed or resumed sessions.',
    requiredStageOverrides: {
      'dynamic-discovery': true,
    },
    budgetLaneOverrides: {
      'pinned-evidence': { minPercent: 14, maxPercent: 32 },
      'recent-turns': { minPercent: 20, maxPercent: 36 },
    },
    notes: ['Recovery views bias toward fresh evidence, validation failures, and rollback metadata.'],
  },
]

class ContextPipelineFactory {
  private readonly stageRegistry = new Map<ContextPipelineStageId, ContextPipelineStageDefinition>()
  private readonly profileRegistry = new Map<
    ContextPipelineProfileId,
    ContextPipelineProfileDefinition
  >()

  constructor() {
    DefaultContextPipelineStageDefinitions.forEach((stage) => this.registerStage(stage))
    DefaultProfileDefinitions.forEach((profile) => this.registerProfile(profile))
  }

  registerStage(stage: ContextPipelineStageDefinition): void {
    this.stageRegistry.set(stage.id, stage)
  }

  registerProfile(profile: ContextPipelineProfileDefinition): void {
    this.profileRegistry.set(profile.id, profile)
  }

  listProfiles(): ContextPipelineProfileDefinition[] {
    return [...this.profileRegistry.values()]
  }

  create(profile: ContextPipelineProfileId): ContextPipelineDefinition {
    const definition = this.profileRegistry.get(profile)
    if (!definition) {
      throw new Error(`Unknown Context OS pipeline profile: ${profile}`)
    }

    return {
      profile,
      label: definition.label,
      description: definition.description,
      stages: this.createStages(definition),
      budgetLanes: this.createBudgetLanes(definition),
      notes: definition.notes ?? [],
    }
  }

  createRun(
    profile: ContextPipelineProfileId,
    input: {
      completedStages?: ContextPipelineStageId[]
      skippedStages?: Partial<Record<ContextPipelineStageId, string>>
      notes?: string[]
    } = {}
  ): ChatContextPipelineRun {
    const definition = this.create(profile)
    const completedStages = new Set(input.completedStages ?? [])
    const skippedStages = input.skippedStages ?? {}

    return {
      profile,
      stages: definition.stages.map((stage) => {
        const skippedReason = skippedStages[stage.id]
        if (skippedReason) {
          return {
            id: stage.id,
            required: stage.required,
            status: 'skipped',
            reason: skippedReason,
          }
        }

        return {
          id: stage.id,
          required: stage.required,
          status: completedStages.has(stage.id) ? 'completed' : 'pending',
          reason: null,
        }
      }),
      budgetLanes: definition.budgetLanes,
      notes: [...definition.notes, ...(input.notes ?? [])],
    }
  }

  private createStages(
    profile: ContextPipelineProfileDefinition
  ): ContextPipelineStageDefinition[] {
    const stageIds = profile.stageIds ?? DefaultContextPipelineStageDefinitions.map((stage) => stage.id)
    return stageIds.map((id) => {
      const stage = this.stageRegistry.get(id)
      if (!stage) {
        throw new Error(`Unknown Context OS pipeline stage: ${id}`)
      }

      return {
        ...stage,
        required: profile.requiredStageOverrides?.[id] ?? stage.required,
      }
    })
  }

  private createBudgetLanes(
    profile: ContextPipelineProfileDefinition
  ): ContextBudgetLaneDefinition[] {
    return DefaultContextBudgetLanes.map((lane) => ({
      ...lane,
      ...(profile.budgetLaneOverrides?.[lane.id] ?? {}),
    })).sort((left, right) => right.priority - left.priority)
  }
}

const contextPipelineFactory = new ContextPipelineFactory()

export {
  ContextPipelineFactory,
  contextPipelineFactory,
}
export type {
  ContextBudgetLaneDefinition,
  ContextBudgetLaneId,
  ContextPipelineDefinition,
  ContextPipelineProfileDefinition,
  ContextPipelineProfileId,
  ContextPipelineStageDefinition,
  ContextPipelineStageId,
}
