import { strict as assert } from 'node:assert'

import { test } from 'bun:test'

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
