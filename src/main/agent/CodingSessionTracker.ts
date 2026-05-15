import {
  type CodingSessionMemoryCandidate,
  CodingSessionTracker as RuntimeCodingSessionTracker,
} from '@velaros/agent-runtime'

import type { ChatPromptFeatureId, ToolCategoryId } from '@shared/types'

import { ToolCategoryToolNames } from '../tools/ToolCollections'
import {
  normalizeWorkspaceRelativePath,
  WorkspaceKernelExternalTouchCooldownMs,
} from '../workspace/domain/signals'

import { DesktopPromptFeaturePolicy } from './PromptFeaturePolicy'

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
        promptFeaturePolicy: DesktopPromptFeaturePolicy,
        toolCategoryToolNames: ToolCategoryToolNames,
        workspaceKernelExternalTouchCooldownMs: WorkspaceKernelExternalTouchCooldownMs,
        normalizeWorkspaceRelativePath,
      }
    )
  }
}

export type { CodingSessionMemoryCandidate }
export { CodingSessionTracker }
