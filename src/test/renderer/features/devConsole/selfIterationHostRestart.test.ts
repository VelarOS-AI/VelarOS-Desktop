import assert from 'node:assert/strict'
import { test } from 'bun:test'
import type { SelfIterationPromotionResult } from '../../../../shared/types'
import {
  createSelfIterationHostRestartRequest,
  getSelfIterationHostRestartChangedFiles,
} from '../../../../renderer/src/features/devConsole/selfIteration/selfIterationHostRestart'

function createPromotion(changedFiles: string[]): SelfIterationPromotionResult {
  return {
    sourceRoot: '/repo',
    targetRoot: '/repo.self-iteration-worktrees/branch',
    branchName: 'self-iteration/run1234',
    sourceBranch: 'main',
    commitSha: 'abc123',
    changedFiles,
    mergeOutput: 'Fast-forward',
    promotedAt: 1,
  }
}

test('getSelfIterationHostRestartChangedFiles detects main-process restart files', () => {
  assert.deepEqual(
    getSelfIterationHostRestartChangedFiles([
      'src/main/agent/prompts/BuiltInPromptCatalog.ts',
      './src/preload/index.ts',
      'src/renderer/src/features/devConsole/DevConsolePage.tsx',
      'docs/self-iteration-workbench.md',
      'package.json',
    ]),
    ['src/main/agent/prompts/BuiltInPromptCatalog.ts', 'src/preload/index.ts', 'package.json']
  )
})

test('createSelfIterationHostRestartRequest returns null for renderer-only promotion', () => {
  assert.equal(
    createSelfIterationHostRestartRequest({
      sessionId: 'session-1',
      runId: 'run-1',
      promotion: createPromotion(['src/renderer/src/App.tsx']),
      modelRequiresRestart: false,
    }),
    null
  )
})

test('createSelfIterationHostRestartRequest honors model restart intent', () => {
  const request = createSelfIterationHostRestartRequest({
    sessionId: 'session-1',
    runId: 'run-1',
    promotion: createPromotion(['docs/self-iteration-workbench.md']),
    modelRequiresRestart: true,
    modelRestartReason: 'prompt runtime changed',
    now: 123,
  })

  assert.equal(request?.sessionId, 'session-1')
  assert.equal(request?.runId, 'run-1')
  assert.equal(request?.reason, 'prompt runtime changed')
  assert.deepEqual(request?.changedFiles, [])
  assert.equal(request?.requestedAt, 123)
})
