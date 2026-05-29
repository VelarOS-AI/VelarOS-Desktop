import { z } from 'zod'
import { isArray, isRecord, isString } from '@velaros/core/typeGuards'
import { withReadBoundJsonSchemaConstraints } from '@velaros/core/utils/ToolInputBounds'

export interface ToolSchemaSource {
  name: string
  description: string
  schema: z.ZodType
}

export interface WorkspaceToolSchemaBundle {
  schemaVersion: 1
  $defs: Record<string, unknown>
  tools: Array<{
    name: string
    description: string
    inputSchema: Record<string, unknown>
  }>
}

const SharedSchemaId = '__shared'
const SharedSchemaExternalUri = 'workspace-shared'
const SharedSchemaRefPrefix = `${SharedSchemaExternalUri}#/$defs/`
const BundleSharedSchemaRefPrefix = '#/$defs/'
const InlineSharedDefMaxChars = 120

/** 将单个 Zod schema 转为自包含 JSON schema，供 MCP 等标准工具描述使用。 */
export function schemaToInputSchema(schema: z.ZodType): Record<string, unknown> {
  return withReadBoundJsonSchemaConstraints(
    stripSchemaMetadata(z.toJSONSchema(schema))
  ) as Record<string, unknown>
}

/** 生成面向模型的紧凑工具 schema 包；公共结构只放在顶层 $defs 中一次。 */
export function createWorkspaceToolSchemaBundle(
  tools: readonly ToolSchemaSource[]
): WorkspaceToolSchemaBundle {
  const registry = z.registry<{ id?: string }>()
  for (const tool of tools) {
    registry.add(tool.schema, { id: tool.name })
  }

  const schemas = z.toJSONSchema(registry, {
    reused: 'ref',
    uri: (schemaId) => schemaId === SharedSchemaId ? SharedSchemaExternalUri : schemaId,
  }).schemas
  const sharedSchema = withReadBoundJsonSchemaConstraints(
    normalizeSharedSchemaRefs(stripSchemaMetadata(schemas[SharedSchemaId] ?? {}))
  )
  const sharedDefs = isRecord(sharedSchema) && isRecord(sharedSchema.$defs) ? sharedSchema.$defs : {}

  return slimWorkspaceToolSchemaBundle({
    schemaVersion: 1,
    $defs: sharedDefs,
    tools: tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: withReadBoundJsonSchemaConstraints(
        normalizeSharedSchemaRefs(stripSchemaMetadata(schemas[tool.name] ?? {}))
      ) as Record<string, unknown>,
    })),
  })
}

function slimWorkspaceToolSchemaBundle(bundle: WorkspaceToolSchemaBundle): WorkspaceToolSchemaBundle {
  return attachSharedReferenceDescriptions(
    shortenSharedDefinitionNames(inlineSingleUseSharedDefinitions(bundle))
  )
}

function inlineSingleUseSharedDefinitions(bundle: WorkspaceToolSchemaBundle): WorkspaceToolSchemaBundle {
  const next = cloneSchemaValue(bundle) as WorkspaceToolSchemaBundle
  let changed = true
  while (changed) {
    changed = false
    const refCounts = collectSharedDefinitionRefCounts(next)
    for (const [definitionName, definition] of Object.entries(next.$defs)) {
      const refCount = refCounts.get(definitionName) ?? 0
      if (refCount === 0) {
        delete next.$defs[definitionName]
        changed = true
        break
      }
      if (
        refCount === 1 &&
        JSON.stringify(definition).length <= InlineSharedDefMaxChars &&
        !JSON.stringify(definition).includes(`${BundleSharedSchemaRefPrefix}${definitionName}`)
      ) {
        const replacement = cloneSchemaValue(definition)
        next.tools = replaceSharedDefinitionRefs(next.tools, definitionName, replacement) as WorkspaceToolSchemaBundle['tools']
        next.$defs = replaceSharedDefinitionRefs(next.$defs, definitionName, replacement) as WorkspaceToolSchemaBundle['$defs']
        delete next.$defs[definitionName]
        changed = true
        break
      }
    }
  }
  return next
}

function shortenSharedDefinitionNames(bundle: WorkspaceToolSchemaBundle): WorkspaceToolSchemaBundle {
  const names = Object.keys(bundle.$defs)
  const renamed = new Map(names.map((name, index) => [name, `d${index.toString(36)}`]))
  return {
    ...bundle,
    $defs: Object.fromEntries(
      names.map((name) => [
        renamed.get(name)!,
        rewriteSharedDefinitionRefs(bundle.$defs[name], renamed),
      ])
    ),
    tools: rewriteSharedDefinitionRefs(bundle.tools, renamed) as WorkspaceToolSchemaBundle['tools'],
  }
}

