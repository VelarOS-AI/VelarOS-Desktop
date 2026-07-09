import { describe, expect, test } from 'bun:test'

import { resolveChatCommandConsoleProjectRoot } from '../../../src/renderer/src/features/chat/surfaces/chatCommandConsoleProjectRoot'

describe('chat command console project root', () => {
  test('prefers the active workbench project root', () => {
    expect(
      resolveChatCommandConsoleProjectRoot({
        activeProjectRootPath: ' /workspace/active ',
        sessionRootPath: '/workspace/session',
      })
    ).toBe('/workspace/active')
  })

  test('falls back to the chat session root when no workbench project is active', () => {
    expect(
      resolveChatCommandConsoleProjectRoot({
        activeProjectRootPath: null,
        sessionRootPath: ' /workspace/session ',
      })
    ).toBe('/workspace/session')
  })

  test('returns null when neither root is available', () => {
    expect(
      resolveChatCommandConsoleProjectRoot({
        activeProjectRootPath: ' ',
        sessionRootPath: null,
      })
    ).toBeNull()
  })
})
