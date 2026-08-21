import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import {
  type CampaignAttemptRecord,
  isMatchingCampaignAttempt,
  promptDigest,
  readCampaignAttempt,
  transcriptContainsPromptDigest,
  writeCampaignAttempt,
} from '../../../../src/devtools/agent-lab/AttemptRecovery'

const Identity = Object.freeze({
  taskId: 'system-001',
  taskDigest: 'task-digest',
  runtimeDigest: 'runtime-digest',
})

function attemptRecord(): CampaignAttemptRecord {
  return {
    schema: 'velaros/agent-lab-attempt@3',
    ...Identity,
    generation: 1,
    memberSessionId: 'session-1',
    workspaceRoot: '/tmp/owned-workspace',
    state: 'sent',
    promptDigest: promptDigest('exact projected prompt'),
    observationBaseline: { blockIds: ['before-block'], toolCallIds: ['before-call'] },
    dispatchedAt: 100,
    updatedAt: 123,
  }
}

void describe('Desktop Agent Lab attempt recovery', () => {
  void test('binds recovery to the exact task, runtime, session, and workspace', () => {
    const record = attemptRecord()
    assert.equal(
      isMatchingCampaignAttempt(record, Identity, 'session-1', '/tmp/owned-workspace'),
      true
    )
    assert.equal(
      isMatchingCampaignAttempt(
        record,
        { ...Identity, runtimeDigest: 'changed' },
        'session-1',
        '/tmp/owned-workspace'
      ),
      false
    )
    assert.equal(
      isMatchingCampaignAttempt(record, Identity, 'session-2', '/tmp/owned-workspace'),
      false
    )
    assert.equal(
      isMatchingCampaignAttempt(record, Identity, 'session-1', '/tmp/other-workspace'),
      false
    )
  })

  void test('recognizes only an exact user prompt, never assistant text', () => {
    const expected = promptDigest('exact projected prompt')
    assert.equal(
      transcriptContainsPromptDigest(
        {
          messages: [
            {
              role: 'assistant',
              timestamp: 1,
              blocks: [{ type: 'text', text: 'exact projected prompt' }],
            },
            { role: 'user', timestamp: 2, blocks: [{ type: 'text', text: 'different prompt' }] },
          ],
        },
        expected
      ),
      false
    )
    assert.equal(
      transcriptContainsPromptDigest(
        {
          messages: [
            {
              role: 'user',
              timestamp: 3,
              blocks: [
                { kind: 'text', text: 'exact projected ' },
                { type: 'image', data: 'ignored' },
                { type: 'text', text: 'prompt' },
              ],
            },
          ],
        },
        expected
      ),
      true
    )
  })

  void test('persists a complete record with an atomic replacement', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'velaros-attempt-recovery-'))
    const path = join(directory, 'nested', 'attempt.json')
    try {
      const first = attemptRecord()
      await writeCampaignAttempt(path, first)
      assert.deepEqual(await readCampaignAttempt(path), first)

      const settled: CampaignAttemptRecord = { ...first, state: 'settled', updatedAt: 456 }
      await writeCampaignAttempt(path, settled)
      assert.deepEqual(await readCampaignAttempt(path), settled)
      assert.equal((await readFile(path, 'utf8')).endsWith('\n'), true)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
