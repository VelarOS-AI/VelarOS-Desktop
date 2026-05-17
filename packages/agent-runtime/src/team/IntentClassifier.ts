import type { ModelMessage } from 'ai'

import type { IntentEnvelope } from '@velaros/core/types'

import {
  type IntentEvidence,
  IntentEvidenceBuilder,
  type IntentScores,
  type IntentSignalCategory,
} from './IntentEvidence'
import { IntentTextExtractor } from './IntentText'

interface ClassifyIntentOptions {
  /** 当前会话是否有工作区；会影响 coding-task 置信度和路由。 */
  hasWorkspaceRoot: boolean
}

/**
 * Team 意图分类器。
 *
 * 根据最新用户文本和工作区上下文，给 TeamPlanBuilder 输出一个 IntentEnvelope：
 * workflow 类型、风险等级、是否需要浏览器/工作区、是否需要审批等。
 */
class IntentClassifier {
  constructor(
    /** 负责从文本中提取关键词/模式并打分。 */
    private readonly evidenceBuilder = new IntentEvidenceBuilder(),
    /** 从 ModelMessage 历史里提取最新用户文本。 */
    private readonly textExtractor = new IntentTextExtractor()
  ) {}

  /** 分类团队执行意图。 */
  public classify(messages: ModelMessage[], options: ClassifyIntentOptions): IntentEnvelope {
    const latestUserText = this.extractLatestUserText(messages).toLowerCase()
    const evidence = this.evidenceBuilder.build(latestUserText, options.hasWorkspaceRoot)
    const workflowType = this.resolveWorkflowType(evidence, options)

    return {
      workflowType,
      riskLevel: evidence.highRisk ? 'high' : workflowType === 'chat' ? 'low' : 'medium',
      needsWorkspace: workflowType !== 'chat' || options.hasWorkspaceRoot,
      needsBrowser: evidence.needsBrowser,
      expectedArtifact: this.resolveExpectedArtifact(workflowType),
      requiresApproval: evidence.requiresApproval,
      confidence: this.resolveConfidence(workflowType, evidence, options.hasWorkspaceRoot),
    }
  }

  /** 提取最新用户文本，给计划节点当 taskSummary。 */
  public extractLatestUserText(messages: ModelMessage[]): string {
    return this.textExtractor.extractLatestUserText(messages)
  }

  /** 根据证据分数和显式模式选择 workflow。 */
  private resolveWorkflowType(
    evidence: IntentEvidence,
    options: ClassifyIntentOptions
  ): IntentEnvelope['workflowType'] {
    // Office 产物优先走 system-task，避免误判成 coding。
    if (evidence.needsOfficeArtifact) {
      return 'system-task'
    }

    if (evidence.browserWorkspaceComparison) {
      // 浏览器和工作区对比往往需要先收集多源上下文，再综合判断。
      return 'architecture-task'
    }

    if (evidence.explicitCoding && evidence.scores.coding >= evidence.scores.architecture) {
      return 'coding-task'
    }

    if (evidence.explicitArchitecture && evidence.scores.architecture >= evidence.scores.coding) {
      return 'architecture-task'
    }

    if (evidence.explicitSystem && evidence.scores.system >= evidence.scores.coding + 0.8) {
      return 'system-task'
    }

    if (evidence.highRisk && evidence.scores.system > 0) {
      return 'system-task'
    }

    const ranked = this.rankScores(evidence.scores)
    const top = ranked[0]
    const runnerUp = ranked[1]
    if (!top || top.score < 1.5) {
      // 没有足够强信号时保持 chat，避免 team 过度拆解轻量对话。
      return 'chat'
    }

    if (top.category === 'architecture' && top.score >= evidence.scores.coding + 0.5) {
      return 'architecture-task'
    }

    if (
      top.category === 'coding' &&
      (options.hasWorkspaceRoot || top.score >= 3 || top.score >= runnerUp.score + 0.8)
    ) {
      return 'coding-task'
    }

    if (top.category === 'system' && top.score >= 2.5) {
      return 'system-task'
    }

    return 'chat'
  }

  /** workflow 到预期产物类型的映射。 */
  private resolveExpectedArtifact(
    workflowType: IntentEnvelope['workflowType']
  ): IntentEnvelope['expectedArtifact'] {
    switch (workflowType) {
      case 'architecture-task':
        return 'plan'
      case 'coding-task':
        return 'code-change'
      case 'system-task':
        return 'task-result'
      case 'chat':
        return 'conversation'
    }
  }

  /** 生成分类置信度。 */
  private resolveConfidence(
    workflowType: IntentEnvelope['workflowType'],
    evidence: IntentEvidence,
    hasWorkspaceRoot: boolean
  ): number {
    const ranked = this.rankScores(evidence.scores)
    const top = ranked[0]?.score ?? 0
    const runnerUp = ranked[1]?.score ?? 0
    const margin = Math.max(0, top - runnerUp)
    const explicitBoost =
      evidence.explicitArchitecture || evidence.explicitCoding || evidence.explicitSystem ? 0.08 : 0

    if (workflowType === 'chat') {
      return evidence.needsBrowser ? 0.68 : hasWorkspaceRoot ? 0.56 : 0.74
    }

    const base =
      workflowType === 'architecture-task'
        ? 0.62
        : workflowType === 'coding-task'
          ? 0.6 + (hasWorkspaceRoot ? 0.06 : 0)
          : 0.58

    return this.clamp(base + top * 0.035 + margin * 0.04 + explicitBoost, 0.55, 0.95)
  }

  /** 按分数降序排列意图类别。 */
  private rankScores(
    scores: IntentScores
  ): Array<{ category: IntentSignalCategory; score: number }> {
    return (Object.entries(scores) as Array<[IntentSignalCategory, number]>)
      .map(([category, score]) => ({ category, score }))
      .sort((left, right) => right.score - left.score)
  }

  /** 限制置信度区间。 */
  private clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value))
  }
}

export { IntentClassifier }
export { IntentClassifier as TeamIntentClassifier }
