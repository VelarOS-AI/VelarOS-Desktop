import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import {
  findNextSectionTop,
  findPreviousSectionTop,
} from '../../../renderer/src/components/chat/conversation/layout/chatScrollNavigator.pure'

const TestDir = dirname(fileURLToPath(import.meta.url))
const ChatScrollNavigatorSourcePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/layout/ChatScrollNavigator.tsx'
)

test('chat conversation older-message sentinel waits until initial bottom scroll settles', async () => {
  const module = await import(
    '../../../renderer/src/components/chat/conversation/layout/chatConversationScroll.pure'
  ).catch(() => ({}))
  const shouldObserveOlderMessageSentinel = (
    module as {
      shouldObserveOlderMessageSentinel?: (input: {
        hasOlderMessages: boolean
        hasLoadHandler: boolean
        initialBottomScrollSettled: boolean
      }) => boolean
    }
  ).shouldObserveOlderMessageSentinel

  assert.equal(typeof shouldObserveOlderMessageSentinel, 'function')
  assert.equal(
    shouldObserveOlderMessageSentinel?.({
      hasOlderMessages: true,
      hasLoadHandler: true,
      initialBottomScrollSettled: false,
    }),
    false
  )
  assert.equal(
    shouldObserveOlderMessageSentinel?.({
      hasOlderMessages: true,
      hasLoadHandler: true,
      initialBottomScrollSettled: true,
    }),
    true
  )
})

test('chat scroll navigator resolves adjacent section anchors without reverse cloning', () => {
  const metrics = [{ top: 0 }, { top: 100 }, { top: 220 }]
  const source = readFileSync(ChatScrollNavigatorSourcePath, 'utf8')

  assert.equal(findPreviousSectionTop(metrics, 150, 12), 100)
  assert.equal(findNextSectionTop(metrics, 150, 12), 220)
  assert.equal(findPreviousSectionTop(metrics, 10, 12), undefined)
  assert.equal(findNextSectionTop(metrics, 240, 12), undefined)
  assert.equal(/\[\s*\.\.\.metrics\s*\]\.reverse\(\)\.find/u.test(source), false)
})
