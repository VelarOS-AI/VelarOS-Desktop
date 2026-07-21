import '../../../../../packages/core/src/extensions'

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import WebSocket from 'ws'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { ExternalAgentBridgeBinding } from '@velaros/core/types'
import type { WebRemoteModelHostEvent, WebRemoteModelRequest } from '@velaros/model-runtime'

import { ExternalAgentBridgeService } from '../../../../../src/main/external-agent/ExternalAgentBridgeService'

const ExtensionOrigin = 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

async function openBridgeSocket(endpoint: string): Promise<WebSocket> {
  const socket = new WebSocket(endpoint, { headers: { Origin: ExtensionOrigin } })
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve)
    socket.once('error', reject)
  })
  return socket
}

function waitForSocketMessage<T extends Record<string, unknown>>(
  socket: WebSocket,
  expectedType: string,
  predicate: (message: T) => boolean = () => true
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onMessage = (data: WebSocket.RawData) => {
      try {
        const message = JSON.parse(data.toString()) as T & { type?: unknown }
        if (message.type !== expectedType || !predicate(message)) return
        cleanup()
        resolve(message)
      } catch (error) {
        cleanup()
        reject(error)
      }
    }
    const onClose = () => {
      cleanup()
      reject(new Error(`WebSocket closed before ${expectedType}`))
    }
    const cleanup = () => {
      socket.off('message', onMessage)
      socket.off('close', onClose)
    }
    socket.on('message', onMessage)
    socket.on('close', onClose)
  })
}

async function pairBridge(
  service: ExternalAgentBridgeService,
  sessionId = 'web-model-session'
): Promise<{
  socket: WebSocket
  endpoint: string
  token: string
  binding: ExternalAgentBridgeBinding
}> {
  const status = await service.startPairing({
    sessionId,
    workspaceSpace: WorkspaceSpaceKind.System,
  })
  const socket = await openBridgeSocket(status.endpoint!)
  const paired = waitForSocketMessage<{
    type: string
    token: string
    binding: ExternalAgentBridgeBinding
  }>(socket, 'paired')
  socket.send(
    JSON.stringify({
      version: 1,
      type: 'pair',
      code: status.pairingCode,
      provider: 'chatgpt',
      conversationKey: `network:new:${sessionId}`,
      tabUrl: 'https://chatgpt.com/',
      modelLabel: 'ChatGPT Web',
    })
  )
  return { socket, endpoint: status.endpoint!, ...(await paired) }
}

function createModelRequest(sessionId = 'web-model-session'): WebRemoteModelRequest {
  return {
    protocolVersion: 1,
    requestId: 'request-1',
    sessionId,
    modelId: 'chatgpt-web',
    mode: 'stream',
    contextDigest: 'context-1',
    prompt: [
      { role: 'system', content: 'You are a test model.' },
      { role: 'user', content: [{ type: 'text', text: 'hello over AI SDK' }] },
    ],
    tools: [
      {
        type: 'function',
        name: 'workspace.read_file',
        description: 'Read a file',
        inputSchema: { type: 'object' },
      },
    ],
  }
}

async function sendSocketEvent(
  socket: WebSocket,
  eventId: string,
  event: Record<string, unknown>
): Promise<void> {
  const acknowledged = waitForSocketMessage<{ type: string; eventId: string }>(
    socket,
    'event_ack',
    (message) => message.eventId === eventId
  )
  socket.send(JSON.stringify({ version: 1, type: 'event', eventId, event }))
  await acknowledged
}

async function readHostEvents(
  stream: ReadableStream<WebRemoteModelHostEvent>
): Promise<WebRemoteModelHostEvent[]> {
  const events: WebRemoteModelHostEvent[] = []
  for await (const event of stream) events.push(event)
  return events
}

