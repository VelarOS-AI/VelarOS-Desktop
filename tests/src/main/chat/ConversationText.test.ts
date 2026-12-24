import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { ConversationTextProjection } from '@velaros-ai/host-runtime/ConversationContracts'
import { ConversationTextBoard } from '@velaros-ai/host-runtime/ConversationText'

const projection = (
  phase: ConversationTextProjection['phase'],
  text: string,
  turnId = 'turn-1'
): ConversationTextProjection => ({
  id: `conversation:run-1:${turnId}`,
  runId: 'run-1',
  turnId,
  phase,
  text,
})

function board() {
  const emitted: string[] = []
  return {
    emitted,
    board: new ConversationTextBoard(
      (payload) => emitted.push(`${payload.turnId}:${payload.phase}:${payload.text}`),
      'retain'
    ),
  }
}

void test('the first preview of a turn goes out at once, later ones wait for a flush', () => {
  const { emitted, board: text } = board()
  text.preview(projection('preview', '一'))
  text.preview(projection('preview', '一二'))
  text.preview(projection('preview', '一二三'))
  assert.deepEqual(emitted, ['turn-1:preview:一'])
  text.flush()
  assert.deepEqual(emitted, ['turn-1:preview:一', 'turn-1:preview:一二三'])
})

void test('a held preview goes out on its own after the interval', async () => {
  const { emitted, board: text } = board()
  text.preview(projection('preview', '一'))
  text.preview(projection('preview', '一二'))
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.deepEqual(emitted, ['turn-1:preview:一', 'turn-1:preview:一二'])
})

void test('accepting a turn replaces its owed preview; another turn settling sends it first', () => {
  const { emitted, board: text } = board()
  text.preview(projection('preview', '甲'))
  text.preview(projection('preview', '甲乙'))
  text.settle(projection('accepted', '甲乙丙'))
  text.preview(projection('preview', '子', 'turn-2'))
  text.preview(projection('preview', '子丑', 'turn-2'))
  text.settle(projection('accepted', '另', 'turn-3'))
  assert.deepEqual(emitted, [
    'turn-1:preview:甲',
    'turn-1:accepted:甲乙丙',
    'turn-2:preview:子',
    'turn-2:preview:子丑',
    'turn-3:accepted:另',
  ])
})

void test('withdrawing a preview nobody saw says nothing', () => {
  const { emitted, board: text } = board()
  text.settle(projection('rejected', '', 'turn-3'))
  assert.deepEqual(emitted, [])
  text.preview(projection('preview', '草稿'))
  text.settle(projection('rejected', ''))
  assert.deepEqual(emitted, ['turn-1:preview:草稿', 'turn-1:rejected:草稿'])
})

void test('rejection retains the latest complete preview even before its throttled flush', () => {
  const { emitted, board: text } = board()
  text.preview(projection('preview', '[report]('))
  text.preview(projection('preview', '[report](file:///tmp/report.xlsx)'))
  text.settle(projection('rejected', ''))
  text.flush()
  assert.deepEqual(emitted, [
    'turn-1:preview:[report](',
    'turn-1:rejected:[report](file:///tmp/report.xlsx)',
  ])
})
