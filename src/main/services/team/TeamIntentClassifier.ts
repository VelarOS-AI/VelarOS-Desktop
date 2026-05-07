import type { ModelMessage } from 'ai'
import type { IntentEnvelope } from '@shared/types'
import {
  TeamIntentEvidenceBuilder,
  type IntentEvidence,
  type IntentScores,
  type IntentSignalCategory,
} from './TeamIntentEvidenceBuilder'
import { TeamIntentMessageTextExtractor } from './TeamIntentMessageTextExtractor'

interface ClassifyIntentOptions {
  hasWorkspaceRoot: boolean
}

class TeamIntentClassifier {
  constructor(
    private readonly evidenceBuilder = new TeamIntentEvidenceBuilder(),
    private readonly textExtractor = new TeamIntentMessageTextExtractor()
  ) {}

  classify(messages: ModelMessage[], options: ClassifyIntentOptions): IntentEnvelope {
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

  extractLatestUserText(messages: ModelMessage[]): string {
    return this.textExtractor.extractLatestUserText(messages)
  }

  private resolveWorkflowType(
    evidence: IntentEvidence,
    options: ClassifyIntentOptions
  ): IntentEnvelope['workflowType'] {
    if (evidence.needsOfficeArtifact) {
      return 'system-task'
    }

    if (evidence.browserWorkspaceComparison) {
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

  private rankScores(scores: IntentScores): Array<{ category: IntentSignalCategory; score: number }> {
    return (Object.entries(scores) as Array<[IntentSignalCategory, number]>)
      .map(([category, score]) => ({ category, score }))
      .sort((left, right) => right.score - left.score)
  }

  private clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value))
  }
}

export { TeamIntentClassifier }
