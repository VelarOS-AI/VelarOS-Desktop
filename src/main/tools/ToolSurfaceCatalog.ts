import { jsonSchema } from 'ai'
import type { z } from 'zod'

import { getToolSurfaceFallbackChain } from '@velaros/core/constants/toolSurfaceProfiles'
import { AppError } from '@velaros/core/error'
import type { Logger } from '@velaros/core/logger'
import { schemaToInputSchema } from '@velaros/core/tool-contract'
import type { ToolSurfaceProfileId } from '@velaros/core/types'

import type { ToolContext, VelaTool } from './ToolTypes'

type AnyVelaTool = VelaTool<any>

interface SelectedToolSurface {
  profileId: ToolSurfaceProfileId | 'base'
  description: string
  schema: z.ZodType
}

const ManifestFirstSurfaceThresholdChars = 6_000
const ManifestFirstSurfaceFallbacks: readonly ToolSurfaceProfileId[] = ['preset', 'guided']

const UnsupportedToolInputJsonSchema = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {},
  description:
    'unsupported tool input schema; this tool cannot be safely serialized into provider JSON schema',
})

/**
 * 解析要暴露给模型的工具表面，并缓存代价较高的结构推导结果。
 *
 * 工具注册表负责注册状态和供应方状态；这个类负责每个工具的表面选择，
 * 以及面向模型的结构大小估算和可发送数据生成。
 */
class ToolSurfaceCatalog {
  /**
   * `${toolName}:${surfaceProfile}` 到序列化字符数估算，用于模型预算。
   * 工具结构在注册时固定，因此替换工具前这些值保持稳定。
   */
  private readonly serializedCharsCache = new Map<string, number>()

  /**
   * `${toolName}:${surfaceProfile}` 到面向模型发送的结构数据，已应用只读边界改写。
   */
  private readonly schemaJsonCache = new Map<string, unknown>()
  /**
   * `${toolName}:${surfaceProfile}` 到 AI SDK input schema wrapper。
   *
   * JSON schema 本体已经缓存；这个 wrapper 也稳定，缓存后每轮暴露工具时不用为每个工具
   * 重建 getter/validate 闭包。
   */
  private readonly inputSchemaCache = new Map<string, ReturnType<typeof jsonSchema>>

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
    const cacheKey = `${name}:${selectedSurface.profileId}`
    const cached = this.inputSchemaCache.get(cacheKey)
    if (cached) return cached

    const schema = selectedSurface.schema
    const inputSchema = jsonSchema(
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
    this.inputSchemaCache.set(cacheKey, inputSchema)
    return inputSchema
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

  /**
   * 返回某工具在当前上下文表面下的真实 `JSON input schema`。
   *
   * 用于隐藏的内部详情读取与诊断路径。主模型工具空间不通过该方法常驻 schema；
   * 目标工具需要执行时先 page-in，下一轮由 `AI SDK` 暴露同一套 `surface` 和真实 schema。
   */
  public describeForContext(
    name: string,
    vela: AnyVelaTool,
    ctx: ToolContext
  ): { profileId: ToolSurfaceProfileId | 'base'; description: string; schema: unknown } {
    const selectedSurface = this.selectForContext(name, vela, ctx)
    return {
      profileId: selectedSurface.profileId,
      description: selectedSurface.description,
      schema: this.schemaJsonForSurface(name, selectedSurface),
    }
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
    this.inputSchemaCache.delete(name)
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
    for (const key of [...this.inputSchemaCache.keys()]) {
      if (key.startsWith(`${name}:`)) {
        this.inputSchemaCache.delete(key)
      }
    }
  }

  private schemaJsonForSurface(name: string, selectedSurface: SelectedToolSurface): unknown {
    const cacheKey = `${name}:${selectedSurface.profileId}`
    if (this.schemaJsonCache.has(cacheKey)) return this.schemaJsonCache.get(cacheKey)
    let computed: unknown
    try {
      computed = schemaToInputSchema(selectedSurface.schema)
    } catch (error) {
      // Keep provider request serialization safe even when a custom/transform schema
      // cannot be represented as JSON schema. Runtime validation still uses the real
      // Zod schema in createInputSchema().
      computed = UnsupportedToolInputJsonSchema
      this.log.warn('工具 input schema 转换失败，使用不可调用兜底 schema', {
        name,
        profileId: selectedSurface.profileId,
        error: AppError.from(error).message,
      })
    }
    this.schemaJsonCache.set(cacheKey, computed)
    return computed
  }

  private estimateSurface(name: string, selectedSurface: SelectedToolSurface): number {
    const cacheKey = `${name}:${selectedSurface.profileId}`
    const cached = this.serializedCharsCache.get(cacheKey)
    if (isNumber(cached)) return cached

    let chars = name.length + (selectedSurface.description?.length ?? 0) + 50
    try {
      chars += JSON.stringify(this.schemaJsonForSurface(name, selectedSurface)).length
    } catch (error) {
      // A few custom schemas cannot be converted to JSON schema. Cache the fallback so one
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
    if (!this.shouldUseManifestFirstSurface(name, vela, activeProfile, selectedSurface, ctx)) return selectedSurface

    return this.selectManifestFirstSurface(vela) ?? selectedSurface
  }

  private selectForProfile(
    vela: AnyVelaTool,
    activeProfile: ToolSurfaceProfileId
  ): SelectedToolSurface {
    for (const profileId of getToolSurfaceFallbackChain(activeProfile)) {
      const surface = vela.surfaces?.[profileId]
      if (surface) return {
          profileId,
          description: surface.description,
          schema: surface.schema,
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
    if (activeProfile !== 'direct' && activeProfile !== 'expert') return false
    if (ctx.codingSession.getBudgetOverrideToolNames().includes(name)) return false
    if (!this.selectManifestFirstSurface(vela)) return false

    return this.estimateSurface(name, selectedSurface) > ManifestFirstSurfaceThresholdChars
  }

  private selectManifestFirstSurface(vela: AnyVelaTool): Nullable<SelectedToolSurface> {
    for (const profileId of ManifestFirstSurfaceFallbacks) {
      const surface = vela.surfaces?.[profileId]
      if (surface) return {
          profileId,
          description: surface.description,
          schema: surface.schema,
        }
    }

    return null
  }
}

export { ToolSurfaceCatalog }
export type { SelectedToolSurface }
