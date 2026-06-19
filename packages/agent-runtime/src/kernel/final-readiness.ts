import type { AutoVerificationMode } from '@velaros/core/types'

import {
  hasVerificationRelevantModifiedPaths,
  isVerificationRelevantPath,
} from '../coding/paths'
import type { CodingSessionSnapshot } from '../reminders'

export type KernelFinalReadinessReason = 'missing-verification' | 'failed-verification'
export type KernelFinalReadinessAuditResult = 'allowed' | 'blocked' | 'errored'

export interface KernelFinalReadinessAudit {
  result: KernelFinalReadinessAuditResult
  recovered: boolean
  missingVerification: number
  failedVerification: number
  verificationRelevantPaths: number
}

export interface KernelFinalReadinessResult {
  allowed: boolean
  reason: Nullable<KernelFinalReadinessReason>
  followupMessage: Nullable<string>
  audit: KernelFinalReadinessAudit
}

export interface EvaluateKernelFinalReadinessInput {
  autoVerificationMode: AutoVerificationMode
  snapshot?: LooseOptional<CodingSessionSnapshot>
}

function buildBaseAudit(snapshot?: LooseOptional<CodingSessionSnapshot>): KernelFinalReadinessAudit {
  const verificationRelevantPaths =
    snapshot?.modifiedPaths.filter(isVerificationRelevantPath).length ?? 0
  return {
    result: 'allowed',
    recovered: false,
    missingVerification: 0,
    failedVerification: 0,
    verificationRelevantPaths,
  }
}

function allowFinalReadiness(audit: KernelFinalReadinessAudit): KernelFinalReadinessResult {
  return {
    allowed: true,
    reason: null,
    followupMessage: null,
    audit: {
      ...audit,
      result: 'allowed',
    },
  }
}

function blockFinalReadiness(
  audit: KernelFinalReadinessAudit,
  reason: KernelFinalReadinessReason,
  followupMessage: string
): KernelFinalReadinessResult {
  return {
    allowed: false,
    reason,
    followupMessage,
    audit: {
      ...audit,
      result: 'blocked',
    },
  }
}

function buildMissingVerificationMessage(snapshot: CodingSessionSnapshot): string {
  const paths = snapshot.modifiedPaths.slice(0, 8).join(', ')
  return [
    'Host final-answer readiness check failed: code changes are still missing verification.',
    `Changed paths: ${paths || '(unknown)'}`,
    'Run a targeted verification command or explain why verification is intentionally skipped before finalizing.',
  ].join('\n')
}

function buildFailedVerificationMessage(snapshot: CodingSessionSnapshot): string {
  const failure = snapshot.activeVerificationFailure
  const issues = failure?.issues.slice(0, 5).map((issue) => `- ${issue}`).join('\n')
  return [
    'Host final-answer readiness check failed: the latest verification is still failing.',
    `Command: ${failure?.command ?? '(unknown verification command)'}`,
    issues ? `Issues:\n${issues}` : null,
    'Fix the failure or ask the user before finalizing.',
  ]
    .filter(isPresent)
    .join('\n')
}

function evaluateKernelFinalReadiness(
  input: EvaluateKernelFinalReadinessInput
): KernelFinalReadinessResult {
  const snapshot = input.snapshot
  const audit = buildBaseAudit(snapshot)
  if (!snapshot || input.autoVerificationMode === 'off') return allowFinalReadiness(audit)

  const relevant = hasVerificationRelevantModifiedPaths(snapshot.modifiedPaths)
  if (!snapshot.hasWorkspaceEdits || !relevant) return allowFinalReadiness(audit)

  if (snapshot.activeVerificationFailure || snapshot.latestVerificationStatus === 'failed') {
    audit.failedVerification = 1
    return blockFinalReadiness(
      audit,
      'failed-verification',
      buildFailedVerificationMessage(snapshot)
    )
  }

  if (snapshot.needsVerificationCommand) {
    audit.missingVerification = 1
    return blockFinalReadiness(
      audit,
      'missing-verification',
      buildMissingVerificationMessage(snapshot)
    )
  }

  return allowFinalReadiness(audit)
}

export { evaluateKernelFinalReadiness }
