/**
 * @test-meta
 * title: Kernel Final Readiness
 * summary: 主进程 · 智能体：验证最终回答前的 host-observable readiness gate。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { evaluateKernelFinalReadiness } from '@velaros/agent-runtime'

test('evaluateKernelFinalReadiness blocks final answer when code edits still need verification', () => {
  const readiness = evaluateKernelFinalReadiness({
    autoVerificationMode: 'standard',
    snapshot: {
      modifiedPaths: ['src/main/chat/Service.ts'],
      hasWorkspaceEdits: true,
      hasWorkspaceInspection: true,
      needsChangeInspection: false,
      needsVerificationCommand: true,
      reminderIssuedForCurrentEdits: false,
      verificationReminderIssuedForCurrentEdits: false,
      latestVerificationStatus: null,
      activeVerificationFailure: null,
      consecutiveVerificationFailures: 0,
    },
  })

  assert.equal(readiness.allowed, false)
  assert.equal(readiness.reason, 'missing-verification')
  assert.match(readiness.followupMessage ?? '', /Host final-answer readiness check failed/)
  assert.equal(readiness.audit.result, 'blocked')
  assert.equal(readiness.audit.recovered, false)
  assert.equal(readiness.audit.missingVerification, 1)
})

test('evaluateKernelFinalReadiness allows non-code assets and verification-off sessions', () => {
  const baseSnapshot = {
    modifiedPaths: ['docs/logo.png'],
    hasWorkspaceEdits: true,
    hasWorkspaceInspection: true,
    needsChangeInspection: false,
    needsVerificationCommand: true,
    reminderIssuedForCurrentEdits: false,
    verificationReminderIssuedForCurrentEdits: false,
    latestVerificationStatus: null,
    activeVerificationFailure: null,
    consecutiveVerificationFailures: 0,
  }

  assert.equal(
    evaluateKernelFinalReadiness({
      autoVerificationMode: 'standard',
      snapshot: baseSnapshot,
    }).audit.result,
    'allowed'
  )
  assert.equal(
    evaluateKernelFinalReadiness({
      autoVerificationMode: 'off',
      snapshot: {
        ...baseSnapshot,
        modifiedPaths: ['src/main/chat/Service.ts'],
      },
    }).audit.result,
    'allowed'
  )
})

test('evaluateKernelFinalReadiness blocks final answer when latest verification failed', () => {
  const readiness = evaluateKernelFinalReadiness({
    autoVerificationMode: 'quick',
    snapshot: {
      modifiedPaths: ['packages/agent-runtime/src/kernel/policy.ts'],
      hasWorkspaceEdits: true,
      hasWorkspaceInspection: true,
      needsChangeInspection: false,
      needsVerificationCommand: false,
      reminderIssuedForCurrentEdits: false,
      verificationReminderIssuedForCurrentEdits: false,
      latestVerificationStatus: 'failed',
      activeVerificationFailure: {
        command: 'bun test src/test/main/agent/KernelPolicy.test.ts',
        status: 'failed',
        issues: ['expected true but got false'],
      },
      consecutiveVerificationFailures: 1,
    },
  })

  assert.equal(readiness.allowed, false)
  assert.equal(readiness.reason, 'failed-verification')
  assert.match(readiness.followupMessage ?? '', /bun test src\/test\/main\/agent\/KernelPolicy.test.ts/)
  assert.equal(readiness.audit.result, 'blocked')
  assert.equal(readiness.audit.failedVerification, 1)
})

test('evaluateKernelFinalReadiness treats stale failed verification as missing verification after new edits', () => {
  const readiness = evaluateKernelFinalReadiness({
    autoVerificationMode: 'standard',
    snapshot: {
      modifiedPaths: ['src/main/chat/Service.ts'],
      hasWorkspaceEdits: true,
      hasWorkspaceInspection: true,
      needsChangeInspection: false,
      needsVerificationCommand: true,
      reminderIssuedForCurrentEdits: false,
      verificationReminderIssuedForCurrentEdits: false,
      latestVerificationStatus: 'failed',
      activeVerificationFailure: {
        command: 'bun test src/test/old.test.ts',
        status: 'failed',
        issues: ['old failure before newer edits'],
      },
      consecutiveVerificationFailures: 1,
    },
  })

  assert.equal(readiness.allowed, false)
  assert.equal(readiness.reason, 'missing-verification')
  assert.match(readiness.followupMessage ?? '', /still missing verification/)
  assert.doesNotMatch(readiness.followupMessage ?? '', /old\.test\.ts/)
  assert.equal(readiness.audit.missingVerification, 1)
  assert.equal(readiness.audit.failedVerification, 0)
})
