import { expect, test } from 'bun:test'

import {
  DefaultSessionAutoMemoryEnabled,
  DefaultSystemConfig,
} from '@velaros/core/constants/config'
import type { ChatSendRequest } from '@velaros/core/types'
import { resolveChatSendRequestOptions } from '@velaros/core/utils/resolveChatSendRequest'

import { ConfigNormalizer } from '../../src/main/config/Normalizer'

test('advanced runtime toggles default to disabled', () => {
  expect(DefaultSessionAutoMemoryEnabled).toBe(false)
  expect(DefaultSystemConfig.autoTranslateThinking).toBe(false)
  expect(DefaultSystemConfig.advancedRuntime.autoMemoryEnabled).toBe(false)
  expect(DefaultSystemConfig.advancedRuntime.workspaceSandboxEnabled).toBe(false)
})

test('config normalizer keeps missing advanced runtime toggles disabled', () => {
  const normalizer = new ConfigNormalizer()
  const normalized = normalizer.normalizeStore({})

  expect(normalized.system.autoTranslateThinking).toBe(false)
  expect(normalized.system.advancedRuntime.autoMemoryEnabled).toBe(false)
  expect(normalized.system.advancedRuntime.workspaceSandboxEnabled).toBe(false)
})

test('chat send request fallbacks keep advanced runtime toggles disabled', () => {
  const request = {
    sessionId: 'session-1',
    messages: [],
  } satisfies ChatSendRequest
  const options = resolveChatSendRequestOptions(request)

  expect(options.autoMemoryEnabled).toBe(false)
  expect(options.workspaceSandboxEnabled).toBe(false)
})
