/* eslint-disable no-restricted-imports -- 独立测试进程没有 main 入口，需显式安装核心原型扩展。 */
import '@velaros/core/extensions'

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { PreparedTransaction } from '@velaros/workspace'

import { WorkspaceTransactionPreviewCache } from './PreviewCache'

function transaction(): PreparedTransaction {
  return {
    transactionId: 'transaction-1',
    status: 'prepared',
    patches: [
      {
        patchId: 'patch-a',
        strategyId: 'test',
        path: 'src/a.ts',
        oldContent: 'a-before',
        newContent: 'a-after',
        diff: '',
        changedLines: 1,
        risk: 'low',
      },
      {
        patchId: 'patch-b',
        strategyId: 'test',
        path: 'src/b.ts',
        oldContent: 'b-before',
        newContent: 'b-after',
        diff: '',
        changedLines: 1,
        risk: 'low',
      },
    ],
    changedFiles: ['src/a.ts', 'src/b.ts'],
    diff: '',
    changedLines: 2,
    risk: 'low',
    createdAt: 1,
    baseSnapshots: [],
  }
}

void describe('WorkspaceTransactionPreviewCache path state', () => {
  void it('marks one file without changing sibling snapshots in the same transaction', () => {
    const cache = new WorkspaceTransactionPreviewCache()
    cache.recordPrepared('/workspace/project', transaction(), 'session-1')

    cache.markPathRolledBack('transaction-1', 'src/b.ts')

    const rolledBackEntry = cache.get('transaction-1')
    assert.equal(rolledBackEntry?.previews[0]?.rolledBack, false)
    assert.equal(rolledBackEntry?.previews[1]?.rolledBack, true)
    assert.equal(rolledBackEntry?.preview.rolledBack, false)

    cache.markPathApplied('transaction-1', 'src/b.ts')
    cache.markPathRolledBack('transaction-1', 'src/a.ts')

    const reappliedEntry = cache.get('transaction-1')
    assert.equal(reappliedEntry?.previews[0]?.rolledBack, true)
    assert.equal(reappliedEntry?.previews[1]?.rolledBack, false)
    assert.equal(reappliedEntry?.preview.rolledBack, true)
  })
})
