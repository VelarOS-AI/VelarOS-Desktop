import { z } from 'zod'

import { isHiddenToolSpaceToolName } from '@velaros/core/constants/residentTools'
import { ToolCategoryDefinitions } from '@velaros/core/constants/toolCategories'

import type { ToolAvailabilityScope, ToolCategoryId, ToolDescriptor } from '@velaros/core/types'

const toolListNameCategorySchema = z.enum(
  Object.keys(ToolCategoryDefinitions).sort() as [ToolCategoryId, ...ToolCategoryId[]]
)

const toolListNamesSchema = z.object({
  scope: z
    .enum(['catalog', 'all', 'enabled'])
    .default('catalog')
    .describe('列名范围：catalog=注册目录，all=当前运行态可用全集，enabled=本轮可执行工具。'),
  categoryIds: z
    .array(toolListNameCategorySchema)
    .max(12)
    .default([])
    .describe('只返回这些分类的工具名；省略时返回指定 scope 的全部工具名。'),
}).strict()

type ToolListNamesInput = z.output<typeof toolListNamesSchema>

interface ToolListNamesContext {
  listTools?: (scope: ToolAvailabilityScope) => ToolDescriptor[]
  listToolCategories?: (scope: ToolAvailabilityScope) => Array<{
    category?: { id?: ToolCategoryId }
    tools?: ToolDescriptor[]
  }>
}

function runToolListNames(ctx: ToolListNamesContext, input: ToolListNamesInput) {
  const categoryFilter = new Set<ToolCategoryId>(input.categoryIds)
  const tools =
    isFunction(ctx.listTools)
      ? ctx.listTools(input.scope)
      : (ctx.listToolCategories?.(input.scope) ?? []).flatMap((entry) =>
          (entry.tools ?? []).map((tool) => ({
            ...tool,
            categoryId: tool.categoryId ?? entry.category?.id,
          }))
        )
  const filtered = tools.filter((tool) => {
    if (!tool?.name) return false
    if (isHiddenToolSpaceToolName(tool.name)) return false
    if (categoryFilter.size === 0) return true
    return categoryFilter.has(tool.categoryId)
  })
  const toolNames = [...new Set(filtered.map((tool) => String(tool.name)))]

  return {
    scope: input.scope,
    categoryIds: input.categoryIds,
    total: toolNames.length,
    toolNames,
  }
}

export { runToolListNames, toolListNamesSchema }
