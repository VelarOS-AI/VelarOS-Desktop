import type { ChatConfig, PromptSegmentOverride } from '@shared/types'

type PromptSegmentStability = 'stable' | 'dynamic'
type PromptSegmentSource =
  | 'built-in'
  | 'role'
  | 'skill'
  | 'runtime'
  | 'memory'
  | 'knowledge'
  | 'user'
  | 'inline'

interface PromptRenderContext {
  identity?: string
  chatConfig?: Pick<ChatConfig, 'systemPromptAppend'>
  facts?: Record<string, unknown>
  overrides?: PromptSegmentOverride[]
}

interface PromptSegmentDefinition {
  id: string
  label?: string
  stability: PromptSegmentStability
  source: PromptSegmentSource
  priority: number
  tags?: string[]
  when?: (context: PromptRenderContext) => boolean
  render: (context: PromptRenderContext) => string | null
}

interface PromptSegmentProvider {
  id: string
  load: (context: PromptRenderContext) => PromptSegmentDefinition[]
}

interface PromptContribution {
  id: string
  label?: string
  stability: PromptSegmentStability
  source: PromptSegmentSource
  priority: number
  text: string
}

interface PromptSuppression {
  reason: string
}

interface PromptCompositionResult {
  stableParts: PromptContribution[]
  dynamicParts: PromptContribution[]
  skipped: Array<{
    id: string
    label?: string
    stability: PromptSegmentStability
    source: PromptSegmentSource
    priority: number
    reason: string
  }>
}

class PromptRegistry {
  private readonly definitions = new Map<string, PromptSegmentDefinition>()
  private readonly providers = new Map<string, PromptSegmentProvider>()
  private readonly suppressions = new Map<string, PromptSuppression>()

  constructor(definitions: PromptSegmentDefinition[] = []) {
    this.registerMany(definitions)
  }

  register(definition: PromptSegmentDefinition): this {
    this.definitions.set(definition.id, definition)
    return this
  }

  registerMany(definitions: PromptSegmentDefinition[]): this {
    for (const definition of definitions) {
      this.register(definition)
    }
    return this
  }

  registerProvider(provider: PromptSegmentProvider): this {
    this.providers.set(provider.id, provider)
    return this
  }

  suppress(id: string, reason: string): this {
    this.suppressions.set(id, { reason })
    return this
  }

  restore(id: string): this {
    this.suppressions.delete(id)
    return this
  }

  compose(context: PromptRenderContext = {}): PromptCompositionResult {
    const contributions: PromptContribution[] = []
    const skipped: PromptCompositionResult['skipped'] = []
    const overrides = new Map((context.overrides ?? []).map((item) => [item.id, item]))

    for (const definition of this.sortedDefinitions(context)) {
      const suppression = this.suppressions.get(definition.id)
      if (suppression) {
        skipped.push(this.createSkipped(definition, suppression.reason))
        continue
      }

      const override = overrides.get(definition.id)
      if (override && !override.enabled) {
        skipped.push(
          this.createSkipped(
            definition,
            override.reason ?? 'disabled by persisted prompt configuration'
          )
        )
        continue
      }

      if (definition.when && !definition.when(context)) {
        skipped.push(this.createSkipped(definition, 'activation predicate returned false'))
        continue
      }

      const text = definition.render(context)?.trim()
      if (!text) {
        skipped.push(this.createSkipped(definition, 'empty render result'))
        continue
      }

      contributions.push({
        id: definition.id,
        label: definition.label,
        stability: definition.stability,
        source: definition.source,
        priority: definition.priority,
        text,
      })
    }

    return {
      stableParts: contributions.filter((part) => part.stability === 'stable'),
      dynamicParts: contributions.filter((part) => part.stability === 'dynamic'),
      skipped,
    }
  }

  clone(): PromptRegistry {
    const clone = new PromptRegistry([...this.definitions.values()])
    for (const provider of this.providers.values()) {
      clone.registerProvider(provider)
    }
    for (const [id, suppression] of this.suppressions.entries()) {
      clone.suppress(id, suppression.reason)
    }
    return clone
  }

  private sortedDefinitions(context: PromptRenderContext): PromptSegmentDefinition[] {
    const definitions = new Map(this.definitions)
    for (const provider of this.providers.values()) {
      for (const definition of provider.load(context)) {
        definitions.set(definition.id, definition)
      }
    }

    return [...definitions.values()].sort((left, right) => {
      if (left.priority !== right.priority) {
        return left.priority - right.priority
      }

      return left.id.localeCompare(right.id)
    })
  }

  private createSkipped(
    definition: PromptSegmentDefinition,
    reason: string
  ): PromptCompositionResult['skipped'][number] {
    return {
      id: definition.id,
      label: definition.label,
      stability: definition.stability,
      source: definition.source,
      priority: definition.priority,
      reason,
    }
  }
}

export { PromptRegistry }
export type {
  PromptCompositionResult,
  PromptContribution,
  PromptRenderContext,
  PromptSegmentDefinition,
  PromptSegmentProvider,
  PromptSegmentSource,
  PromptSegmentStability,
}
