import type { SubAgentTypeId } from '@velaros/core/constants/subAgent'
import { SubAgentBlockedToolCategories } from '@velaros/core/constants/subAgent'
import type { ToolCategoryId } from '@velaros/core/types'

import { resolveSubAgentTypeDefinition } from './SubAgentTypeRegistry'

function isReadonlySubAgentType(subagentType: SubAgentTypeId): boolean {
  return resolveSubAgentTypeDefinition(subagentType).readonlyDefault
}

function resolveReadonlyMode(
  subagentType: SubAgentTypeId,
  override?: boolean
): boolean {
  if (typeof override === 'boolean') return override
  return isReadonlySubAgentType(subagentType)
}

const ReadonlyBlockedToolCategories: readonly ToolCategoryId[] = [
  'workspace-edit',
  'memory',
  ...SubAgentBlockedToolCategories,
]

function isBlockedInReadonlyMode(categoryId: ToolCategoryId): boolean {
  return ReadonlyBlockedToolCategories.includes(categoryId)
}

export {
  isBlockedInReadonlyMode,
  isReadonlySubAgentType,
  ReadonlyBlockedToolCategories,
  resolveReadonlyMode,
}
