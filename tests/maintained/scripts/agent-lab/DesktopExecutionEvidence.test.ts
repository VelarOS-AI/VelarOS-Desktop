import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, test } from 'node:test'

import {
  readDesktopExecutionEvidence,
  readDesktopExecutionIssueSummary,
  readDesktopExecutionToolEvidence,
} from '../../../../src/devtools/agent-lab/DesktopExecutionEvidence'

const temporaryRoots: string[] = []

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

describe('Desktop execution evidence', () => {
  test('binds the latest native run terminal state to its concrete provider model', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-agent-lab-evidence-'))
    temporaryRoots.push(root)
    const spanRoot = join(root, 'execution-spans')
    await mkdir(spanRoot, { recursive: true })
    await writeFile(
      join(spanRoot, 'session-a.jsonl'),
      [
        { category: 'run', runId: 'old', status: 'ok', startedAt: 1, endedAt: 2 },
        { category: 'model', runId: 'old', provider: 'old-provider', model: 'old-model', endedAt: 2 },
        {
          category: 'model',
          runId: 'latest',
          provider: 'test-provider',
          model: 'concrete-model',
          errorCode: 'QUOTA_EXCEEDED',
          errorMessage: '模型服务额度已用尽，请补充额度或切换服务商后重试。',
          endedAt: 8,
        },
        { category: 'run', runId: 'latest', status: 'error', startedAt: 5, endedAt: 9 },
      ].map((value) => JSON.stringify(value)).join('\n'),
      'utf8'
    )

    assert.deepEqual(await readDesktopExecutionEvidence('session-a', root), {
      runId: 'latest',
      status: 'error',
      provider: 'test-provider',
      model: 'concrete-model',
      errorCode: 'QUOTA_EXCEEDED',
      errorMessage: '模型服务额度已用尽，请补充额度或切换服务商后重试。',
      startedAt: 5,
      endedAt: 9,
    })
  })

  test('keeps historical spans without structured errors readable', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-agent-lab-evidence-'))
    temporaryRoots.push(root)
    const spanRoot = join(root, 'execution-spans')
    await mkdir(spanRoot, { recursive: true })
    await writeFile(
      join(spanRoot, 'session-old.jsonl'),
      [
        { category: 'model', runId: 'run-old', provider: 'test-provider', model: 'auto', endedAt: 2 },
        { category: 'run', runId: 'run-old', status: 'ok', startedAt: 1, endedAt: 3 },
      ].map((value) => JSON.stringify(value)).join('\n'),
      'utf8'
    )

    assert.deepEqual(await readDesktopExecutionEvidence('session-old', root), {
      runId: 'run-old',
      status: 'ok',
      provider: 'test-provider',
      model: 'auto',
      errorCode: null,
      errorMessage: null,
      startedAt: 1,
      endedAt: 3,
    })
  })

  test('keeps failures from earlier native runs visible after a recovery run', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-agent-lab-evidence-'))
    temporaryRoots.push(root)
    const spanRoot = join(root, 'execution-spans')
    await mkdir(spanRoot, { recursive: true })
    await writeFile(
      join(spanRoot, 'session-recovery.jsonl'),
      [
        {
          category: 'model',
          runId: 'first',
          status: 'error',
          errorCode: 'MODEL_STREAM_STALLED',
        },
        { category: 'run', runId: 'first', status: 'error' },
        { category: 'model', runId: 'recovery', status: 'ok' },
        { category: 'model', runId: 'recovery', status: 'error', errorCode: 'RATE_LIMITED' },
        {
          category: 'tool',
          runId: 'recovery',
          toolCallId: 'tool-a',
          toolName: 'browser:files',
          status: 'ok',
        },
        {
          category: 'tool',
          runId: 'recovery',
          toolCallId: 'tool-b',
          toolName: 'browser:upload_file',
          status: 'error',
          errorCode: 'tool_execution_failed',
        },
        { category: 'run', runId: 'recovery', status: 'ok' },
      ].map((value) => JSON.stringify(value)).join('\n'),
      'utf8'
    )

    assert.deepEqual(await readDesktopExecutionIssueSummary('session-recovery', root), {
      nativeRuns: 2,
      nativeRunErrors: 1,
      modelRequests: 3,
      modelRequestErrors: 2,
      modelStreamStalls: 1,
      toolExecutions: 2,
      toolExecutionErrors: 1,
      errorCodes: {
        MODEL_STREAM_STALLED: 1,
        RATE_LIMITED: 1,
        tool_execution_failed: 1,
      },
    })
    assert.deepEqual(await readDesktopExecutionToolEvidence('session-recovery', root), [
      {
        id: 'recovery:tool-a',
        runId: 'recovery',
        toolCallId: 'tool-a',
        toolName: 'browser:files',
        status: 'ok',
        errorCode: null,
        startedAt: 0,
        endedAt: 0,
      },
      {
        id: 'recovery:tool-b',
        runId: 'recovery',
        toolCallId: 'tool-b',
        toolName: 'browser:upload_file',
        status: 'error',
        errorCode: 'tool_execution_failed',
        startedAt: 0,
        endedAt: 0,
      },
    ])
  })
})
