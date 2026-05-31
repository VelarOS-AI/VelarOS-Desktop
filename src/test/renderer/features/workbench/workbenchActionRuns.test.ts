/**
 * @test-meta
 * title: 操作
 * summary: 渲染层 · 功能：验证操作的核心行为与回归场景。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  createWorkbenchActionRun,
  markWorkbenchActionRunDispatched,
  markWorkbenchActionRunFinished,
  readWorkbenchActionRuns,
} from '../../../../renderer/src/features/workbench/models/actions/workbenchActionRuns'

class MemoryLocalStorage {
  private readonly values = new Map<string, string>()

  public getItem(key: string): Nullable<string> {
    return this.values.get(key) ?? null
  }

  public setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

const storageKey = 'velaros.workbench.action-runs.v1'

function storage(): Storage {
  return new MemoryLocalStorage() as any
}

test('workbench action runs persist recent project-scoped records', () => {
  const localStorage = storage()
  const run = createWorkbenchActionRun(
    {
      projectId: 'project-a',
      actionId: 'implementation-pass',
      targetPath: 'src/App.tsx',
      command: 'bun run check',
      prompt: 'Continue implementation from the workbench context',
    },
    localStorage
  )

  assert.equal(run.status, 'drafted')
  assert.equal(run.command, 'bun run check')
  assert.equal(run.sessionId, null)
  assert.equal(run.completedAt, null)
  assert.equal(run.resultDetails, null)
  assert.deepEqual(run.changedFiles, [])
  assert.equal(run.verificationEvidence, null)
  assert.deepEqual(
    readWorkbenchActionRuns('project-a', localStorage).map((item) => item.id),
    [run.id]
  )
  assert.deepEqual(readWorkbenchActionRuns('project-b', localStorage), [])
})

test('workbench action runs mark dispatched records without disturbing other projects', () => {
  const localStorage = storage()
  const run = createWorkbenchActionRun(
    {
      projectId: 'project-a',
      actionId: 'verification',
      targetPath: null,
      prompt: 'Run verification',
    },
    localStorage
  )
  createWorkbenchActionRun(
    {
      projectId: 'project-b',
      actionId: 'project-review',
      targetPath: null,
      prompt: 'Review project',
    },
    localStorage
  )

  const dispatched = markWorkbenchActionRunDispatched(run.id, 'session-a', localStorage)
  const projectRuns = readWorkbenchActionRuns('project-a', localStorage)

  assert.equal(dispatched?.status, 'dispatched')
  assert.equal(dispatched?.sessionId, 'session-a')
  assert.equal(projectRuns[0]?.status, 'dispatched')
  assert.equal(readWorkbenchActionRuns('project-b', localStorage)[0]?.status, 'drafted')
})

test('workbench action runs capture terminal chat result summaries', () => {
  const localStorage = storage()
  const run = createWorkbenchActionRun(
    {
      projectId: 'project-a',
      actionId: 'implementation-pass',
      targetPath: 'src/App.tsx',
      prompt: 'Continue implementation',
    },
    localStorage
  )

  markWorkbenchActionRunDispatched(run.id, 'session-a', localStorage)
  const finished = markWorkbenchActionRunFinished(
    run.id,
    {
      status: 'completed',
      resultStatus: 'completed',
      resultSummary: 'Implemented the next workbench loop and verified it.',
      resultDetails: 'Implemented the next workbench loop.\n\nVerification passed.',
      changedFiles: ['src/App.tsx', 'src/App.tsx', ' src/main.ts '],
      verificationEvidence: {
        command: 'bun run check',
        success: true,
        exitCode: 0,
        summary: '524 tests passed',
      },
    },
    localStorage
  )

  assert.equal(finished?.status, 'completed')
  assert.equal(finished?.sessionId, 'session-a')
  assert.equal(finished?.resultStatus, 'completed')
  assert.equal(finished?.resultSummary, 'Implemented the next workbench loop and verified it.')
  assert.equal(
    finished?.resultDetails,
    'Implemented the next workbench loop.\n\nVerification passed.'
  )
  assert.deepEqual(finished?.changedFiles, ['src/App.tsx', 'src/main.ts'])
  assert.deepEqual(finished?.verificationEvidence, {
    command: 'bun run check',
    success: true,
    exitCode: 0,
    summary: '524 tests passed',
  })
  assert.equal(readWorkbenchActionRuns('project-a', localStorage)[0]?.status, 'completed')
})

test('workbench action runs normalize older records with missing result fields', () => {
  const localStorage = storage()
  localStorage.setItem(
    storageKey,
    JSON.stringify({
      'project-a': [
        {
          id: 'old-run',
          projectId: 'project-a',
          actionId: 'verification',
          targetPath: null,
          command: null,
          promptPreview: 'Run verification',
          status: 'dispatched',
          createdAt: 1,
          updatedAt: 2,
          dispatchedAt: 2,
        },
      ],
    })
  )

  const run = readWorkbenchActionRuns('project-a', localStorage)[0]

  assert.equal(run?.id, 'old-run')
  assert.equal(run?.sessionId, null)
  assert.equal(run?.completedAt, null)
  assert.equal(run?.resultStatus, null)
  assert.equal(run?.resultSummary, null)
  assert.equal(run?.resultDetails, null)
  assert.deepEqual(run?.changedFiles, [])
  assert.equal(run?.verificationEvidence, null)
})
