/**
 * @test-meta
 * title: Kernel Final Readiness
 * summary: 主进程 · 智能体：验证最终回答前的 host-observable readiness gate。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { evaluateKernelFinalReadiness } from '@velaros/agent-runtime'

test('evaluateKernelFinalReadiness no longer blocks on missing verification (only on failures)', () => {
  // 按用户决策：不再因「改了代码但没跑验证」阻止收尾——验证交给模型自己+提示词，收尾不催。
  const readiness = evaluateKernelFinalReadiness({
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

  assert.equal(readiness.allowed, true)
  assert.equal(readiness.audit.result, 'allowed')
})

test('evaluateKernelFinalReadiness allows sessions that only touched non-code assets', () => {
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
    evaluateKernelFinalReadiness({ snapshot: baseSnapshot }).audit.result,
    'allowed'
  )
})

test('evaluateKernelFinalReadiness blocks final answer when latest verification failed', () => {
  const readiness = evaluateKernelFinalReadiness({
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

test('evaluateKernelFinalReadiness still blocks when a verification failure is active', () => {
  // missing-verification 拦截移除后，仍有编辑但带活跃失败的场景直接走「验证失败」拦截。
  const readiness = evaluateKernelFinalReadiness({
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
        command: 'bun test src/test/app.test.ts',
        status: 'failed',
        issues: ['assertion failed'],
      },
      consecutiveVerificationFailures: 1,
    },
  })

  assert.equal(readiness.allowed, false)
  assert.equal(readiness.reason, 'failed-verification')
  assert.equal(readiness.audit.failedVerification, 1)
  assert.equal(readiness.audit.missingVerification, 0)
})
