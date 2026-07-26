import type {
  CapabilityValidationRunResult,
  CodingSessionSnapshot,
} from '@velaros-ai/agent-runtime'
import { CodingSessionTracker as RuntimeCodingSessionTracker } from '@velaros-ai/agent-runtime'
import type {
  ChatPromptFeatureId,
  RunProfileSelectionId,
  ThinkingDepth,
  ToolCategoryId,
  ToolSurfaceProfileId,
} from '@velaros-ai/core/types'
import type { WorkspaceToolCodingSessionApi } from '@velaros-ai/workspace/agent'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import { ToolCategoryToolNames } from '../tools/ToolCollections'
import {
  normalizeWorkspaceRelativePath,
  WorkspaceKernelExternalTouchCooldownMs,
} from '../workspace/domain/signals'

import { DesktopPromptFeaturePolicy } from './PromptFeaturePolicy'

interface DesktopCodingSessionTrackerOptions {
  thinkingDepth?: ThinkingDepth
  allowedToolCategories?: ToolCategoryId[]
  toolSurfaceProfile?: ToolSurfaceProfileId
  runProfile?: RunProfileSelectionId
  activeToolCategories?: ToolCategoryId[]
  toolNameLeaseTurns?: number
  maxTurnPlanningSnapshots?: number
  deniedToolCategories?: readonly ToolCategoryId[]
  activeWorkspaceSpace?: WorkspaceSpaceKind
}

/** 桌面端编码会话追踪器：在 agent-runtime 基类之上注入桌面策略与工具分类映射。 */
class CodingSessionTracker extends RuntimeCodingSessionTracker {
  constructor(
    initialCategories?: ToolCategoryId[],
    initialPromptFeatures?: ChatPromptFeatureId[],
    initialApprovedCategories?: ToolCategoryId[],
    freshAutoApprovedCategories?: ToolCategoryId[],
    options: DesktopCodingSessionTrackerOptions = {}
  ) {
    super(
      initialCategories,
      initialPromptFeatures,
      initialApprovedCategories,
      freshAutoApprovedCategories,
      {
        thinkingDepth: options.thinkingDepth,
        allowedToolCategories: options.allowedToolCategories,
        toolSurfaceProfile: options.toolSurfaceProfile,
        runProfile: options.runProfile,
        activeToolCategories: options.activeToolCategories,
        toolNameLeaseTurns: options.toolNameLeaseTurns,
        maxTurnPlanningSnapshots: options.maxTurnPlanningSnapshots,
        deniedToolCategories: options.deniedToolCategories,
        activeCapabilityScope: options.activeWorkspaceSpace,
        // 桌面特有：提示词特性 ↔ 工具分类映射、内核外部触达冷却、路径归一化。
        promptFeaturePolicy: DesktopPromptFeaturePolicy,
        toolCategoryToolNames: ToolCategoryToolNames,
        externalTouchCooldownMs: WorkspaceKernelExternalTouchCooldownMs,
        normalizeResourceId: normalizeWorkspaceRelativePath,
      }
    )
  }

  public recordVerificationPlanResult(result: CapabilityValidationRunResult): void
  public recordVerificationPlanResult(toolName: string, result: CapabilityValidationRunResult): void
  public override recordVerificationPlanResult(
    toolNameOrResult: string | CapabilityValidationRunResult,
    result?: CapabilityValidationRunResult
  ): void {
    if (typeof toolNameOrResult === 'string' && result) {
      super.recordVerificationPlanResult(toolNameOrResult, result)
      return
    }
    super.recordVerificationPlanResult(
      'run_verification_plan',
      toolNameOrResult as CapabilityValidationRunResult
    )
  }

  public override getSnapshot(): CodingSessionSnapshot &
    ReturnType<WorkspaceToolCodingSessionApi['getSnapshot']> {
    const snapshot = super.getSnapshot()
    return {
      ...snapshot,
      hasWorkspaceEdits: snapshot.hasCapabilityMutations,
      hasWorkspaceInspection: snapshot.hasCapabilityInspection,
    }
  }

  public override forkForSubAgent(): CodingSessionTracker {
    const child = super.forkForSubAgent()
    // 基类复制了全部会话状态；恢复 Desktop 原型以保留单参数验证端口和 Workspace 快照别名。
    Object.setPrototypeOf(child, CodingSessionTracker.prototype)
    return child as CodingSessionTracker
  }
}

export { CodingSessionTracker }
