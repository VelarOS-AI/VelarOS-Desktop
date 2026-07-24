import { isBoolean } from '@velaros/core'
import type { SubAgentTypeId } from '@velaros/core/constants/subAgent'
import {
  getSubAgentTypeDescriptor,
  SubAgentBlockedToolCategories,
} from '@velaros/core/constants/subAgent'
import type { ToolCategoryId } from '@velaros/core/types'

function isReadonlySubAgentType(subagentType: SubAgentTypeId): boolean {
  return getSubAgentTypeDescriptor(subagentType).readonlyDefault
}

function resolveReadonlyMode(
  subagentType: SubAgentTypeId,
  override?: boolean
): boolean {
  if (isBoolean(override)) return override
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
