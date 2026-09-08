import assert from 'node:assert/strict'
import { test } from 'node:test'

import { EngineExecutionCoordinator } from '@agent-engines/main/chat/EngineExecutionCoordinator'
import {
  EngineSessionLedger,
  type EngineTurnWalStore,
} from '@agent-engines/main/runtime/EngineSessionLedger'
import { EngineSessionService } from '@agent-engines/main/runtime/EngineSessionService'

class MemoryWal implements EngineTurnWalStore {
  private readonly lines = new Map<string, string[]>()
  async readLines(id: string) {
    return [...(this.lines.get(id) ?? [])]
  }
  async appendLine(id: string, line: string) {
    this.lines.set(id, [...(this.lines.get(id) ?? []), line.trim()])
  }
  async replaceLines(id: string, lines: readonly string[]) {
    this.lines.set(id, [...lines])
  }
  async remove(id: string) {
    this.lines.delete(id)
  }
}

void test('native approval identity survives pending lookup and rejects replies from another turn', async () => {
  const ledger = new EngineSessionLedger(new MemoryWal())
  await ledger.appendTurnStart({
    velarSessionId: 'task',
    engineId: 'codex',
    engineSessionId: 'native',
    turnSeq: 2,
    state: 'running',
    startedAt: 1,
    lastEventSeq: 1,
    deliveredTextChars: 0,
    pendingApprovals: [
      {
        approvalId: 'request-1',
        turnSeq: 2,
        kind: 'command-exec',
        title: { 'zh-CN': '运行 B', 'en-US': 'Run B' },
        detail: null,
        payload: {},
        requestedAt: 1,
      },
    ],
  })
  const coordinator = new EngineExecutionCoordinator(new EngineSessionService(ledger), () => true)
  const pending = await coordinator.pendingInteraction('task', 'confirmation')
  assert.equal(pending.interaction?.kind, 'confirmation')
  assert.equal(
    pending.interaction?.kind === 'confirmation' && pending.interaction.confirmationId,
    '2:request-1'
  )
  for (const confirmationId of [undefined, '1:request-1', '2:request-old']) {
    await assert.rejects(
      coordinator.resolveConfirmation({ sessionId: 'task', confirmationId, approved: true }),
      /确认卡片已过期/
    )
    assert.equal((await ledger.listPendingApprovals('task')).length, 1)
  }
})