function attachSharedReferenceDescriptions(bundle: WorkspaceToolSchemaBundle): WorkspaceToolSchemaBundle {
  return {
    ...bundle,
    tools: bundle.tools.map((tool) => ({
      ...tool,
      inputSchema: attachInputPropertyReferenceDescriptions(tool.inputSchema, bundle.$defs),
    })),
  }
}

function attachInputPropertyReferenceDescriptions(
  inputSchema: Record<string, unknown>,
  definitions: Record<string, unknown>
): Record<string, unknown> {
  if (!isRecord(inputSchema.properties)) return inputSchema
  return {
    ...inputSchema,
    properties: Object.fromEntries(
      Object.entries(inputSchema.properties).map(([propertyName, propertySchema]) => [
        propertyName,
        attachReferenceDescription(propertySchema, definitions),
      ])
    ),
  }
}

function attachReferenceDescription(
  value: unknown,
  definitions: Record<string, unknown>
): unknown {
  if (isRecord(value) && isString(value.$ref) && value.$ref.startsWith(BundleSharedSchemaRefPrefix) && !isString(value.description)) {
    const definitionName = value.$ref.slice(BundleSharedSchemaRefPrefix.length)
    const definition = definitions[definitionName]
    if (isRecord(definition) && isString(definition.description)) {
      return { ...value, description: definition.description }
    }
  }
  return value
}

function collectSharedDefinitionRefCounts(value: unknown, counts = new Map<string, number>()): Map<string, number> {
  if (isArray(value)) {
    for (const item of value) collectSharedDefinitionRefCounts(item, counts)
    return counts
  }
  if (!isRecord(value)) return counts

  for (const [key, nested] of Object.entries(value)) {
    if (key === '$ref' && isString(nested) && nested.startsWith(BundleSharedSchemaRefPrefix)) {
      const definitionName = nested.slice(BundleSharedSchemaRefPrefix.length)
      counts.set(definitionName, (counts.get(definitionName) ?? 0) + 1)
    } else {
      collectSharedDefinitionRefCounts(nested, counts)
    }
  }
  return counts
}

function replaceSharedDefinitionRefs(
  value: unknown,
  definitionName: string,
  replacement: unknown
): unknown {
  if (isArray(value)) return value.map((item) => replaceSharedDefinitionRefs(item, definitionName, replacement))
  if (!isRecord(value)) return value

  if (value.$ref === `${BundleSharedSchemaRefPrefix}${definitionName}`) {
    const { $ref: _ref, ...siblings } = value
    return {
      ...(cloneSchemaValue(replacement) as Record<string, unknown>),
      ...(replaceSharedDefinitionRefs(siblings, definitionName, replacement) as Record<string, unknown>),
    }
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, nested]) => [
      key,
      replaceSharedDefinitionRefs(nested, definitionName, replacement),
    ])
  )
}

function rewriteSharedDefinitionRefs(value: unknown, renamed: Map<string, string>): unknown {
  if (isArray(value)) return value.map((item) => rewriteSharedDefinitionRefs(item, renamed))
  if (!isRecord(value)) return value

  return Object.fromEntries(
    Object.entries(value).map(([key, nested]) => {
      if (key === '$ref' && isString(nested) && nested.startsWith(BundleSharedSchemaRefPrefix)) {
        const currentName = nested.slice(BundleSharedSchemaRefPrefix.length)
        const nextName = renamed.get(currentName)
        return [key, nextName ? `${BundleSharedSchemaRefPrefix}${nextName}` : nested]
      }
      return [key, rewriteSharedDefinitionRefs(nested, renamed)]
    })
  )
}

function cloneSchemaValue(value: unknown): unknown {
  if (isArray(value)) return value.map(cloneSchemaValue)
  if (!isRecord(value)) return value
  return Object.fromEntries(Object.entries(value).map(([key, nested]) => [key, cloneSchemaValue(nested)]))
}

function stripSchemaMetadata(value: unknown): unknown {
  if (isArray(value)) return value.map(stripSchemaMetadata)
  if (!isRecord(value)) return value

  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== '$schema' && key !== '$id' && key !== '~standard')
      .map(([key, nested]) => [key, stripSchemaMetadata(nested)])
  )
}

function normalizeSharedSchemaRefs(value: unknown): unknown {
  if (isArray(value)) return value.map(normalizeSharedSchemaRefs)
  if (!isRecord(value)) return value

  return Object.fromEntries(
    Object.entries(value).map(([key, nested]) => [
      key,
      key === '$ref' && isString(nested)
        ? normalizeSharedSchemaRef(nested)
        : normalizeSharedSchemaRefs(nested),
    ])
  )
}

function normalizeSharedSchemaRef(ref: string): string {
  return ref.startsWith(SharedSchemaRefPrefix)
    ? `${BundleSharedSchemaRefPrefix}${ref.slice(SharedSchemaRefPrefix.length)}`
    : ref
}
