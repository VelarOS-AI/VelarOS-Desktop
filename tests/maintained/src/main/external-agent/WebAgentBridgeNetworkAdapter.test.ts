import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Script, createContext } from 'node:vm'
import { describe, test } from 'node:test'

interface PostedMessage {
  channel?: string
  conversationKey?: string
  direction?: string
  eventType?: string
  payload?: any
  requestId?: string
  type?: string
  ok?: boolean
  value?: any
  workspaceBindingId?: string
  error?: string
}

const DefaultModelPayload = {
  default_model_slug: 'gpt-test-default',
  models: [
    {
      slug: 'gpt-test-default',
      title: 'GPT Test Default',
      max_tokens: 196_000,
      configurable_thinking_effort: true,
      default_thinking_effort: 'medium',
      thinking_efforts: ['low', 'medium', 'high', 'xhigh'],
      enabled_tools: ['web_search', 'deep_research', 'image_generation'],
    },
  ],
}

async function createNetworkAdapter(
  fetchImpl: typeof fetch,
  modelPayload: Record<string, unknown> = DefaultModelPayload,
  useLegacyRequirementsFixture = true,
  supportsConversationPrepare = false,
  providerSurfaceHandler?: (eventType: string, payload: any) => unknown
) {
  const source = await readFile(
    join(process.cwd(), 'extensions/velaros-web-agent/content/chatgpt-network-main.js'),
    'utf8'
  )
  const listeners: Array<
    (event: { source: unknown; origin: string; data: PostedMessage }) => void
  > = []
  const posted: PostedMessage[] = []
  const modelRequests: string[] = []
  const storage = new Map<string, string>()
  class FakeWebSocket {
    static readonly OPEN = 1
    static readonly CLOSED = 3
    readyState = FakeWebSocket.OPEN
    private readonly listeners = new Map<string, Set<(event: any) => void>>()

    addEventListener(type: string, listener: (event: any) => void) {
      const entries = this.listeners.get(type) ?? new Set()
      entries.add(listener)
      this.listeners.set(type, entries)
    }

    removeEventListener(type: string, listener: (event: any) => void) {
      this.listeners.get(type)?.delete(listener)
    }

    send() {}

    close() {
      this.readyState = FakeWebSocket.CLOSED
      for (const listener of this.listeners.get('close') ?? []) listener({})
    }
  }
  const windowObject = {
    fetch: (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const url = String(input)
      if (url.startsWith('/backend-api/models')) {
        modelRequests.push(url)
        return Promise.resolve(Response.json(modelPayload))
      }
      if (useLegacyRequirementsFixture && url === '/backend-api/sentinel/chat-requirements/prepare')
        return fetchImpl('/backend-api/sentinel/chat-requirements', init)
      if (url === '/backend-api/f/conversation/prepare' && !supportsConversationPrepare)
        return Promise.resolve(new Response(null, { status: 404 }))
      return fetchImpl(input, init)
    },
    location: { origin: 'https://chatgpt.com', pathname: '/', search: '' },
    WebSocket: FakeWebSocket,
    addEventListener(type: string, listener: (event: any) => void) {
      if (type === 'message') listeners.push(listener)
    },
    postMessage(message: PostedMessage) {
      posted.push(message)
      queueMicrotask(() => {
        for (const listener of listeners)
          listener({ source: windowObject, origin: 'https://chatgpt.com', data: message })
        if (
          message.direction === 'main-to-extension' &&
          message.type === 'provider_surface_request' &&
          providerSurfaceHandler
        ) {
          const value = providerSurfaceHandler((message as any).eventType, (message as any).payload)
          windowObject.postMessage({
            channel: 'velaros-web-agent-network-v10',
            direction: 'extension-to-main',
            type: 'provider_surface_response',
            requestId: message.requestId,
            ok: true,
            value,
          })
        }
      })
    },
  }
  const context = createContext({
    AbortController,
    atob,
    btoa,
    crypto,
    Date,
    DOMException,
    encodeURIComponent,
    Intl,
    location: windowObject.location,
    navigator: {
      hardwareConcurrency: 8,
      language: 'zh-CN',
      languages: ['zh-CN', 'zh'],
      userAgent: 'Mozilla/5.0 test Chrome',
      webdriver: false,
    },
    performance: {
      now: () => 10,
      timeOrigin: 1_700_000_000_000,
      memory: { jsHeapSizeLimit: 4_294_705_152 },
    },
    queueMicrotask,
    screen: { width: 1920, height: 1080 },
    document: {
      scripts: [],
      documentElement: { getAttribute: () => 'test-build' },
    },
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
    URL,
    URLSearchParams,
    window: windowObject,
  })
  const instrumentedSource = source.replace(
    /\n\}\)\(\)\s*$/u,
    `\n  globalThis.__velarosNetworkAdapterTest = { createStreamResult, ingestEncodedStreamItem }\n})()`
  )
  new Script(instrumentedSource, { filename: 'chatgpt-network-main.js' }).runInContext(context)

  async function request(type: string, payload: unknown): Promise<PostedMessage> {
    const requestId = `test-${type}-${posted.length}`
    windowObject.postMessage({
      channel: 'velaros-web-agent-network-v10',
      direction: 'extension-to-main',
      requestId,
      type,
      ...(payload ? { payload } : {}),
    })
    for (let index = 0; index < 300; index += 1) {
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

  return {
    modelRequests,
    posted,
    request,
    selectWorkspace: async (workspaceBindingId: string, conversationKey = 'draft') => {
      windowObject.postMessage({
        channel: 'velaros-web-agent-network-v10',
        direction: 'extension-to-main',
        type: 'provider_workspace_selection',
        conversationKey,
        workspaceBindingId,
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
    },
    source,
    storage,
    decodeEncodedStreamItem(encodedItem: string) {
      const adapterTest = (context as any).__velarosNetworkAdapterTest
      const result = adapterTest.createStreamResult()
      adapterTest.ingestEncodedStreamItem(encodedItem, result)
      return result
    },
    pageFetch: (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
      windowObject.fetch(input, init),
  }
}

function createBinding(extra: Record<string, unknown> = {}) {
  return {
    provider: 'chatgpt',
    workspaceSpace: 'project',
    providerConversationId: null,
    providerParentMessageId: null,
    selectedModelId: 'gpt-test-default',
    selectedReasoningEffort: 'xhigh',
    capabilityValues: {},
    adapterRevision: 'snapshot-1',
    toolContract: null,
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  }
}

function createConversationRequest(
  requestId: string,
  text: string,
  extra: Record<string, unknown> = {}
) {
  return {
    protocolVersion: 1,
    requestId,
    sessionId: `session-${requestId}`,
    messageId: `message-${requestId}`,
    text,
    attachments: [],
    binding: createBinding(),
    ...extra,
  }
}

function sse(payload: string): Response {
  return new Response(`data: ${payload}\n\ndata: [DONE]\n\n`, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

function eventOf(response: PostedMessage, type: string): any {
  return response.value?.events?.find((event: any) => event.type === type)
}

void describe('ChatGPT direct conversation network adapter', () => {
  void test('accepts an implicit v1 delta stream without a separate encoding event', async () => {
    const adapter = await createNetworkAdapter(async () => {
      throw new Error('network is not used by the decoder test')
    })
    const result = adapter.decodeEncodedStreamItem(
      `event: delta\ndata: ${JSON.stringify({
        c: 0,
        p: '',
        o: 'add',
        v: {
          conversation_id: 'implicit-v1-conversation',
          message: {
            id: 'implicit-v1-message',
            author: { role: 'assistant' },
            content: { parts: ['IMPLICIT_V1_OK'] },
          },
        },
      })}\n\n`
    )

    assert.equal(result.text, 'IMPLICIT_V1_OK')
    assert.equal(result.conversationId, 'implicit-v1-conversation')
  })

  void test('keeps provider-owned chat visible on the website while executing tools headlessly', async () => {
    const providerPayloads: any[] = []
    const providerSurfaceRequests: Array<{ eventType: string; payload: any }> = []
    const contract = {
      id: 'provider-contract-1',
      catalogRevision: 'catalog-1',
      renewedAt: 1,
      acknowledgedAt: null,
      turnsSinceRefresh: 0,
      needsRefresh: true,
    }
    const adapter = await createNetworkAdapter(
      async (input, init) => {
        const url = String(input)
        if (url === '/api/auth/session')
          return Response.json({ user: { plan_type: 'pro' }, accessToken: 'session-token' })
        if (url === '/backend-api/sentinel/chat-requirements')
          return Response.json({ token: 'requirements-token' })
        if (url === '/backend-api/f/conversation') {
          const payload = JSON.parse(String(init?.body || '{}'))
          providerPayloads.push(payload)
          const text = String(payload.messages?.[0]?.content?.parts?.[0] || '')
          if (text.includes('<velaros_tool_result'))
            return sse(
              '{"conversation_id":"website-conversation-1","message":{"id":"assistant-final","author":{"role":"assistant"},"content":{"parts":["WEBSITE_FINAL_OK"]}}}'
            )
          return sse(
            `{"conversation_id":"website-conversation-1","message":{"id":"assistant-tool","author":{"role":"assistant"},"content":{"parts":["<velaros_contract_ack protocol=\\"1\\" id=\\"provider-contract-1\\" catalog=\\"catalog-1\\"/><velaros_tool_call protocol=\\"1\\">{\\"contractId\\":\\"provider-contract-1\\",\\"catalogRevision\\":\\"catalog-1\\",\\"toolCallId\\":\\"tool-1\\",\\"toolName\\":\\"system_read_status\\",\\"input\\":{}}</velaros_tool_call>"]}}}`
          )
        }
        throw new Error(`unexpected request: ${url}`)
      },
      DefaultModelPayload,
      true,
      false,
      (eventType, payload) => {
        providerSurfaceRequests.push({ eventType, payload })
        if (eventType === 'provider_surface_prepare')
          return {
            binding: {
              provider: 'chatgpt',
              surfaceOwner: 'provider',
              workspaceSpace: 'system',
              toolContract: contract,
            },
            toolCatalog: {
              protocolVersion: 1,
              revision: 'catalog-1',
              tools: [
                {
                  name: 'system_read_status',
                  description: 'Read system status.',
                  inputSchema: { type: 'object' },
                },
              ],
            },
          }
        if (eventType === 'provider_surface_tool_call')
          return {
            result: {
              protocolVersion: 1,
              contractId: contract.id,
              catalogRevision: contract.catalogRevision,
              toolCallId: 'tool-1',
              toolName: 'system_read_status',
              status: 'success',
              output: { healthy: true },
            },
          }
        return { ok: true }
      }
    )

    await adapter.selectWorkspace('workspace-system-1')

    const response = await adapter.pageFetch('/backend-api/f/conversation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'next',
        messages: [
          {
            id: crypto.randomUUID(),
            author: { role: 'user' },
            content: { content_type: 'text', parts: ['请读取系统状态'] },
            metadata: { serialization_metadata: { custom_symbol_offsets: [] } },
          },
        ],
        parent_message_id: crypto.randomUUID(),
        model: 'gpt-test-default',
        timezone: 'Asia/Shanghai',
        timezone_offset_min: -480,
        conversation_mode: { kind: 'primary_assistant' },
        websocket_request_id: crypto.randomUUID(),
      }),
    })
    const finalStream = await response.text()

    assert.match(finalStream, /WEBSITE_FINAL_OK/u)
    assert.equal(providerPayloads.length, 2)
    assert.match(providerPayloads[0].messages[0].content.parts[0], /velaros_tool_protocol/u)
    assert.match(providerPayloads[1].messages[0].content.parts[0], /velaros_tool_result/u)
    assert.equal(providerPayloads[1].conversation_id, 'website-conversation-1')
    assert.equal(providerPayloads[1].parent_message_id, 'assistant-tool')
    assert.equal(
      providerSurfaceRequests.find((request) => request.eventType === 'provider_surface_prepare')
        ?.payload.workspaceBindingId,
      'workspace-system-1'
    )
    assert.equal(
      providerSurfaceRequests.find((request) => request.eventType === 'provider_surface_prepare')
        ?.payload.message.text,
      '请读取系统状态'
    )
    const transcriptRequests = providerSurfaceRequests.filter(
      (request) => request.eventType === 'provider_surface_transcript'
    )
    assert.deepEqual(
      transcriptRequests.map((request) => request.payload.phase),
      ['running', 'completed']
    )
    assert.equal(transcriptRequests[1]?.payload.message.text, 'WEBSITE_FINAL_OK')
    assert.equal(
      adapter.posted.some(
        (message) =>
          message.type === 'provider_surface_ui' &&
          (message as any).payload?.type === 'workspace.bound'
      ),
      true
    )

    await adapter.selectWorkspace('', 'conversation:website-conversation-1')
    const preparedSurfaceId = providerSurfaceRequests.find(
      (request) => request.eventType === 'provider_surface_prepare'
    )?.payload.surfaceId
    assert.equal(
      providerSurfaceRequests.some(
        (request) =>
          request.eventType === 'provider_surface_release' &&
          request.payload.surfaceId === preparedSurfaceId
      ),
      true
    )
  })

  void test('keeps ChatGPT native when no VelarOS workspace is selected', async () => {
    let providerRequestCount = 0
    const adapter = await createNetworkAdapter(
      async (input) => {
        if (String(input) === '/backend-api/f/conversation')
          return sse(
            '{"conversation_id":"native-conversation","message":{"id":"assistant-native","author":{"role":"assistant"},"content":{"parts":["NATIVE_OK"]}}}'
          )
        throw new Error(`unexpected request: ${String(input)}`)
      },
      DefaultModelPayload,
      true,
      false,
      () => {
        providerRequestCount += 1
        return {}
      }
    )

    const response = await adapter.pageFetch('/backend-api/f/conversation', {
      method: 'POST',
      body: JSON.stringify({
        action: 'next',
        messages: [],
        parent_message_id: crypto.randomUUID(),
      }),
    })

    assert.match(await response.text(), /NATIVE_OK/u)
    assert.equal(providerRequestCount, 0)
  })

  void test('continues the provider-owned conversation without canonical prompt serialization', async () => {
    let conversationPayload: any = null
    const adapter = await createNetworkAdapter(async (input, init) => {
      const url = String(input)
      if (url === '/api/auth/session')
        return Response.json({ user: { plan_type: 'pro' }, accessToken: 'session-token' })
      if (url === '/backend-api/sentinel/chat-requirements')
        return Response.json({ token: 'requirements-token' })
      if (url === '/backend-api/f/conversation') {
        conversationPayload = JSON.parse(String(init?.body || '{}'))
        return sse(
          '{"conversation_id":"conversation-1","message":{"id":"assistant-1","author":{"role":"assistant"},"content":{"parts":["DIRECT_OK"]}}}'
        )
      }
      throw new Error(`unexpected request: ${url}`)
    })

    const response = await adapter.request('conversation_message', {
      request: createConversationRequest('request-1', 'hello'),
    })

    assert.equal(response.value?.ok, true)
    assert.equal(eventOf(response, 'assistant.completed')?.text, 'DIRECT_OK')
    assert.equal(
      eventOf(response, 'conversation.bound')?.binding?.providerConversationId,
      'conversation-1'
    )
    assert.equal(conversationPayload.model, 'gpt-test-default')
    assert.equal(conversationPayload.thinking_effort, 'xhigh')
    assert.match(
      conversationPayload.messages[0].id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
    )
    assert.notEqual(conversationPayload.messages[0].id, 'message-request-1')
    assert.match(
      conversationPayload.parent_message_id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
    )
    assert.notEqual(conversationPayload.parent_message_id, 'client-created-root')
    assert.equal(conversationPayload.messages[0].content.parts[0], 'hello')
    assert.deepEqual(conversationPayload.messages[0].metadata.serialization_metadata, {
      custom_symbol_offsets: [],
      render_format: 'markdown',
    })
    assert.equal(conversationPayload.enable_message_followups, true)
    assert.deepEqual(conversationPayload.system_hints, [])
    assert.equal(typeof conversationPayload.client_contextual_info, 'object')
    assert.equal(typeof conversationPayload.client_contextual_info.is_dark_mode, 'boolean')
    assert.equal(typeof conversationPayload.client_contextual_info.time_since_loaded, 'number')
    assert.equal(typeof conversationPayload.client_contextual_info.page_height, 'number')
    assert.equal(typeof conversationPayload.client_contextual_info.page_width, 'number')
    assert.equal(typeof conversationPayload.client_contextual_info.pixel_ratio, 'number')
    assert.equal(typeof conversationPayload.client_contextual_info.screen_height, 'number')
    assert.equal(typeof conversationPayload.client_contextual_info.screen_width, 'number')
    assert.equal(conversationPayload.suggestions, undefined)
    assert.equal(conversationPayload.history_and_training_disabled, undefined)
    assert.equal(conversationPayload.is_do_not_remember, undefined)
    assert.doesNotMatch(
      conversationPayload.messages[0].content.parts[0],
      /CANONICAL_PROMPT|VELAROS_AI_SDK/u
    )
  })

  void test('falls back to the regular conversation endpoint when the fast endpoint rejects the body', async () => {
    const endpoints: string[] = []
    let regularPayload: any = null
    const adapter = await createNetworkAdapter(async (input, init) => {
      const url = String(input)
      if (url === '/api/auth/session')
        return Response.json({ user: { plan_type: 'pro' }, accessToken: 'session-token' })
      if (url === '/backend-api/sentinel/chat-requirements')
        return Response.json({ token: 'requirements-token' })
      if (url === '/backend-api/f/conversation') {
        endpoints.push(url)
        return Response.json({ detail: 'Invalid conversation body' }, { status: 422 })
      }
      if (url === '/backend-api/conversation') {
        endpoints.push(url)
        regularPayload = JSON.parse(String(init?.body || '{}'))
        return sse(
          '{"conversation_id":"conversation-regular","message":{"id":"assistant-regular","author":{"role":"assistant"},"content":{"parts":["REGULAR_OK"]}}}'
        )
      }
      throw new Error(`unexpected request: ${url}`)
    })

    const response = await adapter.request('conversation_message', {
      request: createConversationRequest('request-regular-fallback', 'hello'),
    })

    assert.equal(response.value?.ok, true)
    assert.deepEqual(endpoints, ['/backend-api/f/conversation', '/backend-api/conversation'])
    assert.match(
      regularPayload.parent_message_id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
    )
    assert.equal(regularPayload.client_prepare_state, undefined)
    assert.equal(regularPayload.client_contextual_info, undefined)
    assert.equal(regularPayload.enable_message_followups, undefined)
    assert.equal(regularPayload.force_parallel_switch, undefined)
    assert.equal(regularPayload.paragen_cot_summary_display_override, undefined)
    assert.equal(regularPayload.supported_encodings, undefined)
    assert.deepEqual(regularPayload.messages[0].metadata.serialization_metadata, {
      custom_symbol_offsets: [],
    })
    assert.equal(eventOf(response, 'assistant.completed')?.text, 'REGULAR_OK')
  })

  void test('consumes each append operation in a provider patch exactly once', async () => {
    const adapter = await createNetworkAdapter(async (input) => {
      const url = String(input)
      if (url === '/api/auth/session')
        return Response.json({ user: { plan_type: 'pro' }, accessToken: 'session-token' })
      if (url === '/backend-api/sentinel/chat-requirements') return Response.json({})
      if (url === '/backend-api/f/conversation')
        return sse(
          JSON.stringify({
            o: 'patch',
            v: [
              { o: 'append', p: '/message/content/parts/0', v: 'PATCH_' },
              { o: 'append', p: '/message/content/parts/0', v: 'ONCE' },
            ],
          })
        )
      throw new Error(`unexpected request: ${url}`)
    })

    const response = await adapter.request('conversation_message', {
      request: createConversationRequest('request-patch-once', 'hello'),
    })

    assert.equal(eventOf(response, 'assistant.completed')?.text, 'PATCH_ONCE')
  })

  void test('uses the stored provider conversation and parent message on later turns', async () => {
    let conversationPayload: any = null
    const adapter = await createNetworkAdapter(async (input, init) => {
      const url = String(input)
      if (url === '/api/auth/session') return Response.json({ user: {}, accessToken: 'token' })
      if (url === '/backend-api/sentinel/chat-requirements') return Response.json({})
      if (url === '/backend-api/f/conversation') {
        conversationPayload = JSON.parse(String(init?.body || '{}'))
        return sse(
          '{"conversation_id":"conversation-existing","message":{"id":"assistant-next","author":{"role":"assistant"},"content":{"parts":["NEXT_OK"]}}}'
        )
      }
      throw new Error(`unexpected request: ${url}`)
    })

    const response = await adapter.request('conversation_message', {
      request: createConversationRequest('request-next', 'continue', {
        binding: createBinding({
          providerConversationId: 'conversation-existing',
          providerParentMessageId: 'assistant-previous',
        }),
      }),
    })

    assert.equal(conversationPayload.conversation_id, 'conversation-existing')
    assert.equal(conversationPayload.parent_message_id, 'assistant-previous')
    assert.equal(
      eventOf(response, 'conversation.bound')?.binding?.providerParentMessageId,
      'assistant-next'
    )
  })

  void test('renews the local tool contract and returns a typed tool-call event', async () => {
    let conversationPayload: any = null
    const adapter = await createNetworkAdapter(async (input, init) => {
      const url = String(input)
      if (url === '/api/auth/session') return Response.json({ user: {}, accessToken: 'token' })
      if (url === '/backend-api/sentinel/chat-requirements') return Response.json({})
      if (url === '/backend-api/f/conversation') {
        conversationPayload = JSON.parse(String(init?.body || '{}'))
        return sse(
          '{"conversation_id":"conversation-tool","message":{"id":"assistant-tool","author":{"role":"assistant"},"content":{"parts":["<velaros_contract_ack protocol=\\\"1\\\" id=\\\"contract-1\\\" catalog=\\\"catalog-1\\\"/>\\n<velaros_tool_call protocol=\\\"1\\\">{\\\"contractId\\\":\\\"contract-1\\\",\\\"catalogRevision\\\":\\\"catalog-1\\\",\\\"toolCallId\\\":\\\"call-1\\\",\\\"toolName\\\":\\\"workspace.read_file\\\",\\\"input\\\":{\\\"path\\\":\\\"README.md\\\"}}</velaros_tool_call>"]}}}'
        )
      }
      throw new Error(`unexpected request: ${url}`)
    })

    const toolContract = {
      id: 'contract-1',
      catalogRevision: 'catalog-1',
      renewedAt: 1,
      acknowledgedAt: null,
      turnsSinceRefresh: 0,
      needsRefresh: true,
    }
    const response = await adapter.request('conversation_message', {
      request: createConversationRequest('request-tool', 'read the file', {
        binding: createBinding({ toolContract }),
        toolCatalog: {
          protocolVersion: 1,
          revision: 'catalog-1',
          tools: [
            {
              name: 'workspace.read_file',
              description: 'Read a project file',
              inputSchema: { type: 'object' },
              readOnly: true,
            },
          ],
        },
      }),
    })

    assert.equal(eventOf(response, 'tool.call')?.call?.toolName, 'workspace.read_file')
    assert.deepEqual(eventOf(response, 'tool.call')?.call?.input, { path: 'README.md' })
    assert.equal(eventOf(response, 'assistant.completed')?.text, '')
    assert.equal(
      eventOf(response, 'conversation.bound')?.binding?.toolContract?.needsRefresh,
      false
    )
    assert.match(conversationPayload.messages[0].content.parts[0], /TOOLS .*workspace\.read_file/u)
  })

  void test('uses current prepare/finalize integrity headers for a direct conversation', async () => {
    const requests: string[] = []
    let conversationHeaders: Record<string, string> = {}
    const adapter = await createNetworkAdapter(
      async (input, init) => {
        const url = String(input)
        requests.push(url)
        if (url === '/api/auth/session')
          return Response.json({ user: {}, accessToken: 'session-token' })
        if (url === '/backend-api/sentinel/chat-requirements/prepare')
          return Response.json({
            prepare_token: 'prepare-token',
            persona: 'chatgpt-paid',
            proofofwork: { required: true, seed: 'pow-seed-', difficulty: 'ffffffff' },
          })
        if (url === '/backend-api/sentinel/chat-requirements/finalize') {
          const payload = JSON.parse(String(init?.body || '{}'))
          assert.equal(payload.prepare_token, 'prepare-token')
          assert.match(payload.proofofwork, /^gAAAAAB/u)
          return Response.json({ token: 'finalized-chat-token', persona: 'chatgpt-paid' })
        }
        if (url === '/backend-api/f/conversation') {
          conversationHeaders = init?.headers as Record<string, string>
          return sse(
            '{"message":{"id":"assistant-integrity","author":{"role":"assistant"},"content":{"parts":["INTEGRITY_OK"]}}}'
          )
        }
        throw new Error(`unexpected request: ${url}`)
      },
      DefaultModelPayload,
      false
    )

    const response = await adapter.request('conversation_message', {
      request: createConversationRequest('request-integrity', 'integrity'),
    })

    assert.equal(eventOf(response, 'assistant.completed')?.text, 'INTEGRITY_OK')
    assert.deepEqual(
      requests.filter(
        (url) => url.includes('chat-requirements') || url.includes('/f/conversation')
      ),
      [
        '/backend-api/sentinel/chat-requirements/prepare',
        '/backend-api/sentinel/chat-requirements/finalize',
        '/backend-api/f/conversation',
      ]
    )
    assert.equal(
      conversationHeaders['OpenAI-Sentinel-Chat-Requirements-Token'],
      'finalized-chat-token'
    )
    assert.match(conversationHeaders['OpenAI-Sentinel-Proof-Token'], /^gAAAAAB/u)
  })

  void test('prepares the fast conversation and sends its conduit token', async () => {
    let preparePayload: any = null
    let conversationPayload: any = null
    let conversationHeaders: Record<string, string> = {}
    const adapter = await createNetworkAdapter(
      async (input, init) => {
        const url = String(input)
        if (url === '/api/auth/session')
          return Response.json({ user: {}, accessToken: 'session-token' })
        if (url === '/backend-api/sentinel/chat-requirements') return Response.json({})
        if (url === '/backend-api/f/conversation/prepare') {
          preparePayload = JSON.parse(String(init?.body || '{}'))
          return Response.json({ status: 'ok', conduit_token: 'conduit-token' })
        }
        if (url === '/backend-api/f/conversation') {
          conversationHeaders = init?.headers as Record<string, string>
          conversationPayload = JSON.parse(String(init?.body || '{}'))
          return sse(
            '{"message":{"id":"assistant-conduit","author":{"role":"assistant"},"content":{"parts":["CONDUIT_OK"]}}}'
          )
        }
        throw new Error(`unexpected request: ${url}`)
      },
      DefaultModelPayload,
      true,
      true
    )

    const response = await adapter.request('conversation_message', {
      request: createConversationRequest('request-conduit', 'conduit'),
    })

    assert.equal(eventOf(response, 'assistant.completed')?.text, 'CONDUIT_OK')
    assert.match(
      preparePayload.parent_message_id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu
    )
    assert.equal(preparePayload.messages, undefined)
    assert.equal(preparePayload.fork_from_shared_post, false)
    assert.equal(conversationHeaders['X-Conduit-Token'], 'conduit-token')
    assert.equal(conversationPayload.parent_message_id, preparePayload.parent_message_id)
    assert.match(conversationPayload.websocket_request_id, /^[0-9a-f-]{36}$/u)
    assert.deepEqual(conversationPayload.messages[0].metadata.selected_github_repos, [])
    assert.equal(conversationPayload.messages[0].metadata.selected_all_github_repos, false)
  })

  void test('uploads files and renders provider sources and generated images as events', async () => {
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
        conversationPayload = JSON.parse(String(init?.body || '{}'))
        return sse(
          '{"conversation_id":"conversation-media","message":{"id":"assistant-media","author":{"role":"assistant"},"content":{"parts":["MEDIA_OK",{"content_type":"image_asset_pointer","asset_pointer":"file-service://generated-image"}]},"metadata":{"content_references":[{"type":"webpage","url":"https://example.com/source","title":"Example Source"}]}}}'
        )
      }
      if (url === '/backend-api/files/generated-image/download')
        return new Response(new Uint8Array([1, 2, 3, 4]), {
          status: 200,
          headers: { 'Content-Type': 'image/png', 'Content-Length': '4' },
        })
      throw new Error(`unexpected request: ${url}`)
    })

    const response = await adapter.request('conversation_message', {
      request: createConversationRequest('request-media', 'inspect the image', {
        attachments: [
          {
            id: 'attachment-1',
            name: 'test.png',
            mediaType: 'image/png',
            size: 9,
            data: btoa('png-bytes'),
          },
        ],
      }),
    })

    assert.deepEqual(conversationPayload.messages[0].content.parts.slice(1), [
      { url: 'file-service://file-1' },
    ])
    assert.equal(eventOf(response, 'source.added')?.source?.url, 'https://example.com/source')
    assert.equal(eventOf(response, 'artifact.created')?.artifact?.mediaType, 'image/png')
    assert.equal(
      eventOf(response, 'artifact.created')?.artifact?.data,
      btoa(String.fromCharCode(1, 2, 3, 4))
    )
  })

  void test('maps deep research only from the direct ChatGPT capability control', async () => {
    let conversationPayload: any = null
    const adapter = await createNetworkAdapter(async (input, init) => {
      const url = String(input)
      if (url === '/api/auth/session') return Response.json({ user: {}, accessToken: 'token' })
      if (url === '/backend-api/sentinel/chat-requirements') return Response.json({})
      if (url === '/backend-api/f/conversation') {
        conversationPayload = JSON.parse(String(init?.body || '{}'))
        return sse(
          '{"conversation_id":"conversation-research","message":{"id":"assistant-research","author":{"role":"assistant"},"content":{"parts":["RESEARCH_OK"]}}}'
        )
      }
      throw new Error(`unexpected request: ${url}`)
    })

    await adapter.request('conversation_message', {
      request: createConversationRequest('request-research', 'research this', {
        binding: createBinding({ capabilityValues: { 'deep-research': true } }),
      }),
    })

    assert.deepEqual(conversationPayload.conversation_mode, { kind: 'deep_research' })
  })

  void test('maps ChatGPT web search and image generation through provider-native instructions', async () => {
    const conversationPayloads: any[] = []
    const adapter = await createNetworkAdapter(async (input, init) => {
      const url = String(input)
      if (url === '/api/auth/session') return Response.json({ user: {}, accessToken: 'token' })
      if (url === '/backend-api/sentinel/chat-requirements') return Response.json({})
      if (url === '/backend-api/f/conversation') {
        conversationPayloads.push(JSON.parse(String(init?.body || '{}')))
        return sse(
          `{"conversation_id":"conversation-capability","message":{"id":"assistant-${conversationPayloads.length}","author":{"role":"assistant"},"content":{"parts":["CAPABILITY_OK"]}}}`
        )
      }
      throw new Error(`unexpected request: ${url}`)
    })

    await adapter.request('conversation_message', {
      request: createConversationRequest('request-search', 'find current sources', {
        binding: createBinding({ capabilityValues: { 'web-search': true } }),
      }),
    })
    await adapter.request('conversation_message', {
      request: createConversationRequest('request-image', 'draw a lighthouse', {
        binding: createBinding({ capabilityValues: { 'image-generation': true } }),
      }),
    })

    assert.match(conversationPayloads[0].messages[0].content.parts[0], /Use ChatGPT web search/u)
    assert.match(
      conversationPayloads[1].messages[0].content.parts[0],
      /Use ChatGPT native image generation/u
    )
    assert.deepEqual(conversationPayloads[0].conversation_mode, { kind: 'primary_assistant' })
    assert.deepEqual(conversationPayloads[1].conversation_mode, { kind: 'primary_assistant' })
  })

  void test('discovers only the signed-in account models and context windows', async () => {
    const accountModelPayload = {
      default_model_slug: 'gpt-test-default',
      categories: [
        {
          supported_models: ['gpt-test-default'],
          default_model: 'gpt-test-default',
        },
      ],
      models: [
        ...DefaultModelPayload.models,
        {
          slug: 'gpt-hidden',
          title: 'GPT Hidden',
          max_tokens: 1_000_000,
        },
      ],
    }
    const adapter = await createNetworkAdapter(async (input) => {
      const url = String(input)
      if (url === '/api/auth/session')
        return Response.json({ user: { plan_type: 'pro' }, accessToken: 'token' })
      throw new Error(`unexpected request: ${url}`)
    }, accountModelPayload)

    const response = await adapter.request('provider_snapshot', null)
    assert.equal(response.value?.defaultModelId, 'gpt-test-default')
    assert.deepEqual(
      response.value?.models?.map((model: any) => model.id),
      ['gpt-test-default']
    )
    assert.equal(response.value?.models?.[0]?.contextWindow, 196_000)
    assert.deepEqual(
      response.value?.models?.[0]?.reasoning?.efforts?.map((effort: any) => effort.id),
      ['low', 'medium', 'high', 'xhigh']
    )
    assert.equal(
      adapter.modelRequests[0],
      '/backend-api/models?iim=false&is_gizmo=false&supports_model_picker_upgrade_presets=true'
    )
  })

  void test('cancels an in-flight direct provider request through AbortController', async () => {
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

    const send = adapter.request('conversation_message', {
      request: createConversationRequest('request-cancel', 'keep going'),
    })
    await new Promise((resolve) => setTimeout(resolve, 5))
    const cancelled = await adapter.request('cancel_conversation', {
      requestId: 'request-cancel',
    })
    assert.equal(cancelled.value?.ok, true)
    const result = await send
    assert.equal(result.value?.cancelled, true)
  })
})