void describe('ExternalAgentBridgeService AI SDK transport', () => {
  void test('pairs, replays and resumes a normalized model request stream', async () => {
    const service = new ExternalAgentBridgeService()
    let firstSocket: WebSocket | null = null
    let resumedSocket: WebSocket | null = null
    try {
      const paired = await pairBridge(service)
      firstSocket = paired.socket
      const firstCommand = waitForSocketMessage<{
        type: string
        command: { sequence: number; type: string; payload: { request: WebRemoteModelRequest } }
      }>(firstSocket, 'command')
      const stream = await service.openModelStream(createModelRequest())
      const command = (await firstCommand).command
      assert.equal(command.type, 'model_request')
      assert.equal(command.payload.request.prompt[1]?.role, 'user')
      assert.equal(command.payload.request.tools?.[0]?.name, 'workspace.read_file')
      assert.equal(service.getStatus('web-model-session').phase, 'busy')

      const closed = new Promise<void>((resolve) => firstSocket!.once('close', resolve))
      firstSocket.close()
      await closed
      await new Promise((resolve) => setTimeout(resolve, 10))
      assert.equal(service.getStatus('web-model-session').phase, 'reconnecting')

      resumedSocket = await openBridgeSocket(paired.endpoint)
      const resumed = waitForSocketMessage<{ type: string }>(resumedSocket, 'resumed')
      const replayed = waitForSocketMessage<{
        type: string
        command: { type: string; payload: { request: WebRemoteModelRequest } }
      }>(resumedSocket, 'command')
      resumedSocket.send(
        JSON.stringify({
          version: 1,
          type: 'resume',
          token: paired.token,
          bindingId: paired.binding.id,
          after: 0,
        })
      )
      await resumed
      assert.equal((await replayed).command.payload.request.requestId, 'request-1')

      await sendSocketEvent(resumedSocket, 'stream-1', {
        type: 'model_stream',
        requestId: 'request-1',
        conversationKey: 'conversation-1',
        parts: [
          { type: 'stream-start', warnings: [] },
          { type: 'text-start', id: 'text-1' },
          { type: 'text-delta', id: 'text-1', delta: 'AI_SDK_OK' },
          { type: 'text-end', id: 'text-1' },
          {
            type: 'finish',
            finishReason: { unified: 'stop', raw: 'stop' },
            usage: { inputTokens: {}, outputTokens: {} },
          },
        ],
      })
      const events = await readHostEvents(stream)
      assert.equal(events.filter((event) => event.type === 'stream-part').length, 5)
      const textDelta = events.find(
        (event) => event.type === 'stream-part' && event.part.type === 'text-delta'
      )
      assert.ok(textDelta?.type === 'stream-part' && textDelta.part.type === 'text-delta')
      assert.equal(textDelta.part.delta, 'AI_SDK_OK')
      assert.equal(service.getStatus('web-model-session').phase, 'connected')
      assert.equal(
        service.getStatus('web-model-session').binding?.conversationKey,
        'conversation-1'
      )
    } finally {
      firstSocket?.close()
      resumedSocket?.close()
      service.dispose()
    }
  })

  void test('cancels an AI SDK request through the same WebSocket protocol', async () => {
    const service = new ExternalAgentBridgeService()
    let socket: WebSocket | null = null
    try {
      const paired = await pairBridge(service, 'cancel-session')
      socket = paired.socket
      const requestCommand = waitForSocketMessage<{ type: string; command: { type: string } }>(
        socket,
        'command'
      )
      const abortController = new AbortController()
      const stream = await service.openModelStream(
        createModelRequest('cancel-session'),
        abortController.signal
      )
      await requestCommand
      const cancelCommand = waitForSocketMessage<{
        type: string
        command: { type: string; payload: { requestId: string } }
      }>(socket, 'command', (message) => message.command.type === 'cancel_model_request')
      abortController.abort()
      assert.equal((await cancelCommand).command.payload.requestId, 'request-1')
      const events = await readHostEvents(stream)
      assert.deepEqual(events, [{ type: 'cancelled', requestId: 'request-1' }])
      assert.equal(service.getStatus('cancel-session').phase, 'connected')
    } finally {
      socket?.close()
      service.dispose()
    }
  })

  void test('rejects non-extension WebSocket origins', async () => {
    const service = new ExternalAgentBridgeService()
    try {
      const status = await service.startPairing({
        sessionId: 'origin-session',
        workspaceSpace: WorkspaceSpaceKind.System,
      })
      const rejected = new WebSocket(status.endpoint!, {
        headers: { Origin: 'https://example.com' },
      })
      rejected.on('error', () => undefined)
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('origin rejection timed out')), 1_000)
        rejected.addEventListener(
          'error',
          () => {
            clearTimeout(timeout)
            resolve()
          },
          { once: true }
        )
        rejected.addEventListener(
          'open',
          () => {
            clearTimeout(timeout)
            reject(new Error('cross-site WebSocket unexpectedly opened'))
          },
          { once: true }
        )
      })
    } finally {
      service.dispose()
    }
  })
})
