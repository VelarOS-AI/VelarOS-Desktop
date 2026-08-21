import {
  normalizeWorkspaceRelativePath,
  ProjectKernelExternalTouchCooldownMs,
} from '@mods/project/main/domain/signals'
import type { CapabilityValidationRunResult } from '@velaros-ai/agent'
import { CodingSessionTracker as RuntimeCodingSessionTracker } from '@velaros-ai/agent'
import type {
  ChatPromptFeatureId,
  RunProfileSelectionId,
  ThinkingDepth,
  ToolCategoryId,
  ToolSurfaceProfileId,
} from '@velaros-ai/agent/protocol'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import { ToolCategoryToolNames } from '../tools/ToolCollections'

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

/** 桌面端编码会话追踪器：在 Agent 基类之上注入桌面策略与工具分类映射。 */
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
        externalTouchCooldownMs: ProjectKernelExternalTouchCooldownMs,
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

  public override forkForSubAgent(): CodingSessionTracker {
    const child = super.forkForSubAgent()
    // 基类复制了全部会话状态；恢复 Desktop 原型以保留单参数验证端口。
    Object.setPrototypeOf(child, CodingSessionTracker.prototype)
    return child as CodingSessionTracker
  }
}

export { CodingSessionTracker }
