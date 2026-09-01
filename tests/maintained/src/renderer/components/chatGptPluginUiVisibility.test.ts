import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { isChatGptPluginUiVisible } from '@plugins/chatgpt/renderer/chatGptPluginUiVisibility.pure'

void describe('ChatGPT plugin renderer visibility', () => {
  void test('uses only the ChatGPT plugin availability', () => {
    assert.equal(isChatGptPluginUiVisible(true), true)
    assert.equal(isChatGptPluginUiVisible(false), false)
  })
})
