import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Script, createContext } from 'node:vm'
import { describe, test } from 'node:test'

interface PostedMessage {
  channel?: string
  direction?: string
  requestId?: string
  type?: string
  ok?: boolean
  value?: {
    ok?: boolean
    parts?: Array<{ type?: string; delta?: string }>
    conversationKey?: string | null
    cancelled?: boolean
  }
  error?: string
}

async function createNetworkAdapter(fetchImpl: typeof fetch) {
  const source = await readFile(
    join(process.cwd(), 'extensions/velaros-web-agent/content/chatgpt-network-main.js'),
    'utf8'
  )
  const listeners: Array<
    (event: { source: unknown; origin: string; data: PostedMessage }) => void
  > = []
  const posted: PostedMessage[] = []
  const storage = new Map<string, string>()
  let uuidSequence = 0
  const windowObject = {
    fetch: fetchImpl,
    WebSocket: class {},
    addEventListener(type: string, listener: (event: any) => void) {
      if (type === 'message') listeners.push(listener)
    },
    postMessage(message: PostedMessage) {
      posted.push(message)
      queueMicrotask(() => {
        for (const listener of listeners)
          listener({ source: windowObject, origin: 'https://chatgpt.com', data: message })
      })
    },
  }
  const context = createContext({
    AbortController,
    atob,
    btoa,
    crypto: { randomUUID: () => `uuid-${++uuidSequence}` },
    Date,
    DOMException,
    encodeURIComponent,
    Intl,
    location: {
      origin: 'https://chatgpt.com',
      pathname: '/',
    },
    navigator: {
      hardwareConcurrency: 8,
      language: 'zh-CN',
      languages: ['zh-CN', 'zh'],
      userAgent: 'Mozilla/5.0 test Chrome',
      webdriver: false,
    },
    performance: { now: () => 10, timeOrigin: 1_700_000_000_000 },
    queueMicrotask,
    screen: { width: 1920 },
    sessionStorage: {
      getItem(key: string) {
        return storage.get(key) ?? null
      },
      setItem(key: string, value: string) {
        storage.set(key, value)
      },
      removeItem(key: string) {
        storage.delete(key)
      },
    },
    setTimeout,
    clearTimeout,
    TextDecoder,
    Uint8Array,
    unescape,
    window: windowObject,
  })
  new Script(source, { filename: 'chatgpt-network-main.js' }).runInContext(context)

  async function request(type: string, payload: unknown): Promise<PostedMessage> {
    const requestId = `test-${type}-${posted.length}`
    windowObject.postMessage({
      channel: 'velaros-web-agent-network-v4',
      direction: 'extension-to-main',
      requestId,
      type,
      value: payload as never,
      ...(payload ? { payload } : {}),
    } as PostedMessage)
    for (let index = 0; index < 200; index += 1) {
      const response = posted.find(
        (entry) =>
          entry.direction === 'main-to-extension' &&
          entry.requestId === requestId &&
          typeof entry.ok === 'boolean'
      )
      if (response) return response
      await new Promise((resolve) => setTimeout(resolve, 1))
    }
    throw new Error(`adapter did not answer ${type}`)
  }

  return { posted, request, storage }
}

function createModelRequest(
  requestId: string,
  text: string,
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    protocolVersion: 1,
    requestId,
    sessionId: 'network-test-session',
    modelId: 'chatgpt-web',
    mode: 'stream',
    contextDigest: `digest-${requestId}`,
    prompt: [{ role: 'user', content: [{ type: 'text', text }] }],
    ...extra,
  }
}

function readResponseText(response: PostedMessage): string {
  return (response.value?.parts || [])
    .filter((part) => part.type === 'text-delta')
    .map((part) => part.delta || '')
    .join('')
}

