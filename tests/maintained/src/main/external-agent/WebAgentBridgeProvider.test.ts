import '../../../../../packages/core/src/extensions'

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import type { LanguageModelV3 } from '@ai-sdk/provider'
import type { ChatProviderId } from '@velaros/core/types'
import {
  ProviderScriptModelAdapter,
  ProviderScriptRegistry,
  type WebRemoteModelHostEvent,
  type WebRemoteModelRequest,
} from '@velaros/model-runtime'

void describe('Web Agent Bridge AI SDK provider', () => {
  void test('serializes LanguageModelV3 input and returns standard stream parts', async () => {
    const source = await readFile(
      join(process.cwd(), 'scripts/provider-scripts/web-agent-bridge-provider.js'),
      'utf8'
    )
    const receivedRequests: WebRemoteModelRequest[] = []
    const registry = new ProviderScriptRegistry({
      cwd: process.cwd(),
      homeDir: process.cwd(),
      configPaths: [],
      hostBridge: {
        async openExternalAgentModelStream(request) {
          receivedRequests.push(request)
          const events: WebRemoteModelHostEvent[] = [
            {
              type: 'stream-part',
              requestId: request.requestId,
              part: { type: 'stream-start', warnings: [] },
            },
            {
              type: 'stream-part',
              requestId: request.requestId,
              part: { type: 'text-start', id: 'text-1' },
            },
            {
              type: 'stream-part',
              requestId: request.requestId,
              part: { type: 'text-delta', id: 'text-1', delta: 'PROVIDER_OK' },
            },
            {
              type: 'stream-part',
              requestId: request.requestId,
              part: { type: 'text-end', id: 'text-1' },
            },
            {
              type: 'stream-part',
              requestId: request.requestId,
              part: {
                type: 'finish',
                finishReason: { unified: 'stop', raw: 'stop' },
                usage: { inputTokens: {}, outputTokens: {} },
              },
            },
          ]
          return new ReadableStream({
            start(controller) {
              for (const event of events) controller.enqueue(event)
              controller.close()
            },
          })
        },
      },
    })
    const scriptPath = join(process.cwd(), 'scripts/provider-scripts/web-agent-bridge-provider.js')
    registry.registerSource({ source, scriptPath, configPath: scriptPath })
    const factory = new ProviderScriptModelAdapter(registry).createLanguageModelFactory({
      provider: 'web-remote' as ChatProviderId,
      apiKey: '',
      baseURL: 'http://127.0.0.1',
    })
    const model = factory('chatgpt-web', {
      runtimeContext: { sessionId: 'provider-session' },
    }) as LanguageModelV3
    const result = await model.doStream({
      prompt: [
        { role: 'system', content: 'System context' },
        { role: 'user', content: [{ type: 'text', text: 'Hello' }] },
      ],
      tools: [
        {
          type: 'function',
          name: 'workspace.read_file',
          description: 'Read a file',
          inputSchema: { type: 'object', properties: {} },
        },
      ],
    })
    const parts = []
    for await (const part of result.stream) parts.push(part)

    const received = receivedRequests[0]
    assert.ok(received)
    assert.equal(received.protocolVersion, 1)
    assert.equal(received.sessionId, 'provider-session')
    assert.equal(received.prompt[1]?.role, 'user')
    assert.equal(received.tools?.[0]?.name, 'workspace.read_file')
    assert.equal(parts.find((part) => part.type === 'text-delta')?.delta, 'PROVIDER_OK')
    const finish = parts.find((part) => part.type === 'finish')
    assert.equal(finish?.finishReason.unified, 'stop')
    assert.equal(finish?.usage.inputTokens.total, undefined)
  })
})
