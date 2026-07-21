// 用途：把网页 Agent 桥适配为 VelarOS 统一 AI SDK 模型提供方。
const ProtocolVersion = 1

function serializeData(data) {
  if (data instanceof URL) return { kind: 'url', value: data.toString() }
  if (typeof data === 'string') {
    if (data.startsWith('data:')) {
      const comma = data.indexOf(',')
      if (comma < 0) throw new Error('网页模型收到的 data URL 无效。')
      const metadata = data.slice(0, comma)
      const payload = data.slice(comma + 1)
      return {
        kind: 'base64',
        value: metadata.includes(';base64')
          ? payload
          : Buffer.from(decodeURIComponent(payload)).toString('base64'),
      }
    }
    return /^https?:/u.test(data) ? { kind: 'url', value: data } : { kind: 'base64', value: data }
  }
  if (data instanceof Uint8Array || Buffer.isBuffer(data)) {
    return { kind: 'base64', value: Buffer.from(data).toString('base64') }
  }
  throw new Error('网页模型只支持 URL、base64 字符串或 Uint8Array 文件内容。')
}

function serializePart(part) {
  if (!part || typeof part !== 'object') throw new Error('AI SDK prompt part 无效。')
  if (part.type === 'text' || part.type === 'reasoning') {
    return { type: part.type, text: String(part.text || '') }
  }
  if (part.type === 'file') {
    return {
      type: 'file',
      ...(part.filename ? { filename: String(part.filename) } : {}),
      mediaType: String(part.mediaType || 'application/octet-stream'),
      data: serializeData(part.data),
    }
  }
  if (part.type === 'tool-call') {
    return {
      type: 'tool-call',
      toolCallId: String(part.toolCallId),
      toolName: String(part.toolName),
      input: part.input,
      ...(part.providerExecuted ? { providerExecuted: true } : {}),
    }
  }
  if (part.type === 'tool-result') {
    return {
      type: 'tool-result',
      toolCallId: String(part.toolCallId),
      toolName: String(part.toolName),
      output: part.output,
    }
  }
  if (part.type === 'tool-approval-response') {
    return {
      type: 'tool-approval-response',
      approvalId: String(part.approvalId),
      approved: part.approved === true,
      ...(part.reason ? { reason: String(part.reason) } : {}),
    }
  }
  throw new Error(`网页模型暂不支持 AI SDK prompt part：${String(part.type)}`)
}

function serializePrompt(prompt) {
  return prompt.map((message) => {
    if (message.role === 'system') {
      return { role: 'system', content: String(message.content || '') }
    }
    return {
      role: message.role,
      content: (message.content || []).map(serializePart),
    }
  })
}

function serializeTools(tools) {
  if (!Array.isArray(tools)) return undefined
  return tools.map((tool) =>
    tool.type === 'function'
      ? {
          type: 'function',
          name: tool.name,
          ...(tool.description ? { description: tool.description } : {}),
          inputSchema: tool.inputSchema,
          ...(tool.inputExamples ? { inputExamples: tool.inputExamples } : {}),
          ...(typeof tool.strict === 'boolean' ? { strict: tool.strict } : {}),
        }
      : {
          type: 'provider',
          id: tool.id,
          name: tool.name,
          args: tool.args,
        }
  )
}