void describe('ChatGPT network adapter', () => {
  void test('sends and receives a ChatGPT turn through fetch/SSE without a DOM', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    const adapter = await createNetworkAdapter(async (input, init) => {
      const url = String(input)
      requests.push({ url, init })
      if (url === '/api/auth/session')
        return Response.json({ user: { plan_type: 'pro' }, accessToken: 'session-token' })
      if (url === '/backend-api/sentinel/chat-requirements')
        return Response.json({ token: 'requirements-token' })
      if (url === '/backend-api/f/conversation')
        return new Response(
          [
            'data: {"conversation_id":"conversation-1","message":{"id":"assistant-1","author":{"role":"assistant"},"content":{"content_type":"text","parts":["NETWORK_OK"]}}}',
            '',
            'data: [DONE]',
            '',
          ].join('\n'),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      throw new Error(`unexpected request: ${url}`)
    })

    const response = await adapter.request('model_request', {
      request: createModelRequest('request-1', 'hello over network'),
    })
    assert.equal(response.ok, true)
    assert.equal(response.value?.ok, true)
    assert.equal(readResponseText(response), 'NETWORK_OK')
    assert.equal(response.value?.conversationKey, null)

    const conversationRequest = requests.find(
      (entry) => entry.url === '/backend-api/f/conversation'
    )
    assert.ok(conversationRequest)
    assert.match(String(conversationRequest.init?.body), /hello over network/)
    const conversationPayload = JSON.parse(String(conversationRequest.init?.body))
    assert.equal(conversationPayload.history_and_training_disabled, true)
    assert.equal(conversationPayload.conversation_id, undefined)
    assert.equal(
      (conversationRequest.init?.headers as Record<string, string>)[
        'OpenAI-Sentinel-Chat-Requirements-Token'
      ],
      'requirements-token'
    )
    assert.equal(adapter.storage.size, 0)
  })

  void test('cancels the in-flight ChatGPT network request through AbortController', async () => {
    const adapter = await createNetworkAdapter(async (input, init) => {
      const url = String(input)
      if (url === '/api/auth/session') return Response.json({ user: {}, accessToken: 'token' })
      if (url === '/backend-api/sentinel/chat-requirements') return Response.json({})
      if (url === '/backend-api/f/conversation')
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('cancelled', 'AbortError')),
            { once: true }
          )
        })
      throw new Error(`unexpected request: ${url}`)
    })

    const send = adapter.request('model_request', {
      request: createModelRequest('request-cancel', 'keep generating'),
    })
    await new Promise((resolve) => setTimeout(resolve, 5))
    const cancelled = await adapter.request('cancel', { requestId: 'request-cancel' })
    assert.equal(cancelled.value?.ok, true)
    const sendResult = await send
    assert.equal(sendResult.value?.cancelled, true)
  })

  void test('solves ChatGPT Proof-of-Work and parses append-only SSE frames', async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = []
    const adapter = await createNetworkAdapter(async (input, init) => {
      const url = String(input)
      requests.push({ url, init })
      if (url === '/api/auth/session') return Response.json({ user: {}, accessToken: 'token' })
      if (url === '/backend-api/sentinel/chat-requirements')
        return Response.json({
          token: 'requirements-token',
          proofofwork: { required: true, seed: 'seed-', difficulty: 'ffffffff' },
        })
      if (url === '/backend-api/f/conversation')
        return new Response(
          [
            'data: {"o":"append","p":"/message/content/parts/0","v":"POW_"}',
            'data: {"o":"append","p":"/message/content/parts/0","v":"OK"}',
            'data: [DONE]',
            '',
          ].join('\n'),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      throw new Error(`unexpected request: ${url}`)
    })

    const response = await adapter.request('model_request', {
      request: createModelRequest('request-pow', 'proof test'),
    })
    assert.equal(readResponseText(response), 'POW_OK')
    const requirements = requests.find(
      (entry) => entry.url === '/backend-api/sentinel/chat-requirements'
    )
    assert.match(String(requirements?.init?.body), /gAAAAAC/)
    const conversation = requests.find((entry) => entry.url === '/backend-api/f/conversation')
    assert.match(
      String(
        (conversation?.init?.headers as Record<string, string>)?.['OpenAI-Sentinel-Proof-Token']
      ),
      /^gAAAAAB/u
    )
  })

  void test('falls back to the authenticated conversation endpoint when f/conversation requires Turnstile', async () => {
    const requests: string[] = []
    const adapter = await createNetworkAdapter(async (input) => {
      const url = String(input)
      requests.push(url)
      if (url === '/api/auth/session') return Response.json({ user: {}, accessToken: 'token' })
      if (url === '/backend-api/sentinel/chat-requirements')
        return Response.json({
          token: 'requirements-token',
          turnstile: { required: true, dx: 'provider-bytecode' },
        })
      if (url === '/backend-api/f/conversation')
        return new Response('{"detail":"turnstile required"}', { status: 403 })
      if (url === '/backend-api/conversation')
        return new Response(
          [
            'data: {"conversation_id":"conversation-fallback","message":{"id":"assistant-fallback","author":{"role":"assistant"},"content":{"parts":["FALLBACK_OK"]}}}',
            'data: [DONE]',
            '',
          ].join('\n'),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      throw new Error(`unexpected request: ${url}`)
    })

    const response = await adapter.request('model_request', {
      request: createModelRequest('request-fallback', 'fallback test'),
    })
    assert.equal(readResponseText(response), 'FALLBACK_OK')
    assert.deepEqual(requests.slice(-2), [
      '/backend-api/f/conversation',
      '/backend-api/conversation',
    ])
  })

  void test('uploads images through network APIs and references them through message attachments', async () => {
    let conversationPayload: any = null
    const adapter = await createNetworkAdapter(async (input, init) => {
      const url = String(input)
      if (url === '/api/auth/session') return Response.json({ user: {}, accessToken: 'token' })
      if (url === '/backend-api/sentinel/chat-requirements') return Response.json({})
      if (url === '/backend-api/files')
        return Response.json({ file_id: 'file-1', upload_url: 'https://upload.invalid/file-1' })
      if (url === 'https://upload.invalid/file-1') return new Response(null, { status: 201 })
      if (url === '/backend-api/files/file-1/uploaded') return Response.json({ ok: true })
      if (url === '/backend-api/f/conversation') {
        conversationPayload = JSON.parse(String(init?.body))
        return new Response(
          [
            'data: {"conversation_id":"image-conversation","message":{"id":"assistant-image","author":{"role":"assistant"},"content":{"parts":["IMAGE_OK"]}}}',
            'data: [DONE]',
            '',
          ].join('\n'),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      }
      throw new Error(`unexpected request: ${url}`)
    })

    const response = await adapter.request('model_request', {
      request: createModelRequest('request-image', 'inspect image', {
        prompt: [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'inspect image' },
              {
                type: 'file',
                filename: 'test.png',
                mediaType: 'image/png',
                data: { kind: 'base64', value: btoa('png-bytes') },
              },
            ],
          },
        ],
      }),
    })
    assert.equal(readResponseText(response), 'IMAGE_OK')
    assert.match(conversationPayload.messages[0].content.parts[0], /inspect image/)
    assert.deepEqual(conversationPayload.messages[0].content.parts.slice(1), [
      { url: 'file-service://file-1' },
    ])
    assert.deepEqual(conversationPayload.messages[0].metadata.attachments, [
      {
        id: 'file-1',
        size: 9,
        name: 'test.png',
        mime_type: 'image/png',
        source: 'local',
      },
    ])
  })

  void test('commits the latest assistant message instead of an earlier longer tool message', async () => {
    const adapter = await createNetworkAdapter(async (input) => {
      const url = String(input)
      if (url === '/api/auth/session') return Response.json({ user: {}, accessToken: 'token' })
      if (url === '/backend-api/sentinel/chat-requirements') return Response.json({})
      if (url === '/backend-api/f/conversation')
        return new Response(
          [
            'data: {"message":{"id":"assistant-tool","author":{"role":"assistant"},"content":{"parts":["from PIL import Image\\nimg = Image.open(...) "]}}}',
            'data: {"message":{"id":"assistant-final","author":{"role":"assistant"},"content":{"parts":["IMAGE_SENTINEL_5813"]}}}',
            'data: [DONE]',
            '',
          ].join('\n'),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      throw new Error(`unexpected request: ${url}`)
    })

    const response = await adapter.request('model_request', {
      request: createModelRequest('request-latest-assistant', 'inspect attached image'),
    })
    assert.equal(readResponseText(response), 'IMAGE_SENTINEL_5813')
  })

  void test('normalizes webpage tool markup into an AI SDK tool-call stream part', async () => {
    let conversationPayload: any = null
    const adapter = await createNetworkAdapter(async (input, init) => {
      const url = String(input)
      if (url === '/api/auth/session') return Response.json({ user: {}, accessToken: 'token' })
      if (url === '/backend-api/sentinel/chat-requirements') return Response.json({})
      if (url === '/backend-api/f/conversation') {
        conversationPayload = JSON.parse(String(init?.body))
        return new Response(
          [
            'data: {"conversation_id":"tool-conversation","message":{"id":"assistant-tool","author":{"role":"assistant"},"content":{"parts":["<velaros_tool_call>{\\"toolCallId\\":\\"call-1\\",\\"toolName\\":\\"workspace.read_file\\",\\"input\\":{\\"path\\":\\"README.md\\"}}</velaros_tool_call>"]}}}',
            'data: [DONE]',
            '',
          ].join('\n'),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      }
      throw new Error(`unexpected request: ${url}`)
    })

    const response = await adapter.request('model_request', {
      request: createModelRequest('request-tool', 'read the project readme', {
        tools: [
          {
            type: 'function',
            name: 'workspace.read_file',
            description: 'Read a workspace file',
            inputSchema: {
              type: 'object',
              properties: { path: { type: 'string' } },
              required: ['path'],
            },
          },
        ],
      }),
    })
    const toolCall = response.value?.parts?.find((part) => part.type === 'tool-call') as
      | { toolName?: string; input?: string }
      | undefined
    assert.equal(toolCall?.toolName, 'workspace.read_file')
    assert.deepEqual(JSON.parse(toolCall?.input || '{}'), { path: 'README.md' })
    assert.match(conversationPayload.messages[0].content.parts[0], /AVAILABLE_TOOLS/)
    assert.match(conversationPayload.messages[0].content.parts[0], /workspace\.read_file/)
    assert.match(
      conversationPayload.messages[0].content.parts[0],
      /available even though they are not registered as native ChatGPT tools/u
    )
    assert.ok(
      conversationPayload.messages[0].content.parts[0].indexOf('CANONICAL_PROMPT') <
        conversationPayload.messages[0].content.parts[0].indexOf('PROVIDER_ADAPTER_OUTPUT_RULES')
    )
  })

  void test('isolates every canonical snapshot in a separate temporary provider request', async () => {
    const conversationPayloads: any[] = []
    const adapter = await createNetworkAdapter(async (input, init) => {
      const url = String(input)
      if (url === '/api/auth/session') return Response.json({ user: {}, accessToken: 'token' })
      if (url === '/backend-api/sentinel/chat-requirements') return Response.json({})
      if (url === '/backend-api/f/conversation') {
        conversationPayloads.push(JSON.parse(String(init?.body)))
        return new Response(
          [
            'data: {"conversation_id":"branch-conversation","message":{"id":"assistant-branch","author":{"role":"assistant"},"content":{"parts":["BRANCH_OK"]}}}',
            'data: [DONE]',
            '',
          ].join('\n'),
          { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
        )
      }
      throw new Error(`unexpected request: ${url}`)
    })

    await adapter.request('model_request', {
      request: createModelRequest('request-branch-1', 'first snapshot'),
    })
    await adapter.request('model_request', {
      request: createModelRequest('request-branch-2', 'second authoritative snapshot'),
    })
    assert.equal(conversationPayloads.length, 2)
    assert.notEqual(
      conversationPayloads[0].parent_message_id,
      conversationPayloads[1].parent_message_id
    )
    for (const payload of conversationPayloads) {
      assert.equal(payload.history_and_training_disabled, true)
      assert.equal(payload.conversation_id, undefined)
    }
  })
})
