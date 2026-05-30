import { jsonSchema } from 'ai'
import { z } from 'zod'

import { getToolSurfaceFallbackChain } from '@velaros/core/constants/toolSurfaceProfiles'
import type { ToolSurfaceProfileId } from '@velaros/core/types'
import { withReadBoundJsonSchemaConstraints } from '@velaros/core/utils/ToolInputBounds'

import { AppError } from '@shared/error'
import type { Logger } from '@shared/logger'

import type { ToolContext, VelaTool } from './ToolTypes'

type AnyVelaTool = VelaTool<any>

interface SelectedToolSurface {
  profileId: ToolSurfaceProfileId | 'base'
  description: string
  schema: z.ZodType
}

const ManifestFirstSurfaceThresholdChars = 6_000
const ManifestFirstSurfaceFallbacks: readonly ToolSurfaceProfileId[] = ['preset', 'guided']

/**
 * Resolves the tool surface exposed to the model and caches expensive schema derivations.
 *
 * ToolRegistry owns registration/provider state; this class owns per-tool surface selection and
 * model-facing schema size/JSON materialization.
 */
class ToolSurfaceCatalog {
  /**
   * `${toolName}:${surfaceProfile}` -> serialized JSON size estimate for model budgeting.
   * Tool schemas are fixed at registration time, so values are stable until the tool is replaced.
   */
  private readonly serializedCharsCache = new Map<string, number>()

  /**
   * `${toolName}:${surfaceProfile}` -> JSON schema sent to the model after read-bound rewrites.
   */
  private readonly schemaJsonCache = new Map<string, unknown>()

  constructor(private readonly log: Pick<Logger, 'warn'> = Log.tag('ToolSurfaceCatalog')) {}

  public selectForContext(
    name: string,
    vela: AnyVelaTool,
    ctx: ToolContext
  ): SelectedToolSurface {
    const activeProfile = ctx.codingSession.getToolSurfaceProfile()
    return this.selectForContextProfile(name, vela, activeProfile, ctx)
  }

  public createInputSchema(name: string, selectedSurface: SelectedToolSurface) {
    const schema = selectedSurface.schema
    return jsonSchema(
      () => this.schemaJsonForSurface(name, selectedSurface) as any,
      {
        validate: async (value) => {
          const result = await schema.safeParseAsync(value)
          return result.success
            ? { success: true, value: result.data }
            : { success: false, error: result.error }
        },
      }
    )
  }

  public estimateForContext(
    name: string,
    vela: AnyVelaTool,
    ctx: ToolContext,
    profile: ToolSurfaceProfileId
  ): number {
    const selectedSurface = this.selectForContextProfile(name, vela, profile, ctx)
    return this.estimateSurface(name, selectedSurface)
  }

  public estimateForProfile(
    name: string,
    vela: AnyVelaTool,
    profile: ToolSurfaceProfileId
  ): number {
    const selectedSurface = this.selectForProfile(vela, profile)
    return this.estimateSurface(name, selectedSurface)
  }

  public clearTool(name: string): void {
    this.serializedCharsCache.delete(name)
    this.schemaJsonCache.delete(name)
    for (const key of [...this.serializedCharsCache.keys()]) {
      if (key.startsWith(`${name}:`)) {
        this.serializedCharsCache.delete(key)
      }
    }
    for (const key of [...this.schemaJsonCache.keys()]) {
      if (key.startsWith(`${name}:`)) {
        this.schemaJsonCache.delete(key)
      }
    }
  }

  private schemaJsonForSurface(name: string, selectedSurface: SelectedToolSurface): unknown {
    const cacheKey = `${name}:${selectedSurface.profileId}`
    if (this.schemaJsonCache.has(cacheKey)) {
      return this.schemaJsonCache.get(cacheKey)
    }
    const computed = withReadBoundJsonSchemaConstraints(
      z.toJSONSchema(selectedSurface.schema, { target: 'draft-7', io: 'input' })
    )
    this.schemaJsonCache.set(cacheKey, computed)
    return computed
  }

  private estimateSurface(name: string, selectedSurface: SelectedToolSurface): number {
    const cacheKey = `${name}:${selectedSurface.profileId}`
    const cached = this.serializedCharsCache.get(cacheKey)
    if (isNumber(cached)) {
      return cached
    }

    let chars = name.length + (selectedSurface.description?.length ?? 0) + 50
    try {
      chars += JSON.stringify(z.toJSONSchema(selectedSurface.schema)).length
    } catch (error) {
      // A few custom schemas cannot be converted by z.toJSONSchema. Cache the fallback so one
      // unsupported schema does not warn on every model turn.
      chars += 800
      this.log.warn('计算工具结构大小失败，使用兜底估算', {
        name,
        error: AppError.from(error).message,
      })
    }
    this.serializedCharsCache.set(cacheKey, chars)
    return chars
  }

  private selectForContextProfile(
    name: string,
    vela: AnyVelaTool,
    activeProfile: ToolSurfaceProfileId,
    ctx: ToolContext
  ): SelectedToolSurface {
    const selectedSurface = this.selectForProfile(vela, activeProfile)
    if (!this.shouldUseManifestFirstSurface(name, vela, activeProfile, selectedSurface, ctx)) {
      return selectedSurface
    }

    return this.selectManifestFirstSurface(vela) ?? selectedSurface
  }

  private selectForProfile(
    vela: AnyVelaTool,
    activeProfile: ToolSurfaceProfileId
  ): SelectedToolSurface {
    for (const profileId of getToolSurfaceFallbackChain(activeProfile)) {
      const surface = vela.surfaces?.[profileId]
      if (surface) {
        return {
          profileId,
          description: surface.description,
          schema: surface.schema,
        }
      }
    }

    return {
      profileId: 'base',
      description: vela.description,
      schema: vela.schema as z.ZodType,
    }
  }

  private shouldUseManifestFirstSurface(
    name: string,
    vela: AnyVelaTool,
    activeProfile: ToolSurfaceProfileId,
    selectedSurface: SelectedToolSurface,
    ctx: ToolContext
  ): boolean {
    if (activeProfile !== 'direct' && activeProfile !== 'expert') {
      return false
    }
    if (ctx.codingSession.getBudgetOverrideToolNames().includes(name)) {
      return false
    }
    if (!this.selectManifestFirstSurface(vela)) {
      return false
    }

    return this.estimateSurface(name, selectedSurface) > ManifestFirstSurfaceThresholdChars
  }

  private selectManifestFirstSurface(vela: AnyVelaTool): Nullable<SelectedToolSurface> {
    for (const profileId of ManifestFirstSurfaceFallbacks) {
      const surface = vela.surfaces?.[profileId]
      if (surface) {
        return {
          profileId,
          description: surface.description,
          schema: surface.schema,
        }
      }
    }

    return null
  }
}

export { ToolSurfaceCatalog }
export type { SelectedToolSurface }
