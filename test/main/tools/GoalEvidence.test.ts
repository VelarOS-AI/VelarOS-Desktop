import { expect, test } from 'bun:test'

import type { ChatContextEvidenceRecord } from '@velaros/core/types'

import {
  assertGoalStepHostEvidenceVerified,
  resolveGoalStepHostEvidence,
} from '../../../src/main/tools/collections/builtin/Goals'

test('unmatched goal step file evidence is recorded without blocking completion', () => {
  const result = resolveGoalStepHostEvidence({
    claims: [
      {
        kind: 'files',
        summary: 'ws_file_stat confirmed package.json exists',
        paths: ['package.json'],
      },
    ],
    evidenceLedger: [],
    runtimeEvidence: [],
  })

  expect(result.status).toBe('unverified')
  expect(result.receipts).toMatchObject([
    {
      kind: 'files',
      hostVerifiable: true,
      hostVerified: false,
    },
  ])
  expect(() => assertGoalStepHostEvidenceVerified(result)).not.toThrow()
})

test('failed observed command evidence still blocks goal step completion', () => {
  const failedCommand: ChatContextEvidenceRecord = {
    id: 'command-1',
    toolCallId: 'call-1',
    toolName: 'bash',
    kind: 'command-output',
    importance: 'pinned',
    lifecycle: 'pinned',
    createdAt: 1,
    summary: 'bun test test/main/tools/GoalEvidence.test.ts exited with exit 1',
    excerpt: 'bun test test/main/tools/GoalEvidence.test.ts\nexit 1',
    metadata: {
      status: 'exit 1',
    },
  }
  const result = resolveGoalStepHostEvidence({
    claims: [
      {
        kind: 'verification',
        summary: 'tests passed',
        command: 'bun test test/main/tools/GoalEvidence.test.ts',
      },
    ],
    evidenceLedger: [failedCommand],
    runtimeEvidence: [],
  })

  expect(result.status).toBe('unverified')
  expect(result.receipts[0]?.rejectionReason).toBe('command-failed')
  expect(() => assertGoalStepHostEvidenceVerified(result)).toThrow(
    /cites host-observed command evidence that was observed but did not pass/u
  )
})