function hashString(value) {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

function createRequest(modelId, mode, factoryOptions, options) {
  const prompt = serializePrompt(options.prompt)
  const tools = serializeTools(options.tools)
  const responseFormat = options.responseFormat
    ? JSON.parse(JSON.stringify(options.responseFormat))
    : undefined
  const canonical = JSON.stringify({ prompt, tools, responseFormat })
  return {
    protocolVersion: ProtocolVersion,
    requestId: crypto.randomUUID(),
    sessionId: factoryOptions?.runtimeContext?.sessionId,
    modelId,
    mode,
    contextDigest: hashString(canonical),
    prompt,
    ...(tools ? { tools } : {}),
    ...(options.toolChoice ? { toolChoice: options.toolChoice } : {}),
    ...(responseFormat ? { responseFormat } : {}),
    settings: {
      maxOutputTokens: options.maxOutputTokens,
      temperature: options.temperature,
      stopSequences: options.stopSequences,
      topP: options.topP,
      topK: options.topK,
      presencePenalty: options.presencePenalty,
      frequencyPenalty: options.frequencyPenalty,
      seed: options.seed,
    },
    ...(options.providerOptions ? { providerOptions: options.providerOptions } : {}),
  }
}

function normalizeUsage(value) {
  const input = value?.inputTokens || {}
  const output = value?.outputTokens || {}
  return {
    inputTokens: {
      total: input.total,
      noCache: input.noCache,
      cacheRead: input.cacheRead,
      cacheWrite: input.cacheWrite,
    },
    outputTokens: {
      total: output.total,
      text: output.text,
      reasoning: output.reasoning,
    },
    ...(value?.raw ? { raw: value.raw } : {}),
  }
}

function normalizeStreamPart(part) {
  if (part.type === 'stream-start') return { ...part, warnings: part.warnings || [] }
  if (part.type === 'response-metadata' && part.timestamp) {
    return { ...part, timestamp: new Date(part.timestamp) }
  }
  if (part.type === 'finish') {
    return {
      ...part,
      usage: normalizeUsage(part.usage),
      finishReason: {
        unified: part.finishReason?.unified || 'other',
        raw: part.finishReason?.raw,
      },
    }
  }
  if (part.type === 'error') {
    return { type: 'error', error: new Error(String(part.error || '网页模型请求失败。')) }
  }
  return part
}

function emptyUsage() {
  return normalizeUsage(undefined)
}

function createWebRemoteLanguageModel(modelId, factoryOptions, helpers) {
  async function openHostStream(mode, options) {
    const request = createRequest(modelId, mode, factoryOptions, options)
    const hostStream = await helpers.host.openExternalAgentModelStream(request, options.abortSignal)
    return { request, hostStream }
  }

  return {
    specificationVersion: 'v3',
    provider: 'web-remote',
    modelId,
    supportedUrls: {},

    async doStream(options) {
      const { request, hostStream } = await openHostStream('stream', options)
      const reader = hostStream.getReader()
      const stream = new ReadableStream({
        async pull(controller) {
          try {
            const { value, done } = await reader.read()
            if (done) {
              controller.close()
              return
            }
            if (value.type === 'stream-part') {
              controller.enqueue(normalizeStreamPart(value.part))
              return
            }
            if (value.type === 'cancelled') {
              controller.error(new DOMException('The operation was aborted.', 'AbortError'))
              return
            }
            controller.enqueue({ type: 'error', error: new Error(value.error) })
          } catch (error) {
            controller.error(error)
          }
        },
        cancel(reason) {
          return reader.cancel(reason)
        },
      })
      return { stream, request: { body: request } }
    },

    async doGenerate(options) {
      const { request, hostStream } = await openHostStream('generate', options)
      const content = []
      const text = new Map()
      const reasoning = new Map()
      let finishReason = { unified: 'other', raw: undefined }
      let usage = emptyUsage()
      let warnings = []
      let response
      let providerMetadata

      for await (const event of hostStream) {
        if (event.type === 'cancelled') {
          throw new DOMException('The operation was aborted.', 'AbortError')
        }
        if (event.type === 'error') throw new Error(event.error)
        const part = normalizeStreamPart(event.part)
        if (part.type === 'stream-start') warnings = part.warnings
        else if (part.type === 'response-metadata') response = part
        else if (part.type === 'text-delta')
          text.set(part.id, (text.get(part.id) || '') + part.delta)
        else if (part.type === 'reasoning-delta')
          reasoning.set(part.id, (reasoning.get(part.id) || '') + part.delta)
        else if (part.type === 'tool-call') content.push(part)
        else if (part.type === 'finish') {
          finishReason = part.finishReason
          usage = part.usage
          providerMetadata = part.providerMetadata
        } else if (part.type === 'error') throw part.error
      }
      for (const value of reasoning.values())
        if (value) content.unshift({ type: 'reasoning', text: value })
      for (const value of text.values()) if (value) content.unshift({ type: 'text', text: value })
      return {
        content,
        finishReason,
        usage,
        warnings,
        request: { body: request },
        ...(response ? { response } : {}),
        ...(providerMetadata ? { providerMetadata } : {}),
      }
    },
  }
}

module.exports = {
  manifest: {
    id: 'web-remote',
    label: '网页远程',
    description: '通过标准 AI SDK 协议使用已登录的网页模型，VelarOS 统一管理上下文、工具和权限。',
    defaultBaseURL: 'http://127.0.0.1',
    defaultApiKey: 'extension-pairing',
    apiKeyOptional: true,
    baseURLConfigurable: false,
    enabledByDefault: true,
    defaultModel: 'chatgpt-web',
    models: [
      {
        id: 'chatgpt-web',
        label: 'ChatGPT Web',
        contextWindow: 128000,
        available: true,
      },
    ],
  },

  createLanguageModelFactory({ helpers }) {
    return (modelId, factoryOptions) =>
      createWebRemoteLanguageModel(modelId, factoryOptions, helpers)
  },

  async validate() {
    return { ok: true }
  },

  async listModels() {
    return [
      {
        id: 'chatgpt-web',
        label: 'ChatGPT Web',
        contextWindow: 128000,
        available: true,
      },
    ]
  },
}
