import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { classifyPetRealtimeVoiceError } from '../../../../../../apps/desktop/src/renderer/src/features/pet/petRealtimeError'

void describe('pet realtime error classification', () => {
  void test('recognizes microphone permission denials without relying on the English message', () => {
    assert.equal(
      classifyPetRealtimeVoiceError(new DOMException('Permission denied', 'NotAllowedError')),
      'microphone-permission-denied'
    )
    assert.equal(
      classifyPetRealtimeVoiceError(new DOMException('Access blocked', 'SecurityError')),
      'microphone-permission-denied'
    )
  })

  void test('keeps provider and network failures generic', () => {
    assert.equal(classifyPetRealtimeVoiceError(new Error('Permission denied')), 'failed')
    assert.equal(classifyPetRealtimeVoiceError(new Error('network unavailable')), 'failed')
  })
})
