import { createHash } from 'node:crypto'

import type { ToolSurfaceProfileId } from '@velaros-ai/agent/protocol'
import {
  canonicalizeProviderInputSchema,
  schemaToInputSchema,
} from '@velaros-ai/agent/tool-contract'
import { isArray, isEmpty, isFalse, isNumber, isPlainObject, isString, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { Logger } from '@velaros-ai/core/logger'
import { jsonSchema } from 'ai'
import type { z } from 'zod'

import type { ToolContext, VelaTool } from './ToolTypes'

type AnyVelaTool = VelaTool<any>
type JsonSchemaObject = Record<string, unknown>

interface SelectedToolSurface {
  profileId: ToolSurfaceProfileId | 'base'
  description: string
  schema: z.ZodType
}

const ManifestFirstSurfaceThresholdChars = 6_000
const ManifestFirstSurfaceFallbacks: readonly ToolSurfaceProfileId[] = ['preset', 'guided']
const ToolSurfaceFallbackChains: Record<ToolSurfaceProfileId, readonly ToolSurfaceProfileId[]> = {
  preset: ['preset', 'guided', 'direct'],
  guided: ['guided', 'preset', 'direct'],
  direct: ['direct'],
  expert: ['expert', 'direct'],
}
const ProviderUnsupportedTopLevelCompositionKeys = ['anyOf', 'oneOf', 'allOf'] as const
type TopLevelCompositionKey = (typeof ProviderUnsupportedTopLevelCompositionKeys)[number]

const UnsupportedToolInputJsonSchema = Object.freeze({
  type: 'object',
  additionalProperties: false,
  properties: {},
  description:
    'unsupported tool input schema; this tool cannot be safely serialized into provider JSON schema',
})
const toolSurfaceCatalogLog = Log.tag('ToolSurfaceCatalog')

function getToolSurfaceFallbackChain(
  profile: ToolSurfaceProfileId
): readonly ToolSurfaceProfileId[] {
  return ToolSurfaceFallbackChains[profile] ?? ToolSurfaceFallbackChains.guided
}

function schemaObjectRequiredFields(schema: JsonSchemaObject): string[] {
  return isArray(schema.required) ? schema.required.filter(isString) : []
}

function stableDigest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16)
}

function schemaCompositionBranches(
  schema: JsonSchemaObject,
  key: TopLevelCompositionKey
): JsonSchemaObject[] {
  const branches = schema[key]
  return isArray(branches) ? branches.filter(isPlainObject) : []
}

function addCommonRequiredFields(
  requiredFields: Set<string>,
  branches: readonly JsonSchemaObject[]
): void {
  if (isEmpty(branches)) return
  const branchFieldSets = branches.map((branch) => new Set(schemaObjectRequiredFields(branch)))
  for (const field of branchFieldSets[0] ?? []) {
    if (branchFieldSets.every((fields) => fields.has(field))) requiredFields.add(field)
  }
}

function addUnionRequiredFields(
  requiredFields: Set<string>,
  branches: readonly JsonSchemaObject[]
): void {
  for (const branch of branches) {
    for (const field of schemaObjectRequiredFields(branch)) requiredFields.add(field)
  }
}

function uniqueSchemaValues(values: readonly unknown[]): unknown[] {
  const seen = new Set<string>()
  const unique: unknown[] = []
  for (const value of values) {
    let key: string
    try {
      key = JSON.stringify(value)
    } catch (error) {
      toolSurfaceCatalogLog.debug('序列化 schema 枚举值失败，使用字符串形式去重', {
        error: String(error),
      })
      key = String(value)
    }
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(value)
  }
  return unique
}

function schemaConstOrEnumValues(schema: JsonSchemaObject): unknown[] {
  const values: unknown[] = []
  if (isArray(schema.enum)) values.push(...schema.enum)
  if (Object.hasOwn(schema, 'const')) values.push(schema.const)
  return uniqueSchemaValues(values)
}

