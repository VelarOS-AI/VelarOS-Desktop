import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../shared/extensions'
import { createSession } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  applyToolCallToSession,
  applyToolResultToSession,
} from '../../../renderer/src/hooks/chat/state/stream/chatStreamToolState'

test('browser context mutation tools refresh session workspace state', () => {
  const session = applyToolCallToSession(createSession('session-browser', 1), {
    toolCallId: 'tool-1',
    toolName: 'enter_browser_site',
    args: { url: 'https://example.com' },
  })

  const nextSession = applyToolResultToSession(session, {
    toolCallId: 'tool-1',
    result: {
      active: true,
    },
  })

  assert.equal(nextSession.workspaceVersion, session.workspaceVersion + 1)
})

test('browser read-only tools do not refresh session workspace state', () => {
  const session = applyToolCallToSession(createSession('session-browser-read', 1), {
    toolCallId: 'tool-1',
    toolName: 'browser_read_file',
    args: { path: 'pages/home.json' },
  })

  const nextSession = applyToolResultToSession(session, {
    toolCallId: 'tool-1',
    result: {
      content: '{}',
    },
  })

  assert.equal(nextSession.workspaceVersion, session.workspaceVersion)
})

test('browser artifact writing tools refresh session workspace state', () => {
  const session = applyToolCallToSession(createSession('session-browser-artifacts', 1), {
    toolCallId: 'tool-1',
    toolName: 'browser_save_page_snapshot',
    args: {},
  })

  const nextSession = applyToolResultToSession(session, {
    toolCallId: 'tool-1',
    result: {
      artifact: {
        relativePath: 'pages/home.json',
      },
    },
  })

  assert.equal(nextSession.workspaceVersion, session.workspaceVersion + 1)
})
