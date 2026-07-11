import { describe, expect, test } from 'bun:test'

import { IpcChannel } from '@velaros/ipc'

import {
  hasIpcRequestSchema,
  validateIpcRequestArgs,
} from '../../../src/main/ipc/RequestValidation'
import { isHighRiskRendererIpcChannel } from '../../../src/main/ipc/SenderSecurity'

describe('microphone permission IPC', () => {
  const channels = [
    IpcChannel.System_GetMicrophonePermissionStatus,
    IpcChannel.System_RequestMicrophonePermission,
  ] as const

  test.each(channels)('%s is protected and accepts an empty request', (channel) => {
    expect(isHighRiskRendererIpcChannel(channel)).toBeTrue()
    expect(hasIpcRequestSchema(channel)).toBeTrue()
    expect(validateIpcRequestArgs(channel, [])).toEqual([])
  })

  test('local speech transcription is protected and size-bounded', () => {
    const channel = IpcChannel.System_TranscribeLocalSpeech
    const request = { audioBase64: 'A'.repeat(60), locale: 'zh-CN' }

    expect(isHighRiskRendererIpcChannel(channel)).toBeTrue()
    expect(hasIpcRequestSchema(channel)).toBeTrue()
    expect(validateIpcRequestArgs(channel, [request])).toEqual([request])
    expect(() =>
      validateIpcRequestArgs(channel, [
        { audioBase64: 'A'.repeat(8 * 1024 * 1024 + 1), locale: 'zh-CN' },
      ])
    ).toThrow('Invalid IPC request payload')
  })
})