function jsonSchemaValuesEqual(left: unknown, right: unknown): boolean {
  try {
    return JSON.stringify(left) === JSON.stringify(right)
  } catch (error) {
    toolSurfaceCatalogLog.debug('比较 JSON schema 值失败，回退到引用相等比较', {
      error: String(error),
    })
    return left === right
  }
}

function mergePropertySchema(left: unknown, right: unknown): unknown {
  if (jsonSchemaValuesEqual(left, right)) return left
  if (!isPlainObject(left) || !isPlainObject(right)) return left

  const literalValues = uniqueSchemaValues([
    ...schemaConstOrEnumValues(left),
    ...schemaConstOrEnumValues(right),
  ])
  if (!isEmpty(literalValues)) {
    const merged: JsonSchemaObject = { ...left, ...right, enum: literalValues }
    delete merged.const
    return merged
  }

  return {
    ...left,
    ...right,
    description: left.description ?? right.description,
  }
}

function mergeSchemaProperties(target: JsonSchemaObject, source: unknown): void {
  if (!isPlainObject(source)) return
  for (const [key, value] of Object.entries(source)) {
    target[key] = Object.hasOwn(target, key) ? mergePropertySchema(target[key], value) : value
  }
}

function mergeSchemaDefs(target: JsonSchemaObject, branch: JsonSchemaObject): void {
  if (!isPlainObject(branch.$defs)) return
  target.$defs = {
    ...(isPlainObject(target.$defs) ? target.$defs : {}),
    ...branch.$defs,
  }
}

function topLevelCompositionBranches(schema: JsonSchemaObject): JsonSchemaObject[] {
  return ProviderUnsupportedTopLevelCompositionKeys.flatMap((key) =>
    schemaCompositionBranches(schema, key)
  )
}

