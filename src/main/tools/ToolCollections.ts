import type { ToolCategoryId } from '@shared/types'
import {
  browserTools,
  builtinTools,
  codeEditTools,
  knowledgeTools,
  memoryRecallTools,
  memoryTools,
  officeTools,
  richOutputTools,
  systemTools,
  widgetTools,
  workspaceEditTools,
  workspaceExecuteTools,
  workspaceInspectTools,
} from './ToolHelper'
import type { VelaTool } from './ToolTypes'

type AnyVelaTool = VelaTool<any>
type ToolCollection = Record<string, AnyVelaTool>

// This is the single source of truth for built-in tool membership.
// Role allow-lists, category lookups, and tool trackers derive from this map.
const ToolCollectionsByCategory = {
  general: {
    ...builtinTools,
    ...widgetTools,
    ...richOutputTools,
  },
  browser: browserTools,
  memory: {
    ...memoryTools,
    ...memoryRecallTools,
  },
  knowledge: knowledgeTools,
  office: officeTools,
  'system-control': systemTools,
  'workspace-inspect': workspaceInspectTools,
  'workspace-edit': {
    ...workspaceEditTools,
    ...codeEditTools,
  },
  'workspace-execute': workspaceExecuteTools,
} satisfies Record<ToolCategoryId, ToolCollection>

const ToolCategoryOverrides: Partial<Record<string, ToolCategoryId>> = {
  global_search: 'general',
}

function resolveToolCategoryId(
  toolName: string,
  fallbackCategoryId: ToolCategoryId
): ToolCategoryId {
  return ToolCategoryOverrides[toolName] ?? fallbackCategoryId
}

const ToolCategoryNameSets = Object.fromEntries(
  Object.keys(ToolCollectionsByCategory).map((categoryId) => [categoryId, new Set<string>()])
) as Record<ToolCategoryId, Set<string>>

Object.entries(ToolCollectionsByCategory).forEach(([categoryId, tools]) => {
  Object.keys(tools).forEach((toolName) => {
    ToolCategoryNameSets[resolveToolCategoryId(toolName, categoryId as ToolCategoryId)].add(
      toolName
    )
  })
})

const ToolCategoryToolNames = Object.fromEntries(
  Object.entries(ToolCategoryNameSets).map(([categoryId, toolNames]) => [
    categoryId,
    [...toolNames].sort(),
  ])
) as Record<ToolCategoryId, string[]>

const ToolCategoryByName = new Map<string, ToolCategoryId>()
Object.entries(ToolCategoryToolNames).forEach(([categoryId, toolNames]) => {
  toolNames.forEach((toolName) => {
    ToolCategoryByName.set(toolName, categoryId as ToolCategoryId)
  })
})

const AllToolCollections = Object.entries(ToolCollectionsByCategory).map(([categoryId, tools]) => ({
  categoryId: categoryId as ToolCategoryId,
  tools,
}))

function getToolCategoryId(toolName: string): ToolCategoryId {
  const categoryId = ToolCategoryByName.get(toolName)
  if (!categoryId) {
    throw new Error(`Missing tool category mapping for "${toolName}"`)
  }

  return categoryId
}

function getToolNamesForCategories(categories: ToolCategoryId[]): string[] {
  const toolNames = new Set<string>()

  categories.forEach((categoryId) => {
    ToolCategoryToolNames[categoryId].forEach((toolName) => {
      toolNames.add(toolName)
    })
  })

  return [...toolNames]
}

export {
  AllToolCollections,
  getToolCategoryId,
  getToolNamesForCategories,
  resolveToolCategoryId,
  ToolCategoryToolNames,
  ToolCollectionsByCategory,
}
