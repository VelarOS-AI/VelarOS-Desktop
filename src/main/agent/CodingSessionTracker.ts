import {
  CodingSessionTracker as RuntimeCodingSessionTracker,
  type CodingSessionMemoryCandidate,
} from '@velaros/agent-runtime'
import type { ChatPromptFeatureId, ToolCategoryId } from '@shared/types'
import { ToolCategoryToolNames } from '../tools/ToolCollections'
import {
  WorkspaceKernelExternalTouchCooldownMs,
  normalizeWorkspaceRelativePath,
} from '../workspace/domain/signals'

class CodingSessionTracker extends RuntimeCodingSessionTracker {
  constructor(
    initialCategories?: ToolCategoryId[],
    initialPromptFeatures?: ChatPromptFeatureId[],
    initialApprovedCategories?: ToolCategoryId[],
    freshAutoApprovedCategories?: ToolCategoryId[]
  ) {
    super(
      initialCategories,
      initialPromptFeatures,
      initialApprovedCategories,
      freshAutoApprovedCategories,
      {
        toolCategoryToolNames: ToolCategoryToolNames,
        workspaceKernelExternalTouchCooldownMs: WorkspaceKernelExternalTouchCooldownMs,
        normalizeWorkspaceRelativePath,
      }
    )
  }
}

export type { CodingSessionMemoryCandidate }
export { CodingSessionTracker }
