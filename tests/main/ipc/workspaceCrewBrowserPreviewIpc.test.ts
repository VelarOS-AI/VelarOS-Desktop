import { describe, expect, test } from 'bun:test'

import { IpcChannel } from '@velaros/ipc'

import {
  hasIpcRequestSchema,
  validateIpcRequestArgs,
} from '../../../src/main/ipc/RequestValidation'
import { isHighRiskRendererIpcChannel } from '../../../src/main/ipc/SenderSecurity'

describe('workspace crew browser preview IPC', () => {
  const channel = IpcChannel.Chat_CaptureWorkspaceCrewBrowserPreview

  test('is protected by sender admission and request validation', () => {
    expect(isHighRiskRendererIpcChannel(channel)).toBeTrue()
    expect(hasIpcRequestSchema(channel)).toBeTrue()
    expect(
      validateIpcRequestArgs(channel, [
        {
          sessionId: 'chat-1',
          instanceId: 'browser-1',
          maxWidth: 720,
          quality: 68,
        },
      ])
    ).toEqual([
      {
        sessionId: 'chat-1',
        instanceId: 'browser-1',
        maxWidth: 720,
        quality: 68,
      },
    ])
  })

  test('rejects invalid preview bounds', () => {
    expect(() =>
      validateIpcRequestArgs(channel, [
        {
          sessionId: 'chat-1',
          instanceId: 'browser-1',
          maxWidth: 128,
          quality: 100,
        },
      ])
    ).toThrow('Invalid IPC request payload')
  })
})
