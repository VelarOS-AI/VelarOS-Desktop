import { z } from 'zod'

import { AppError } from '@shared/error'
import type { SelfIterationRuntimeContextTool } from '@shared/types'

import type { ToolRegistry } from '../tools/ToolRegistry'

function toJsonSchema(schema: z.ZodType): Nullable<Record<string, any>> {
  try {
    const jsonSchema = z.toJSONSchema(schema)
    return isPlainObject(jsonSchema) ? jsonSchema : null
  } catch (error) {
    return {
      error: `Failed to serialize tool schema: ${AppError.from(error).message}`,
    }
  }
}

function buildRuntimeToolCatalog(input: {
  toolRegistry: ToolRegistry
  allowedTools: string[]
  includeToolSchemas: boolean
}): SelfIterationRuntimeContextTool[] {
  return input.allowedTools.map((toolName) => {
    const descriptor = input.toolRegistry.getDescriptor(toolName)
    const tool = input.toolRegistry.get(toolName)
    return {
      name: toolName,
      description: descriptor?.description ?? tool?.description ?? '',
      categoryId: toNullable(descriptor?.categoryId),
      permissions: descriptor?.permissions ?? tool?.permissions ?? [],
      capabilities: toNullable(descriptor?.capabilities ?? tool?.capabilities),
      inputSchema: input.includeToolSchemas && tool ? toJsonSchema(tool.schema) : null,
    }
  })
}

export { buildRuntimeToolCatalog }
