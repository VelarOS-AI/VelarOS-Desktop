import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createMemoryStore } from '@velaros-ai/velaros/memory'
import { ConversationReviews } from '../../../../../src/main/application/runtime/ConversationReviews'
import { activeMemoryScope } from '../../../../../src/main/application/services/MemoryBinding'

void test('撤销自动修订恢复原文，旧卡片不能删掉新版本', async () => {
  const root = await mkdtemp(join(tmpdir(), 'review-memory-'))
  try {
    const target = activeMemoryScope(createMemoryStore({ root }).scope('test', 'user'))
    const contextId = crypto.randomUUID()
    const open = () =>
      new ConversationReviews(async () => ({
        directory: root,
        contexts: new Set([contextId]),
        assertCurrent: () => {},
        allowSkill: () => false,
        memory: async () => target,
        settleSkill: async () => {},
      }))
    let board = open()
    const signal = new AbortController().signal
    const id = 'auto-rule-weekly-report'
    const put = async (inputId: string, text: string, issuedAt: number) => {
      const api = board.observeMemory('s', inputId, contextId, target)
      const reservation = await api.reserveSuggestion(
        target.automation!.key,
        { id, source: inputId.repeat(64), text, value: text, issuedAt },
        signal
      )
      assert(reservation)
      await api.acceptSuggestion(
        { id, type: 'user', content: text, title: text, description: text },
        reservation,
        signal
      )
      const card = (await board.read('s')).find((row) => row.inputId === inputId)!.items[0]!
      return () => board.answer({ sessionId: 's', inputId, id: card.id, action: 'undo' })
    }
    const first = await put('a', '我习惯周报先列风险', Date.now())
    const second = await put('b', '我习惯周报先列进展', Date.now() + 1)
    board = open()
    await assert.rejects(first(), { code: 'CONFLICT' })
    assert.equal((await target.listCurrent())[0]?.content, '我习惯周报先列进展')
    assert.equal(await second(), true)
    assert.equal((await target.listCurrent())[0]?.content, '我习惯周报先列风险')
    assert.equal((await open().read('s')).length, 1)
  } finally {
    await rm(root, { force: true, recursive: true })
  }
})