function sanitizeProviderTopLevelInputSchema(schema: unknown): unknown {
  if (!isPlainObject(schema)) return schema

  const branches = topLevelCompositionBranches(schema)
  if (isEmpty(branches)) return schema

  const sanitized: JsonSchemaObject = { ...schema }
  for (const key of ProviderUnsupportedTopLevelCompositionKeys) {
    delete sanitized[key]
  }

  const properties: JsonSchemaObject = isPlainObject(sanitized.properties)
    ? { ...sanitized.properties }
    : {}
  for (const branch of branches) {
    mergeSchemaProperties(properties, branch.properties)
    mergeSchemaDefs(sanitized, branch)
  }
  if (!isEmpty(Object.keys(properties))) {
    sanitized.type = 'object'
    sanitized.properties = properties
  }

  const requiredFields = new Set(schemaObjectRequiredFields(sanitized))
  addCommonRequiredFields(requiredFields, schemaCompositionBranches(schema, 'anyOf'))
  addCommonRequiredFields(requiredFields, schemaCompositionBranches(schema, 'oneOf'))
  addUnionRequiredFields(requiredFields, schemaCompositionBranches(schema, 'allOf'))
  if (requiredFields.size > 0) sanitized.required = [...requiredFields]

  if (
    !Object.hasOwn(sanitized, 'additionalProperties') &&
    !isEmpty(branches) &&
    branches.every((branch) => isFalse(branch.additionalProperties))
  ) {
    sanitized.additionalProperties = false
  }

  return sanitized
}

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
   * `${toolName}:${surfaceProfile}` 到工具详情和诊断使用的原始结构数据。
   */
  private readonly schemaJsonCache = new Map<string, unknown>()
  /**
   * `${toolName}:${surfaceProfile}` 到真正发送给 provider 的兼容结构数据。
   */
  private readonly providerSchemaJsonCache = new Map<string, unknown>()
  /**
   * `${toolName}:${surfaceProfile}` 到 provider-facing 工具结构摘要。
   */
  private readonly providerSchemaHashCache = new Map<string, string>()
  /**
   * `${toolName}:${surfaceProfile}` 到 AI SDK 输入结构包装器。
   *
   * JSON schema 本体已经缓存；这个包装器也稳定，缓存后每轮暴露工具时不用为每个工具
   * 重建读取和校验闭包。
   */
  private readonly inputSchemaCache = new Map<string, ReturnType<typeof jsonSchema>>()

  constructor(private readonly log: Pick<Logger, 'warn'> = toolSurfaceCatalogLog) {}

  public selectForContext(name: string, vela: AnyVelaTool, ctx: ToolContext): SelectedToolSurface {
    const activeProfile = ctx.codingSession.getToolSurfaceProfile()
    return this.selectForContextProfile(name, vela, activeProfile, ctx)
  }

  public createInputSchema(name: string, selectedSurface: SelectedToolSurface) {
    const cacheKey = `${name}:${selectedSurface.profileId}`
    const cached = this.inputSchemaCache.get(cacheKey)
    if (cached) return cached

    const schema = selectedSurface.schema
    const inputSchema = jsonSchema(
      () => this.providerSchemaJsonForSurface(name, selectedSurface) as any,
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

  public hashForContext(
    name: string,
    vela: AnyVelaTool,
    ctx: ToolContext,
    profile: ToolSurfaceProfileId
  ): string {
    const selectedSurface = this.selectForContextProfile(name, vela, profile, ctx)
    return this.hashSurface(name, selectedSurface)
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
    this.providerSchemaJsonCache.delete(name)
    this.providerSchemaHashCache.delete(name)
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
    for (const key of [...this.providerSchemaJsonCache.keys()]) {
      if (key.startsWith(`${name}:`)) {
        this.providerSchemaJsonCache.delete(key)
      }
    }
    for (const key of [...this.providerSchemaHashCache.keys()]) {
      if (key.startsWith(`${name}:`)) {
        this.providerSchemaHashCache.delete(key)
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

  private providerSchemaJsonForSurface(
    name: string,
    selectedSurface: SelectedToolSurface
  ): unknown {
    const cacheKey = `${name}:${selectedSurface.profileId}`
    if (this.providerSchemaJsonCache.has(cacheKey))
      return this.providerSchemaJsonCache.get(cacheKey)

    const computed = canonicalizeProviderInputSchema(
      sanitizeProviderTopLevelInputSchema(this.schemaJsonForSurface(name, selectedSurface))
    )
    this.providerSchemaJsonCache.set(cacheKey, computed)
    return computed
  }

  private estimateSurface(name: string, selectedSurface: SelectedToolSurface): number {
    const cacheKey = `${name}:${selectedSurface.profileId}`
    const cached = this.serializedCharsCache.get(cacheKey)
    if (isNumber(cached)) return cached

    let chars = name.length + (selectedSurface.description?.length ?? 0) + 50
    try {
      chars += JSON.stringify(this.providerSchemaJsonForSurface(name, selectedSurface)).length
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

  private hashSurface(name: string, selectedSurface: SelectedToolSurface): string {
    const cacheKey = `${name}:${selectedSurface.profileId}`
    const cached = this.providerSchemaHashCache.get(cacheKey)
    if (cached) return cached

    const hash = stableDigest({
      name,
      profileId: selectedSurface.profileId,
      description: selectedSurface.description,
      schema: this.providerSchemaJsonForSurface(name, selectedSurface),
    })
    this.providerSchemaHashCache.set(cacheKey, hash)
    return hash
  }

  private selectForContextProfile(
    name: string,
    vela: AnyVelaTool,
    activeProfile: ToolSurfaceProfileId,
    ctx: ToolContext
  ): SelectedToolSurface {
    const selectedSurface = this.selectForProfile(vela, activeProfile)
    if (!this.shouldUseManifestFirstSurface(name, vela, activeProfile, selectedSurface, ctx))
      return selectedSurface

    return this.selectManifestFirstSurface(vela) ?? selectedSurface
  }

  private selectForProfile(
    vela: AnyVelaTool,
    activeProfile: ToolSurfaceProfileId
  ): SelectedToolSurface {
    for (const profileId of getToolSurfaceFallbackChain(activeProfile)) {
      const surface = vela.surfaces?.[profileId]
      if (surface)
        return {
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
      if (surface)
        return {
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
