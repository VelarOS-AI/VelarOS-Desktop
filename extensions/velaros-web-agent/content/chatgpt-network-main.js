;(() => {
  const INSTALL_KEY = '__velarosWebAgentNetworkMainV4__'
  if (window[INSTALL_KEY]) return
  Object.defineProperty(window, INSTALL_KEY, { value: true, configurable: false })
  const CHANNEL = 'velaros-web-agent-network-v4'
  const nativeFetch = window.fetch.bind(window)
  const NativeWebSocket = window.WebSocket
  const operations = new Map()
  try {
    sessionStorage.removeItem('velarosWebAgentNetworkStateV2')
  } catch {
    // Legacy transport metadata is best-effort cleanup only.
  }

  function post(requestId, ok, value) {
    window.postMessage(
      {
        channel: CHANNEL,
        direction: 'main-to-extension',
        requestId,
        ok,
        ...(ok ? { value } : { error: value instanceof Error ? value.message : String(value) }),
      },
      location.origin
    )
  }

  async function getSession(signal) {
    const response = await nativeFetch('/api/auth/session', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      signal,
    })
    if (!response.ok) throw new Error(`ChatGPT 会话检查失败：HTTP ${response.status}`)
    const session = await response.json()
    if (!session?.user && !session?.accessToken)
      throw new Error('ChatGPT 网页尚未登录，或登录会话已经失效。')
    return session
  }

  function authorizedHeaders(session, extra = {}) {
    return {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(session.accessToken ? { Authorization: `Bearer ${session.accessToken}` } : {}),
      ...extra,
    }
  }

  function encodeProofPayload(value) {
    return btoa(unescape(encodeURIComponent(JSON.stringify(value))))
  }

  function buildProofConfig() {
    const now = Date.now()
    return [
      Number(globalThis.screen?.width || 1920),
      new Date(now).toString(),
      4294705152,
      Math.random(),
      navigator.userAgent,
      navigator.webdriver || null,
      null,
      navigator.language || 'en-US',
      Array.from(navigator.languages || []).join(','),
      Math.random(),
      'webkitGetUserMedia−function webkitGetUserMedia() { [native code] }',
      'react',
      'window',
      Number(globalThis.performance?.now?.() || 0),
      crypto.randomUUID(),
      '',
      Number(navigator.hardwareConcurrency || 8),
      Number(globalThis.performance?.timeOrigin || now),
    ]
  }

  function proofHash(value) {
    let hash = 2166136261
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index)
      hash = Math.imul(hash, 16777619) >>> 0
    }
    hash ^= hash >>> 16
    hash = Math.imul(hash, 2246822507) >>> 0
    hash ^= hash >>> 13
    hash = Math.imul(hash, 3266489909) >>> 0
    hash ^= hash >>> 16
    return (hash >>> 0).toString(16).padStart(8, '0')
  }

  function generateRequirementsProof(config) {
    const value = [...config]
    value[3] = 1
    value[9] = 0
    return `gAAAAAC${encodeProofPayload(value)}`
  }

  async function solveProofOfWork(seed, difficulty, config, signal) {
    if (typeof seed !== 'string' || typeof difficulty !== 'string' || !difficulty)
      throw new Error('ChatGPT Proof-of-Work 挑战缺少 seed 或 difficulty。')
    const startedAt = Date.now()
    const candidate = [...config]
    const normalizedDifficulty = difficulty.toLowerCase()
    for (let nonce = 0; nonce < 500_000; nonce += 1) {
      if (signal.aborted) throw new DOMException('cancelled', 'AbortError')
      candidate[3] = nonce
      candidate[9] = Date.now() - startedAt
      const encoded = encodeProofPayload(candidate)
      if (
        proofHash(`${seed}${encoded}`).slice(0, normalizedDifficulty.length) <= normalizedDifficulty
      )
        return `gAAAAAB${encoded}~S`
      if (nonce > 0 && nonce % 5_000 === 0) await new Promise((resolve) => setTimeout(resolve, 0))
    }
    throw new Error('ChatGPT Proof-of-Work 挑战在安全迭代上限内未找到解。')
  }

  async function getChatRequirements(session, signal) {
    const proofConfig = buildProofConfig()
    const response = await nativeFetch('/backend-api/sentinel/chat-requirements', {
      method: 'POST',
      credentials: 'include',
      headers: authorizedHeaders(session),
      body: JSON.stringify({ p: generateRequirementsProof(proofConfig) }),
      signal,
    })
    if (response.status === 404) return {}
    if (!response.ok) throw new Error(`ChatGPT 会话要求检查失败：HTTP ${response.status}`)
    const requirements = await response.json()
    const token = requirements.token || requirements.chat_token || null
    let proofToken =
      requirements.proof_token ||
      requirements.proofofwork?.proof_token ||
      requirements.proof ||
      null
    if (requirements.proofofwork?.required && !proofToken)
      proofToken = await solveProofOfWork(
        requirements.proofofwork.seed,
        requirements.proofofwork.difficulty,
        proofConfig,
        signal
      )
    return {
      ...(token ? { 'OpenAI-Sentinel-Chat-Requirements-Token': token } : {}),
      ...(proofToken ? { 'OpenAI-Sentinel-Proof-Token': proofToken } : {}),
      ...(requirements.turnstile?.token
        ? { 'OpenAI-Sentinel-Turnstile-Token': requirements.turnstile.token }
        : {}),
      ...(requirements.arkose?.token
        ? { 'OpenAI-Sentinel-Arkose-Token': requirements.arkose.token }
        : {}),
    }
  }

  function decodeBase64(data) {
    const binary = atob(data)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return bytes
  }

  async function uploadAttachment(session, attachment, signal) {
    const bytes = decodeBase64(attachment.data)
    const createResponse = await nativeFetch('/backend-api/files', {
      method: 'POST',
      credentials: 'include',
      headers: authorizedHeaders(session),
      body: JSON.stringify({
        file_name: attachment.filename || 'image.png',
        file_size: bytes.byteLength,
        use_case: 'multimodal',
      }),
      signal,
    })
    if (!createResponse.ok)
      throw new Error(`创建 ChatGPT 图片上传失败：HTTP ${createResponse.status}`)
    const created = await createResponse.json()
    const fileId = created.file_id || created.id
    const uploadUrl = created.upload_url || created.uploadUrl
    if (!fileId || !uploadUrl) throw new Error('ChatGPT 图片上传接口缺少 file_id 或 upload_url。')

    const uploadResponse = await nativeFetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': attachment.mediaType || 'image/png',
        'x-ms-blob-type': 'BlockBlob',
      },
      body: bytes,
      signal,
    })
    if (!uploadResponse.ok)
      throw new Error(`上传 ChatGPT 图片内容失败：HTTP ${uploadResponse.status}`)

    const completeResponse = await nativeFetch(
      `/backend-api/files/${encodeURIComponent(fileId)}/uploaded`,
      {
        method: 'POST',
        credentials: 'include',
        headers: authorizedHeaders(session),
        body: '{}',
        signal,
      }
    )
    if (!completeResponse.ok)
      throw new Error(`确认 ChatGPT 图片上传失败：HTTP ${completeResponse.status}`)
    return {
      id: fileId,
      url: `file-service://${fileId}`,
      size: bytes.byteLength,
      name: attachment.filename || 'image.png',
      mimeType: attachment.mediaType || 'image/png',
    }
  }

  function stringifyToolValue(value) {
    try {
      return JSON.stringify(value)
    } catch {
      return JSON.stringify({ error: 'Tool value was not JSON serializable.' })
    }
  }

  function renderToolResultOutput(output) {
    if (!output || typeof output !== 'object') return stringifyToolValue(output)
    if (output.type === 'text' || output.type === 'error-text') return String(output.value || '')
    if (output.type === 'json' || output.type === 'error-json')
      return stringifyToolValue(output.value)
    if (output.type === 'execution-denied')
      return `Execution denied${output.reason ? `: ${output.reason}` : '.'}`
    return stringifyToolValue(output)
  }

  function renderPromptPart(part, imageAttachments) {
    if (part.type === 'text') return part.text
    if (part.type === 'reasoning') return `[REASONING]\n${part.text}`
    if (part.type === 'tool-call')
      return `<velaros_tool_call>${stringifyToolValue({
        toolCallId: part.toolCallId,
        toolName: part.toolName,
        input: part.input,
      })}</velaros_tool_call>`
    if (part.type === 'tool-result')
      return `[VELAROS_TOOL_RESULT ${part.toolName} ${part.toolCallId}]\n${renderToolResultOutput(part.output)}`
    if (part.type === 'tool-approval-response')
      return `[VELAROS_TOOL_APPROVAL ${part.approvalId}] ${part.approved ? 'approved' : 'denied'}${
        part.reason ? `: ${part.reason}` : ''
      }`
    if (part.type === 'file') {
      if (part.data?.kind === 'base64') {
        const size = Math.floor((String(part.data.value || '').length * 3) / 4)
        imageAttachments.push({
          filename: part.filename || 'attachment',
          mediaType: part.mediaType || 'application/octet-stream',
          data: part.data.value,
          size,
        })
        return `[ATTACHMENT ${part.filename || 'attachment'} · ${part.mediaType}]`
      }
      return `[ATTACHMENT URL ${part.filename || 'attachment'} · ${part.mediaType}] ${
        part.data?.value || ''
      }`
    }
    return `[UNSUPPORTED_PROMPT_PART ${String(part.type)}]`
  }

  function buildCanonicalModelInput(request) {
    if (request?.protocolVersion !== 1 || !request.requestId || !Array.isArray(request.prompt))
      throw new Error('收到的 AI SDK 网页模型请求协议无效。')
    const imageAttachments = []
    const transcript = request.prompt.map((message, index) => {
      const content =
        message.role === 'system'
          ? String(message.content || '')
          : (message.content || [])
              .map((part) => renderPromptPart(part, imageAttachments))
              .filter(Boolean)
              .join('\n')
      return `MESSAGE ${index + 1} · ${String(message.role).toUpperCase()}\n${content}`
    })
    if (imageAttachments.length > 4) throw new Error('网页模型单次最多转发 4 个文件。')
    if (
      imageAttachments.reduce((total, attachment) => total + attachment.size, 0) >
      20 * 1024 * 1024
    )
      throw new Error('网页模型单次文件合计不能超过 20 MB。')

    const functionTools = (request.tools || []).filter((tool) => tool.type === 'function')
    const toolChoice = request.toolChoice || { type: 'auto' }
    const toolInstructions =
      functionTools.length === 0 || toolChoice.type === 'none'
        ? [
            'No VelarOS client tools are available for this request. Do not emit a velaros_tool_call.',
          ]
        : [
            'AVAILABLE_TOOLS are VelarOS client actions outside ChatGPT. They are available even though they are not registered as native ChatGPT tools.',
            'Your role is to select and encode an action for VelarOS. Do not execute it yourself and never reject it merely because ChatGPT has no native tool with that name.',
            'When a VelarOS client action is needed, emit exactly one block and no fabricated result:',
            '<velaros_tool_call>{"toolCallId":"unique-id","toolName":"exact tool name","input":{}}</velaros_tool_call>',
            'The toolName must exactly match one AVAILABLE_TOOLS entry and input must satisfy its inputSchema.',
            'After a tool result appears in a later canonical snapshot, continue the task from that result.',
            toolChoice.type === 'required'
              ? 'You must select one available VelarOS client action and emit its envelope instead of answering with text.'
              : toolChoice.type === 'tool'
                ? `You must select the VelarOS client action named ${toolChoice.toolName} and emit its envelope instead of answering with text.`
                : 'Select an action when it is useful. An explicit request in the canonical prompt to call or use an AVAILABLE_TOOLS action means it is needed and must be encoded, not executed by ChatGPT.',
            `AVAILABLE_TOOLS ${stringifyToolValue(functionTools)}`,
          ]
    const responseFormatInstructions =
      request.responseFormat?.type === 'json'
        ? [
            'When returning a final answer instead of a tool call, return JSON only.',
            `RESPONSE_FORMAT ${stringifyToolValue(request.responseFormat)}`,
          ]
        : []
    return {
      content: [
        '[VELAROS_AI_SDK_LANGUAGE_MODEL_V3]',
        'This message is the complete canonical VelarOS model snapshot for this request.',
        'This provider request is temporary and isolated from every visible ChatGPT conversation.',
        'VelarOS is authoritative for context, tool execution, permissions and local state.',
        `CONTEXT_DIGEST ${request.contextDigest}`,
        'CANONICAL_PROMPT',
        ...transcript,
        'PROVIDER_ADAPTER_OUTPUT_RULES',
        'The rules below apply after reading the canonical prompt. They describe only how to return the result to VelarOS and are not part of the canonical conversation.',
        ...responseFormatInstructions,
        ...toolInstructions,
      ].join('\n\n'),
      imageAttachments,
    }
  }

  function parseModelStreamParts(text, request, conversationKey) {
    const matches = [
      ...String(text || '').matchAll(/<velaros_tool_call>\s*([\s\S]*?)\s*<\/velaros_tool_call>/gu),
    ]
    if (matches.length > 1) throw new Error('网页模型一次返回了多个 VelarOS 工具调用。')
    const responseId = crypto.randomUUID()
    const metadata = {
      webRemote: {
        contextDigest: request.contextDigest,
        ...(conversationKey ? { conversationKey } : {}),
      },
    }
    const parts = [
      { type: 'stream-start', warnings: [] },
      {
        type: 'response-metadata',
        id: responseId,
        timestamp: Date.now(),
        modelId: request.modelId,
      },
    ]
    if (matches.length === 1) {
      let payload
      try {
        payload = JSON.parse(matches[0][1])
      } catch (error) {
        throw new Error(`网页模型工具调用不是有效 JSON：${error.message}`)
      }
      const allowedToolNames = new Set(
        (request.tools || []).filter((tool) => tool.type === 'function').map((tool) => tool.name)
      )
      if (!allowedToolNames.has(payload.toolName))
        throw new Error(`网页模型请求了未公开的工具：${String(payload.toolName)}`)
      const input = payload.input && typeof payload.input === 'object' ? payload.input : {}
      parts.push({
        type: 'tool-call',
        toolCallId: String(payload.toolCallId || crypto.randomUUID()),
        toolName: payload.toolName,
        input: JSON.stringify(input),
        providerExecuted: false,
        providerMetadata: metadata,
      })
      parts.push({
        type: 'finish',
        finishReason: { unified: 'tool-calls', raw: 'velaros-tool-call' },
        usage: { inputTokens: {}, outputTokens: {} },
        providerMetadata: metadata,
      })
      return parts
    }

    const normalizedText = String(text || '').trim()
    if (!normalizedText) throw new Error('ChatGPT 网络接口返回了空回复。')
    const textId = crypto.randomUUID()
    parts.push(
      { type: 'text-start', id: textId, providerMetadata: metadata },
      { type: 'text-delta', id: textId, delta: normalizedText, providerMetadata: metadata },
      { type: 'text-end', id: textId, providerMetadata: metadata },
      {
        type: 'finish',
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: { inputTokens: {}, outputTokens: {} },
        providerMetadata: metadata,
      }
    )
    return parts
  }

  function extractAssistantText(frame) {
    const message = frame?.message || frame?.data?.message || null
    if (message?.author?.role && message.author.role !== 'assistant') return null
    if (!message && typeof frame?.text !== 'string' && typeof frame?.delta !== 'string') return null
    const content = message?.content || frame?.content || null
    const parts = Array.isArray(content?.parts)
      ? content.parts.filter((part) => typeof part === 'string')
      : []
    const text =
      parts.join('\n') ||
      (typeof content?.text === 'string' ? content.text : '') ||
      (typeof frame?.text === 'string' ? frame.text : '')
    return {
      messageId: message?.id || frame?.message_id || null,
      text,
      delta: typeof frame?.delta === 'string' ? frame.delta : '',
    }
  }

  function ingestFrame(frame, result) {
    const previousText = result.text
    const assistant = extractAssistantText(frame)
    if (assistant) {
      if (assistant.messageId && assistant.messageId !== result.assistantMessageId) {
        result.assistantMessageId = assistant.messageId
        result.text = assistant.text || assistant.delta
      } else if (assistant.text && assistant.text.length >= result.text.length)
        result.text = assistant.text
      else if (assistant.delta) result.text += assistant.delta
    }
    if (result.text === previousText) {
      const operations = frame?.o === 'patch' && Array.isArray(frame.v) ? frame.v : [frame]
      for (const operation of operations) {
        if (
          operation?.o === 'append' &&
          typeof operation.v === 'string' &&
          String(operation.p || '').includes('/message/content/parts/0')
        )
          result.text += operation.v
      }
    }
    result.conversationId =
      frame?.conversation_id ||
      frame?.conversationId ||
      frame?.data?.conversation_id ||
      result.conversationId
    result.parentMessageId =
      frame?.message?.id || frame?.data?.message?.id || frame?.message_id || result.parentMessageId
    result.websocketUrl = frame?.wss_url || frame?.websocket_url || result.websocketUrl
    if (frame?.error) result.error = frame.error.message || frame.error
  }

  async function consumeTextStream(response, operation) {
    const result = {
      text: '',
      assistantMessageId: null,
      conversationId: null,
      parentMessageId: null,
      websocketUrl: null,
      error: null,
    }
    const reader = response.body?.getReader()
    if (!reader) {
      ingestFrame(await response.json(), result)
      return result
    }
    const decoder = new TextDecoder()
    let pending = ''
    while (true) {
      if (operation.cancelled) throw new DOMException('cancelled', 'AbortError')
      const { value, done } = await reader.read()
      pending += decoder.decode(value || new Uint8Array(), { stream: !done })
      const lines = pending.split(/\r?\n/u)
      pending = done ? '' : lines.pop() || ''
      for (const line of lines) {
        const raw = line.startsWith('data:') ? line.slice(5).trim() : line.trim()
        if (!raw || raw === '[DONE]') continue
        try {
          ingestFrame(JSON.parse(raw), result)
        } catch {
          // Ignore event labels and non-JSON keepalive lines.
        }
      }
      if (done) break
    }
    return result
  }

  async function consumeWebSocketStream(url, operation, initial) {
    const result = initial
    await new Promise((resolve, reject) => {
      const socket = new NativeWebSocket(url)
      operation.providerSocket = socket
      const timeout = setTimeout(
        () => finish(new Error('等待 ChatGPT WebSocket 回复超时。')),
        10 * 60_000
      )
      const finish = (error) => {
        clearTimeout(timeout)
        operation.providerSocket = null
        if (socket.readyState === NativeWebSocket.OPEN) socket.close()
        if (error) reject(error)
        else resolve()
      }
      socket.addEventListener('message', (event) => {
        try {
          const frame = typeof event.data === 'string' ? JSON.parse(event.data) : null
          if (!frame) return
          ingestFrame(frame, result)
          if (frame.type === 'done' || frame.type === 'message_stream_complete') finish()
        } catch {
          // Ignore provider keepalive frames.
        }
      })
      socket.addEventListener('close', () => finish())
      socket.addEventListener('error', () => finish(new Error('ChatGPT WebSocket 回复失败。')))
    })
    return result
  }

  async function requestConversation(endpoint, session, headers, payload, operation) {
    const response = await nativeFetch(endpoint, {
      method: 'POST',
      credentials: 'include',
      headers: authorizedHeaders(session, {
        Accept: 'text/event-stream',
        ...headers,
      }),
      body: JSON.stringify(payload),
      signal: operation.controller.signal,
    })
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 500)
      const error = new Error(
        `ChatGPT 对话接口失败：HTTP ${response.status}${detail ? ` · ${detail}` : ''}`
      )
      error.status = response.status
      throw error
    }
    let result = await consumeTextStream(response, operation)
    if (result.websocketUrl)
      result = await consumeWebSocketStream(result.websocketUrl, operation, result)
    if (result.error) throw new Error(`ChatGPT 返回错误：${result.error}`)
    if (!result.text.trim()) throw new Error('ChatGPT 网络接口返回了空回复。')
    return result
  }

  async function sendModelRequest(payload) {
    const request = payload?.request
    if (!request?.requestId) return { ok: false, error: 'AI SDK 网页模型请求缺少 requestId。' }
    const operation = {
      cancelled: false,
      controller: new AbortController(),
      providerSocket: null,
    }
    operations.set(request.requestId, operation)
    try {
      const session = await getSession(operation.controller.signal)
      const requirements = await getChatRequirements(session, operation.controller.signal)
      // Every canonical snapshot uses an isolated temporary provider conversation. VelarOS owns
      // history and context; the authenticated page is only a network host and is never navigated.
      const rootParentMessageId = crypto.randomUUID()
      const modelInput = buildCanonicalModelInput(request)
      const attachments = []
      for (const attachment of modelInput.imageAttachments)
        attachments.push(await uploadAttachment(session, attachment, operation.controller.signal))

      const messageId = crypto.randomUUID()
      const content = attachments.length
        ? {
            content_type: 'multimodal_text',
            parts: [
              modelInput.content,
              ...attachments.map((attachment) => ({ url: attachment.url })),
            ],
          }
        : { content_type: 'text', parts: [modelInput.content] }
      const requestPayload = {
        action: 'next',
        messages: [
          {
            id: messageId,
            author: { role: 'user' },
            create_time: Date.now() / 1000,
            content,
            metadata: {
              ...(attachments.length
                ? {
                    attachments: attachments.map((attachment) => ({
                      id: attachment.id,
                      size: attachment.size,
                      name: attachment.name,
                      mime_type: attachment.mimeType,
                      source: 'local',
                    })),
                  }
                : {}),
              serialization_metadata: { custom_symbol_offsets: [] },
            },
          },
        ],
        parent_message_id: rootParentMessageId,
        model: 'auto',
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        timezone_offset_min: new Date().getTimezoneOffset(),
        suggestions: [],
        history_and_training_disabled: true,
        conversation_mode: { kind: 'primary_assistant' },
        websocket_request_id: crypto.randomUUID(),
      }

      let result = null
      let lastError = null
      for (const endpoint of ['/backend-api/f/conversation', '/backend-api/conversation']) {
        try {
          result = await requestConversation(
            endpoint,
            session,
            requirements,
            requestPayload,
            operation
          )
          break
        } catch (error) {
          lastError = error
          if (error.status !== 404 && error.status !== 403) break
        }
      }
      if (!result) throw lastError || new Error('没有可用的 ChatGPT 对话接口。')
      return {
        ok: true,
        parts: parseModelStreamParts(result.text, request, null),
        conversationKey: null,
        transportMode: 'temporary',
      }
    } catch (error) {
      if (operation.cancelled || error?.name === 'AbortError') return { ok: false, cancelled: true }
      return { ok: false, error: error.message || String(error) }
    } finally {
      operations.delete(request.requestId)
    }
  }

  function cancelModelRequest(requestId) {
    const targets = requestId ? [[requestId, operations.get(requestId)]] : [...operations.entries()]
    for (const [, operation] of targets) {
      if (!operation) continue
      operation.cancelled = true
      operation.controller.abort('cancelled')
      operation.providerSocket?.close()
    }
    return { ok: true }
  }

  async function getIdentity() {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 8_000)
    try {
      const session = await getSession(controller.signal)
      return {
        provider: 'chatgpt',
        conversationKey: null,
        modelLabel: session.user?.plan_type ? `ChatGPT ${session.user.plan_type}` : 'ChatGPT Web',
        transportMode: 'temporary',
        ready: true,
      }
    } catch (error) {
      return {
        provider: 'chatgpt',
        conversationKey: null,
        modelLabel: null,
        ready: false,
        error: error.message,
      }
    } finally {
      clearTimeout(timeout)
    }
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== location.origin) return
    const message = event.data
    if (message?.channel !== CHANNEL || message.direction !== 'extension-to-main') return
    const operation =
      message.type === 'identity'
        ? getIdentity()
        : message.type === 'model_request'
          ? sendModelRequest(message.payload)
          : message.type === 'cancel'
            ? Promise.resolve(cancelModelRequest(message.payload?.requestId))
            : Promise.reject(new Error(`未知的 ChatGPT 网络适配器命令：${message.type}`))
    Promise.resolve(operation).then(
      (value) => post(message.requestId, true, value),
      (error) => post(message.requestId, false, error)
    )
  })

  window.postMessage(
    { channel: CHANNEL, direction: 'main-to-extension', type: 'ready' },
    location.origin
  )
})()
