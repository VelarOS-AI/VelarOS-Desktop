;(() => {
  const INSTALL_KEY = '__velarosWebAgentNetworkMainV10__'
  if (window[INSTALL_KEY]) return
  Object.defineProperty(window, INSTALL_KEY, { value: true, configurable: false })
  const CHANNEL = 'velaros-web-agent-network-v10'
  const ADAPTER_BUILD_ID = 'chatgpt-network-v10'
  const nativeFetch = window.fetch.bind(window)
  const NativeWebSocket = window.WebSocket
  const PROOF_SESSION_ID = crypto.randomUUID()
  let observedAccessToken = null
  const operations = new Map()
  const extensionRequests = new Map()
  const providerSurfaceIds = new Map()
  const providerWorkspaceSelections = new Map()
  let pubSubClient = null
  let pubSubClientPromise = null
  let pubSubIdleTimer = null
  const MAX_OUTPUT_FILES = 4
  const MAX_OUTPUT_FILE_BYTES = 20 * 1024 * 1024
  const MODEL_SNAPSHOT_TTL_MS = 5 * 60_000
  const MODEL_CATALOG_ENDPOINTS = [
    '/backend-api/models?iim=false&is_gizmo=false&supports_model_picker_upgrade_presets=true',
    '/backend-api/models',
  ]
  const LEGACY_AUTO_MODEL_IDS = new Set(['auto', 'chatgpt-web'])
  let modelSnapshotCache = null
  let modelSnapshotPromise = null

  function toProviderMessageId(messageId) {
    const candidate = String(messageId || '').trim()
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(candidate))
      return candidate
    return crypto.randomUUID()
  }

  function buildClientContextualInfo() {
    const prefersDark = globalThis.matchMedia?.('(prefers-color-scheme: dark)')?.matches === true
    return {
      is_dark_mode: prefersDark,
      time_since_loaded: Math.max(
        0,
        Math.floor(Number(globalThis.performance?.now?.() || 0) / 1000)
      ),
      page_height: Math.max(0, Math.floor(Number(globalThis.innerHeight || 0))),
      page_width: Math.max(0, Math.floor(Number(globalThis.innerWidth || 0))),
      pixel_ratio: Math.max(1, Number(globalThis.devicePixelRatio || 1)),
      screen_height: Math.max(0, Math.floor(Number(globalThis.screen?.height || 0))),
      screen_width: Math.max(0, Math.floor(Number(globalThis.screen?.width || 0))),
    }
  }

  function readHeaderValue(headers, name) {
    if (!headers) return null
    if (typeof headers.get === 'function') return headers.get(name)
    const target = name.toLowerCase()
    if (Array.isArray(headers)) {
      const pair = headers.find(
        (entry) => Array.isArray(entry) && String(entry[0] || '').toLowerCase() === target
      )
      return pair ? String(pair[1] || '') : null
    }
    if (typeof headers === 'object') {
      const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === target)
      return key ? String(headers[key] || '') : null
    }
    return null
  }

  function observeAccessToken(input, init) {
    const authorization =
      readHeaderValue(init?.headers, 'authorization') ||
      readHeaderValue(input?.headers, 'authorization')
    const match = /^Bearer\s+(.+)$/iu.exec(String(authorization || '').trim())
    const token = match?.[1]?.trim()
    if (token && token.length <= 16_384 && token !== observedAccessToken) {
      observedAccessToken = token
      modelSnapshotCache = null
    }
  }

  try {
    window.fetch = (input, init) => {
      observeAccessToken(input, init)
      return isProviderConversationFetch(input, init)
        ? interceptProviderConversationFetch(input, init)
        : nativeFetch(input, init)
    }
  } catch {
    // The bridge still works through /api/auth/session when fetch is not replaceable.
  }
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

  function callExtension(eventType, payload, timeoutMs = 15_000) {
    const requestId = crypto.randomUUID()
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        extensionRequests.delete(requestId)
        reject(new Error('等待 VelarOS Kernel 响应超时。'))
      }, timeoutMs)
      extensionRequests.set(requestId, { resolve, reject, timeout })
      window.postMessage(
        {
          channel: CHANNEL,
          direction: 'main-to-extension',
          type: 'provider_surface_request',
          requestId,
          eventType,
          payload,
        },
        location.origin
      )
    })
  }

  function emitProviderSurfaceUi(payload) {
    window.postMessage(
      {
        channel: CHANNEL,
        direction: 'main-to-extension',
        type: 'provider_surface_ui',
        payload,
      },
      location.origin
    )
  }

  function createStreamResult() {
    return {
      text: '',
      assistantMessageId: null,
      conversationId: null,
      parentMessageId: null,
      websocketUrl: null,
      subscriptionTopicId: null,
      error: null,
      sources: new Map(),
      filePointers: new Set(),
      deltaDecoder: null,
    }
  }

  function parseSocketFrame(value) {
    if (typeof value !== 'string') return value
    const text = value.trim()
    if (!text || (!text.startsWith('{') && !text.startsWith('['))) return value
    try {
      return JSON.parse(text)
    } catch {
      return value
    }
  }

  async function getSession(signal) {
    const response = await nativeFetch('/api/auth/session', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      signal,
    })
    // Some long-lived ChatGPT profiles intermittently exceed this route's header
    // limit even though same-origin backend requests remain authenticated by Cookie.
    // Continue without exporting credentials and let the protected model/chat
    // endpoints perform the authoritative authentication check.
    if (response.status === 431) return { user: {}, accessToken: observedAccessToken }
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

  function normalizeReasoningEffort(value) {
    if (typeof value === 'string') {
      const id = value.trim()
      return id ? { id, label: id } : null
    }
    if (!value || typeof value !== 'object') return null
    const id = String(
      value.thinking_effort || value.id || value.value || value.slug || value.name || ''
    ).trim()
    if (!id) return null
    const label = String(
      value.short_label ||
        value.full_label ||
        value.mobile_full_label ||
        value.title ||
        value.label ||
        value.name ||
        id
    ).trim()
    return { id, label: label || id }
  }

  function readModelReference(value) {
    if (typeof value === 'string') return value.trim()
    if (!value || typeof value !== 'object') return ''
    return String(value.model_slug || value.slug || value.id || '').trim()
  }

  function collectPickerModelIds(payload) {
    const ids = new Set()
    for (const category of Array.isArray(payload?.categories) ? payload.categories : []) {
      if (!category || typeof category !== 'object' || category.disabled_by_admin === true) continue
      for (const raw of Array.isArray(category.supported_models) ? category.supported_models : []) {
        const id = readModelReference(raw)
        if (id) ids.add(id)
      }
      const defaultModel = readModelReference(category.default_model)
      if (defaultModel) ids.add(defaultModel)
    }
    for (const version of Array.isArray(payload?.versions) ? payload.versions : []) {
      if (!version || typeof version !== 'object' || version.enabled === false) continue
      for (const raw of Array.isArray(version.slugs) ? version.slugs : []) {
        const id = readModelReference(raw)
        if (id) ids.add(id)
      }
      for (const preset of Array.isArray(version.intelligence_presets)
        ? version.intelligence_presets
        : []) {
        if (!preset || typeof preset !== 'object' || preset.preset_type !== 'available') continue
        const id = readModelReference(preset.model_slug)
        if (id) ids.add(id)
      }
    }
    return ids
  }

  function collectModelReasoningEfforts(payload, model) {
    const values = [...(Array.isArray(model.thinking_efforts) ? model.thinking_efforts : [])]
    const modelId = String(model.slug || model.id || '').trim()
    for (const version of Array.isArray(payload?.versions) ? payload.versions : []) {
      if (!version || typeof version !== 'object' || version.enabled === false) continue
      for (const preset of Array.isArray(version.intelligence_presets)
        ? version.intelligence_presets
        : []) {
        if (
          preset?.preset_type === 'available' &&
          readModelReference(preset.model_slug) === modelId &&
          preset.thinking_effort
        )
          values.push(preset.thinking_effort)
      }
    }
    return values
  }

  function resolveEffortByPattern(efforts, pattern) {
    return efforts.find((effort) => pattern.test(`${effort.id} ${effort.label}`.toLowerCase()))?.id
  }

  function createReasoningLevelMap(efforts, configurable) {
    if (!configurable || efforts.length === 0) return {}
    const off = resolveEffortByPattern(
      efforts,
      /(?:^|[_\s-])(off|none|instant|minimal)(?:$|[_\s-])/u
    )
    const low =
      resolveEffortByPattern(efforts, /(?:^|[_\s-])(low|light|fast)(?:$|[_\s-])/u) || efforts[0]?.id
    const medium =
      resolveEffortByPattern(efforts, /(?:^|[_\s-])(medium|balanced|standard)(?:$|[_\s-])/u) ||
      efforts[Math.floor((efforts.length - 1) / 2)]?.id
    const high =
      resolveEffortByPattern(efforts, /(?:^|[_\s-])high(?:$|[_\s-])/u) ||
      efforts[Math.max(0, efforts.length - 2)]?.id ||
      efforts.at(-1)?.id
    const ultra =
      resolveEffortByPattern(
        efforts,
        /(?:xhigh|extra[_\s-]?high|very[_\s-]?high|ultra|max(?:imum)?)/u
      ) || efforts.at(-1)?.id
    return {
      off: off || null,
      ...(low ? { low } : {}),
      ...(medium ? { medium } : {}),
      ...(high ? { high } : {}),
      ...(ultra ? { ultra } : {}),
    }
  }

  function normalizeModelCapabilities(model) {
    const values = [
      ...(Array.isArray(model.enabled_tools) ? model.enabled_tools : []),
      ...(Array.isArray(model.product_features) ? model.product_features : []),
      ...(Array.isArray(model.tags) ? model.tags : []),
    ].map((value) => String(value).toLowerCase())
    const includes = (pattern) => values.some((value) => pattern.test(value))
    const capabilities = [
      { kind: 'language.generate', execution: 'provider', optional: false, streaming: true },
    ]
    if (includes(/(?:browse|search|web)/u))
      capabilities.push({
        kind: 'web.search',
        execution: 'provider',
        optional: true,
        streaming: false,
      })
    if (includes(/(?:deep.?research|research)/u))
      capabilities.push({
        kind: 'research.deep',
        execution: 'provider',
        optional: true,
        streaming: true,
      })
    if (includes(/(?:image|dall.?e)/u))
      capabilities.push({
        kind: 'image.generate',
        execution: 'provider',
        optional: true,
        outputMediaTypes: ['image/png', 'image/webp'],
      })
    return capabilities
  }

  function normalizeProviderSnapshot(payload) {
    const pickerModelIds = collectPickerModelIds(payload)
    const rawModels = (Array.isArray(payload?.models) ? payload.models : []).filter((model) => {
      if (pickerModelIds.size === 0) return true
      return pickerModelIds.has(String(model?.slug || model?.id || '').trim())
    })
    const models = rawModels.flatMap((model) => {
      if (!model || typeof model !== 'object') return []
      const id = String(model.slug || model.id || '').trim()
      const label = String(model.title || model.label || id).trim() || id
      const contextWindow = Number(model.max_tokens || model.maxTokens || model.context_window || 0)
      if (!id || !Number.isFinite(contextWindow) || contextWindow <= 0) return []
      const efforts = collectModelReasoningEfforts(payload, model)
        .map(normalizeReasoningEffort)
        .filter(Boolean)
        .filter(
          (effort, index, list) => list.findIndex((entry) => entry.id === effort.id) === index
        )
      const configurable =
        model.configurable_thinking_effort === true ||
        model.configurableThinkingEffort === true ||
        efforts.length > 1
      const defaultEffort = String(
        model.default_thinking_effort || model.defaultThinkingEffort || ''
      ).trim()
      return [
        {
          id,
          label,
          contextWindow: Math.floor(contextWindow),
          available:
            model.available !== false && model.enabled !== false && model.is_available !== false,
          capabilities: normalizeModelCapabilities(model),
          reasoning:
            efforts.length || configurable
              ? {
                  configurable,
                  efforts,
                  defaultEffort: defaultEffort || null,
                  levelMap: createReasoningLevelMap(efforts, configurable),
                }
              : null,
        },
      ]
    })
    if (models.length === 0) throw new Error('ChatGPT 模型接口没有返回可用模型。')
    const requestedDefault = String(
      payload?.default_model_slug || payload?.defaultModelSlug || ''
    ).trim()
    const defaultModelId =
      models.find((model) => model.id === requestedDefault && model.available)?.id ||
      models.find((model) => model.available)?.id ||
      models[0].id
    const revisionPayload = models.map((model) => ({
      id: model.id,
      contextWindow: model.contextWindow,
      available: model.available,
      reasoning: model.reasoning,
    }))
    return {
      provider: 'chatgpt',
      revision: proofHash(
        JSON.stringify({
          adapterBuildId: ADAPTER_BUILD_ID,
          defaultModelId,
          models: revisionPayload,
        })
      ),
      defaultModelId,
      models,
      fetchedAt: Date.now(),
    }
  }

  async function getProviderSnapshot(session, signal, force = false) {
    if (
      !force &&
      modelSnapshotCache &&
      Date.now() - modelSnapshotCache.fetchedAt < MODEL_SNAPSHOT_TTL_MS
    )
      return modelSnapshotCache
    if (!force && modelSnapshotPromise) return modelSnapshotPromise
    const operation = (async () => {
      const activeSession = session || (await getSession(signal))
      let lastError = null
      for (const endpoint of MODEL_CATALOG_ENDPOINTS) {
        try {
          const response = await nativeFetch(endpoint, {
            method: 'GET',
            credentials: 'include',
            cache: 'no-store',
            headers: authorizedHeaders(activeSession),
            signal,
          })
          if (!response.ok) throw new Error(`ChatGPT 模型目录获取失败：HTTP ${response.status}`)
          const snapshot = normalizeProviderSnapshot(await response.json())
          modelSnapshotCache = snapshot
          return snapshot
        } catch (error) {
          lastError = error
          if (signal?.aborted) throw error
        }
      }
      throw lastError || new Error('ChatGPT 模型目录获取失败。')
    })()
    modelSnapshotPromise = operation
    try {
      return await operation
    } finally {
      if (modelSnapshotPromise === operation) modelSnapshotPromise = null
    }
  }

  function resolveRequestedModel(snapshot, requestedModelId) {
    const requested = String(requestedModelId || '').trim()
    const modelId = LEGACY_AUTO_MODEL_IDS.has(requested) ? snapshot.defaultModelId : requested
    const model = snapshot.models.find(
      (candidate) => candidate.id === modelId && candidate.available
    )
    if (!model) throw new Error(`当前 ChatGPT 网页账号不支持模型：${requested || '(empty)'}`)
    return model
  }

  function encodeProofPayload(value) {
    return btoa(unescape(encodeURIComponent(JSON.stringify(value))))
  }

  function randomEntry(values) {
    return values[Math.floor(Math.random() * values.length)]
  }

  function navigatorProofEntry() {
    const key = randomEntry(Object.keys(Object.getPrototypeOf(navigator)))
    try {
      return `${key}−${navigator[key].toString()}`
    } catch {
      return String(key)
    }
  }

  function buildProofConfig() {
    const scriptSources = Array.from(document.scripts || [])
      .map((script) => script?.src)
      .filter(Boolean)
    const buildMatch = scriptSources
      .map((source) => source?.match('c/[^/]*/_'))
      .find((match) => match?.length)
    return [
      Number(globalThis.screen?.width || 0) + Number(globalThis.screen?.height || 0),
      String(new Date()),
      globalThis.performance?.memory?.jsHeapSizeLimit,
      Math.random(),
      navigator.userAgent,
      randomEntry(scriptSources),
      buildMatch?.[0] || document.documentElement?.getAttribute?.('data-build'),
      navigator.language || 'en-US',
      navigator.languages?.join(','),
      Math.random(),
      navigatorProofEntry(),
      randomEntry(Object.keys(document)),
      randomEntry(Object.keys(window)),
      Number(globalThis.performance?.now?.() || 0),
      PROOF_SESSION_ID,
      [...new URLSearchParams(window.location.search).keys()].join(','),
      Number(navigator.hardwareConcurrency || 8),
      Number(globalThis.performance?.timeOrigin || Date.now()),
      Number('ai' in window),
      Number('createPRNG' in window),
      Number('cache' in window),
      Number('data' in window),
      Number('solana' in window),
      Number('dump' in window),
      Number('InstallTrigger' in window),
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
    const startedAt = performance.now()
    const value = [...config]
    value[3] = 1
    value[9] = performance.now() - startedAt
    return `gAAAAAC${encodeProofPayload(value)}`
  }

  async function solveProofOfWork(seed, difficulty, config, signal) {
    if (typeof seed !== 'string' || typeof difficulty !== 'string' || !difficulty)
      throw new Error('ChatGPT Proof-of-Work 挑战缺少 seed 或 difficulty。')
    const startedAt = performance.now()
    const candidate = [...config]
    const normalizedDifficulty = difficulty.toLowerCase()
    for (let nonce = 0; nonce < 500_000; nonce += 1) {
      if (signal.aborted) throw new DOMException('cancelled', 'AbortError')
      candidate[3] = nonce
      candidate[9] = Math.round(performance.now() - startedAt)
      const encoded = encodeProofPayload(candidate)
      if (
        proofHash(`${seed}${encoded}`).slice(0, normalizedDifficulty.length) <= normalizedDifficulty
      )
        return `gAAAAAB${encoded}~S`
      if (nonce > 0 && nonce % 5_000 === 0) await new Promise((resolve) => setTimeout(resolve, 0))
    }
    throw new Error('ChatGPT Proof-of-Work 挑战在安全迭代上限内未找到解。')
  }

  function conversationTelemetry() {
    const fallback = '[1,null]'
    const sdk = window.SentinelSDK
    if (!sdk?.token) return fallback
    try {
      Promise.resolve(sdk.token('conversation')).catch(() => {})
      return sdk.timing?.() || fallback
    } catch {
      return fallback
    }
  }

  function requirementsHeaders(requirements, enforcement = {}) {
    const token = requirements?.token || requirements?.chat_token || null
    const prepareToken = requirements?.prepare_token || null
    return {
      ...(token
        ? { 'OpenAI-Sentinel-Chat-Requirements-Token': token }
        : prepareToken
          ? { 'OpenAI-Sentinel-Chat-Requirements-Prepare-Token': prepareToken }
          : {}),
      ...(enforcement.proofToken ? { 'OpenAI-Sentinel-Proof-Token': enforcement.proofToken } : {}),
      ...(enforcement.turnstileToken
        ? { 'OpenAI-Sentinel-Turnstile-Token': enforcement.turnstileToken }
        : {}),
      'OAI-Telemetry': conversationTelemetry(),
    }
  }

  async function getLegacyChatRequirements(session, signal, proofConfig) {
    const response = await nativeFetch('/backend-api/sentinel/chat-requirements', {
      method: 'POST',
      credentials: 'include',
      headers: authorizedHeaders(session),
      body: JSON.stringify({ p: generateRequirementsProof(proofConfig) }),
      signal,
    })
    if (!response.ok) throw new Error(`ChatGPT 会话要求检查失败：HTTP ${response.status}`)
    const requirements = await response.json()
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
    return requirementsHeaders(requirements, {
      proofToken,
      turnstileToken: requirements.turnstile?.token || null,
    })
  }

  async function getChatRequirements(session, signal) {
    const proofConfig = buildProofConfig()
    const prepareResponse = await nativeFetch('/backend-api/sentinel/chat-requirements/prepare', {
      method: 'POST',
      credentials: 'include',
      headers: authorizedHeaders(session),
      body: JSON.stringify({ p: generateRequirementsProof(proofConfig) }),
      signal,
    })
    if (prepareResponse.status === 404)
      return getLegacyChatRequirements(session, signal, proofConfig)
    if (!prepareResponse.ok) throw new Error(`ChatGPT 会话准备失败：HTTP ${prepareResponse.status}`)
    const prepared = await prepareResponse.json()
    if (prepared.force_login) throw new Error('ChatGPT 网页登录会话已失效。')

    let proofToken =
      prepared.proof_token || prepared.proofofwork?.proof_token || prepared.proof || null
    if (prepared.proofofwork?.required && !proofToken)
      proofToken = await solveProofOfWork(
        prepared.proofofwork.seed,
        prepared.proofofwork.difficulty,
        proofConfig,
        signal
      )
    const turnstileToken = prepared.turnstile?.token || prepared.turnstile_token || null

    if (prepared.token || !prepared.prepare_token)
      return requirementsHeaders(prepared, { proofToken, turnstileToken })

    const finalizeResponse = await nativeFetch('/backend-api/sentinel/chat-requirements/finalize', {
      method: 'POST',
      credentials: 'include',
      headers: authorizedHeaders(session),
      body: JSON.stringify({
        prepare_token: prepared.prepare_token,
        ...(proofToken ? { proofofwork: proofToken } : {}),
        ...(turnstileToken ? { turnstile: turnstileToken } : {}),
      }),
      signal,
    })
    if (!finalizeResponse.ok)
      throw new Error(`ChatGPT 会话验证失败：HTTP ${finalizeResponse.status}`)
    const finalized = { ...prepared, ...(await finalizeResponse.json()) }
    return requirementsHeaders(finalized, { proofToken, turnstileToken })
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

  function extractAssistantText(frame) {
    const message = frame?.message || frame?.data?.message || (frame?.author ? frame : null)
    if (message?.author?.role && message.author.role !== 'assistant') return null
    if (!message && typeof frame?.text !== 'string' && typeof frame?.delta !== 'string') return null
    const content = message?.content || frame?.content || null
    const parts = Array.isArray(content?.parts)
      ? content.parts
          .map((part) => {
            if (typeof part === 'string') return part
            if (!part || typeof part !== 'object') return ''
            const kind = String(part.type || part.content_type || '').toLowerCase()
            if (kind.includes('reasoning')) return ''
            return typeof part.text === 'string'
              ? part.text
              : typeof part.content === 'string'
                ? part.content
                : typeof part.value === 'string'
                  ? part.value
                  : ''
          })
          .filter(Boolean)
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

  function collectFrameArtifacts(value, result, depth = 0, seen = new Set()) {
    if (!value || typeof value !== 'object' || depth > 7 || seen.has(value)) return
    seen.add(value)
    if (Array.isArray(value)) {
      for (const entry of value) collectFrameArtifacts(entry, result, depth + 1, seen)
      return
    }
    const kind = String(value.type || value.content_type || value.source_type || '').toLowerCase()
    const url = typeof value.url === 'string' ? value.url : null
    if (
      url?.startsWith('https://') &&
      (kind.includes('web') ||
        kind.includes('citation') ||
        kind.includes('source') ||
        typeof value.title === 'string')
    ) {
      result.sources.set(url, {
        id: String(value.id || `web-${proofHash(url)}`),
        url,
        ...(typeof value.title === 'string' && value.title.trim()
          ? { title: value.title.trim() }
          : {}),
      })
    }
    const pointer =
      typeof value.asset_pointer === 'string'
        ? value.asset_pointer
        : typeof value.file_pointer === 'string'
          ? value.file_pointer
          : kind.includes('image') && typeof value.url === 'string'
            ? value.url
            : null
    if (
      pointer &&
      (pointer.startsWith('file-service://') ||
        pointer.startsWith('sediment://') ||
        pointer.startsWith('https://'))
    )
      result.filePointers.add(pointer)
    for (const entry of Object.values(value)) collectFrameArtifacts(entry, result, depth + 1, seen)
  }

  function ingestFrame(frame, result, depth = 0, seen = new Set()) {
    if (depth > 8 || frame == null) return
    if (typeof frame === 'string') {
      const parsed = parseSocketFrame(frame)
      if (parsed !== frame) ingestFrame(parsed, result, depth + 1, seen)
      return
    }
    if (typeof frame !== 'object' || seen.has(frame)) return
    seen.add(frame)
    if (Array.isArray(frame)) {
      for (const entry of frame) ingestFrame(entry, result, depth + 1, seen)
      return
    }
    collectFrameArtifacts(frame, result)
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
          String(operation.p || '').includes('/message/content/') &&
          !String(operation.p || '')
            .toLowerCase()
            .includes('reasoning')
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
    if (frame?.type === 'subscribe_ws_topic' && typeof frame?.topic_id === 'string')
      result.subscriptionTopicId = frame.topic_id
    if (frame?.error) result.error = frame.error.message || frame.error
    for (const key of ['data', 'event', 'payload', 'body', 'response', 'options']) {
      if (frame[key] != null) ingestFrame(frame[key], result, depth + 1, seen)
    }
  }

  async function consumeTextStream(response, operation) {
    const result = createStreamResult()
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
        30 * 60_000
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

  function dispatchPubSubPayload(client, topicId, payload) {
    for (const handler of client.topics.get(topicId) ?? []) handler.onMessage(payload)
  }

  function closePubSubClient(client, error) {
    if (pubSubClient === client) pubSubClient = null
    for (const handlers of [...client.topics.values()]) {
      for (const handler of [...handlers])
        handler.onError(error || new Error('ChatGPT 实时通道已断开。'))
    }
    client.topics.clear()
  }

  async function createPubSubClient(session) {
    let response = await nativeFetch('/backend-api/celsius/ws/user', {
      method: 'GET',
      credentials: 'include',
      headers: authorizedHeaders(session),
    })
    // A large ChatGPT Cookie header can exceed this endpoint's limit even when
    // the page has already exposed a valid in-memory Bearer token. Retry this
    // descriptor request without Cookie; the token is never persisted or sent
    // outside chatgpt.com.
    if (response.status === 431 && session?.accessToken)
      response = await nativeFetch('/backend-api/celsius/ws/user', {
        method: 'GET',
        credentials: 'omit',
        headers: authorizedHeaders(session),
      })
    if (!response.ok) throw new Error(`获取 ChatGPT 实时通道失败：HTTP ${response.status}`)
    const descriptor = await response.json()
    const socketUrl = String(descriptor?.websocket_url || '').trim()
    if (!socketUrl.startsWith('wss://')) throw new Error('ChatGPT 实时通道地址无效。')
    return new Promise((resolve, reject) => {
      const socket = new NativeWebSocket(socketUrl)
      const client = {
        socket,
        nextCommandId: 1,
        topics: new Map(),
        sendCommand(command) {
          if (socket.readyState !== NativeWebSocket.OPEN)
            throw new Error('ChatGPT 实时通道尚未连接。')
          socket.send(JSON.stringify([{ id: client.nextCommandId++, command }]))
        },
      }
      let opened = false
      const timeout = setTimeout(() => {
        if (!opened) {
          socket.close()
          reject(new Error('连接 ChatGPT 实时通道超时。'))
        }
      }, 10_000)
      socket.addEventListener('open', () => {
        opened = true
        clearTimeout(timeout)
        try {
          client.sendCommand({
            type: 'connect',
            presence: { type: 'presence', state: 'background' },
          })
          resolve(client)
        } catch (error) {
          reject(error)
        }
      })
      socket.addEventListener('message', (event) => {
        const parsed = parseSocketFrame(event?.data)
        const frames = Array.isArray(parsed) ? parsed : parsed ? [parsed] : []
        for (const frame of frames) {
          if (frame?.type === 'message' && typeof frame?.topic_id === 'string')
            dispatchPubSubPayload(client, frame.topic_id, frame.payload)
          const reply = frame?.reply
          if (reply?.type === 'subscribe' && typeof reply?.topic_id === 'string') {
            for (const catchup of Array.isArray(reply.catchups) ? reply.catchups : [])
              dispatchPubSubPayload(client, reply.topic_id, catchup?.payload)
          }
        }
      })
      socket.addEventListener('close', () => {
        clearTimeout(timeout)
        closePubSubClient(client)
        if (!opened) reject(new Error('ChatGPT 实时通道连接失败。'))
      })
      socket.addEventListener('error', () => {
        if (!opened) reject(new Error('ChatGPT 实时通道连接失败。'))
      })
    })
  }

  async function getPubSubClient(session) {
    if (pubSubClient?.socket?.readyState === NativeWebSocket.OPEN) return pubSubClient
    if (!pubSubClientPromise) {
      pubSubClientPromise = createPubSubClient(session)
        .then((client) => {
          pubSubClient = client
          return client
        })
        .finally(() => {
          pubSubClientPromise = null
        })
    }
    return pubSubClientPromise
  }

  async function subscribePubSubTopic(session, topicId, handler) {
    const client = await getPubSubClient(session)
    clearTimeout(pubSubIdleTimer)
    const handlers = client.topics.get(topicId) ?? new Set()
    handlers.add(handler)
    client.topics.set(topicId, handlers)
    // Match ChatGPT's live topic subscription. Supplying offset "0" requests an
    // all-history recovery, whose bounded catchup can end before the latest text
    // deltas and leave only the beginning of an otherwise successful response.
    client.sendCommand({ type: 'subscribe', topic_id: topicId })
    let active = true
    return () => {
      if (!active) return
      active = false
      const currentHandlers = client.topics.get(topicId)
      currentHandlers?.delete(handler)
      if (currentHandlers?.size === 0) {
        client.topics.delete(topicId)
        if (client.socket.readyState === NativeWebSocket.OPEN)
          client.sendCommand({ type: 'unsubscribe', topic_id: topicId })
      }
      if (client.topics.size === 0) {
        clearTimeout(pubSubIdleTimer)
        pubSubIdleTimer = setTimeout(() => {
          if (client.topics.size === 0 && client.socket.readyState === NativeWebSocket.OPEN)
            client.socket.close()
        }, 30_000)
      }
    }
  }

  function normalizeDelta(raw, previous = null) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new Error('ChatGPT v1 增量格式无效。')
    const delta = { ...raw }
    for (const [field, short] of [
      ['channel', 'c'],
      ['path', 'p'],
      ['op', 'o'],
      ['value', 'v'],
    ]) {
      if (short in delta) {
        delta[field] = delta[short]
        delete delta[short]
      } else if (field !== 'value' && !(field in delta) && previous) delta[field] = previous[field]
    }
    if (delta.op === 'patch' && Array.isArray(delta.value))
      delta.value = delta.value.map((entry) => normalizeDelta(entry))
    return delta
  }

  function jsonPointerSegments(path) {
    const value = String(path || '')
    if (!value) return ['__root']
    return [
      '__root',
      ...value
        .replace(/^\//u, '')
        .split('/')
        .map((segment) => segment.replace(/~1/gu, '/').replace(/~0/gu, '~'))
        .map((segment) => (/^(?:0|[1-9]\d*)$/u.test(segment) ? Number(segment) : segment)),
    ]
  }

  function applyDeltaOperation(root, delta) {
    const wrapper = { __root: root }
    const segments = jsonPointerSegments(delta.path)
    let target = wrapper
    for (let index = 0; index < segments.length - 1; index += 1) {
      const segment = segments[index]
      if (target[segment] === undefined)
        target[segment] = typeof segments[index + 1] === 'number' ? [] : {}
      target = target[segment]
    }
    const key = segments.at(-1)
    switch (delta.op) {
      case 'patch':
        for (const nested of delta.value || [])
          target[key] = applyDeltaOperation(target[key], nested)
        break
      case 'add':
        if (Array.isArray(target)) target.splice(key, 0, delta.value)
        else target[key] = delta.value
        break
      case 'remove':
        if (Array.isArray(target)) target.splice(key, 1)
        else delete target[key]
        break
      case 'replace':
        target[key] = delta.value
        break
      case 'append':
        if (typeof target[key] === 'string') target[key] += delta.value
        else if (Array.isArray(target[key]))
          target[key].push(...(Array.isArray(delta.value) ? delta.value : [delta.value]))
        else if (
          target[key] &&
          typeof target[key] === 'object' &&
          delta.value &&
          typeof delta.value === 'object' &&
          !Array.isArray(delta.value)
        )
          Object.assign(target[key], delta.value)
        else target[key] = delta.value
        break
      case 'truncate':
        if (typeof target[key] === 'string') target[key] = target[key].substring(0, delta.value)
        else if (Array.isArray(target[key])) target[key].length = delta.value
        break
      default:
        throw new Error(`ChatGPT v1 增量操作不支持：${String(delta.op)}`)
    }
    return wrapper.__root
  }

  function ingestStreamEvent(eventName, rawData, result) {
    const raw = String(rawData || '').trim()
    if (!raw || raw === '[DONE]') return
    if (eventName === 'delta_encoding') {
      if (JSON.parse(raw) !== 'v1') throw new Error('ChatGPT 返回了不支持的增量编码。')
      result.deltaDecoder = createV1DeltaDecoder()
      return
    }
    if (eventName === 'delta') {
      // Requests explicitly advertise v1 in supported_encodings. ChatGPT's current
      // PubSub stream may therefore omit the redundant delta_encoding event and
      // start directly with delta. Treat that as implicit v1 instead of abandoning
      // an otherwise valid tool-call turn before it can reach Kernel.
      if (!result.deltaDecoder) result.deltaDecoder = createV1DeltaDecoder()
      const delta = normalizeDelta(JSON.parse(raw), result.deltaDecoder.previous)
      result.deltaDecoder.previous = delta
      // Channel keys are opaque. Current ChatGPT streams may use named channels;
      // coercing them to Number collapses every name into the same NaN bucket.
      const channel = delta.channel ?? 0
      const decoded = applyDeltaOperation(result.deltaDecoder.roots.get(channel), delta)
      result.deltaDecoder.roots.set(channel, decoded)
      ingestFrame(decoded, result)
      return
    }
    ingestFrame(JSON.parse(raw), result)
  }

  function createV1DeltaDecoder() {
    return {
      previous: { channel: 0, op: 'add', path: '', value: undefined },
      roots: new Map(),
    }
  }

  function ingestEncodedStreamItem(encodedItem, result) {
    const text = String(encodedItem || '').replace(/\\r\\n/gu, '\n')
    let eventName = ''
    let dataLines = []
    const flush = () => {
      if (dataLines.length) ingestStreamEvent(eventName, dataLines.join('\n'), result)
      eventName = ''
      dataLines = []
    }
    for (const line of text.split(/\r?\n/u)) {
      if (!line) {
        flush()
        continue
      }
      if (line.startsWith('event:')) eventName = line.slice(6).trim()
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart())
    }
    flush()
  }

  async function consumePubSubTopicStream(session, topicId, operation, initial) {
    const result = initial
    await new Promise((resolve, reject) => {
      let unsubscribe = null
      let finished = false
      const timeout = setTimeout(
        () => finish(new Error('等待 ChatGPT 实时回复超时。')),
        30 * 60_000
      )
      const onAbort = () => finish(new DOMException('cancelled', 'AbortError'))
      const finish = (error) => {
        if (finished) return
        finished = true
        clearTimeout(timeout)
        operation.controller.signal.removeEventListener('abort', onAbort)
        unsubscribe?.()
        if (error) reject(error)
        else resolve()
      }
      operation.controller.signal.addEventListener('abort', onAbort, { once: true })
      subscribePubSubTopic(session, topicId, {
        onMessage(payload) {
          if (payload?.type !== 'conversation-turn-stream') return
          const streamEvent = payload.payload
          if (streamEvent?.type === 'stream-item') {
            try {
              ingestEncodedStreamItem(streamEvent.encoded_item, result)
              if (result.error) finish(new Error(`ChatGPT 返回错误：${result.error}`))
            } catch (error) {
              finish(error)
            }
          } else if (streamEvent?.type === 'done') finish()
        },
        onError(error) {
          finish(error)
        },
      })
        .then((cleanup) => {
          unsubscribe = cleanup
          if (finished) cleanup()
        })
        .catch((error) => finish(error))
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
      const unusualActivity = response.status === 403 && /unusual activity/iu.test(detail)
      const turnstileRequired = response.status === 403 && /turnstile/iu.test(detail)
      const error = new Error(
        unusualActivity
          ? 'ChatGPT 暂时拒绝了请求：检测到异常流量，请稍后再试。'
          : `ChatGPT 对话接口失败：HTTP ${response.status}${detail ? ` · ${detail}` : ''}`
      )
      error.status = response.status
      if (unusualActivity) error.code = 'UNUSUAL_ACTIVITY'
      else if (turnstileRequired) error.code = 'TURNSTILE_REQUIRED'
      throw error
    }
    let result = await consumeTextStream(response, operation)
    if (result.subscriptionTopicId)
      result = await consumePubSubTopicStream(
        session,
        result.subscriptionTopicId,
        operation,
        result
      )
    else if (result.websocketUrl)
      result = await consumeWebSocketStream(result.websocketUrl, operation, result)
    if (result.error) throw new Error(`ChatGPT 返回错误：${result.error}`)
    if (!result.text.trim() && result.filePointers.size === 0) {
      const error = new Error('ChatGPT 网络接口返回了空回复。')
      error.code = 'EMPTY_RESPONSE'
      throw error
    }
    return result
  }

  function buildConversationPreparePayload(payload) {
    return {
      action: payload.action,
      fork_from_shared_post: false,
      ...(payload.conversation_id ? { conversation_id: payload.conversation_id } : {}),
      parent_message_id: payload.parent_message_id,
      model: payload.model,
      timezone_offset_min: payload.timezone_offset_min,
      timezone: payload.timezone,
      conversation_mode: payload.conversation_mode,
      system_hints: payload.system_hints,
      supports_buffering: payload.supports_buffering,
      supported_encodings: payload.supported_encodings,
    }
  }

  function buildRegularConversationPayload(payload) {
    return {
      action: payload.action,
      messages: (payload.messages || []).map((message) => ({
        id: message.id,
        author: message.author,
        create_time: message.create_time,
        content: message.content,
        metadata: {
          ...(Array.isArray(message.metadata?.attachments)
            ? { attachments: message.metadata.attachments }
            : {}),
          serialization_metadata: { custom_symbol_offsets: [] },
        },
      })),
      parent_message_id: payload.parent_message_id,
      ...(payload.conversation_id ? { conversation_id: payload.conversation_id } : {}),
      model: payload.model,
      ...(payload.thinking_effort ? { thinking_effort: payload.thinking_effort } : {}),
      timezone: payload.timezone,
      timezone_offset_min: payload.timezone_offset_min,
      conversation_mode: payload.conversation_mode,
      websocket_request_id: payload.websocket_request_id,
    }
  }

  function providerConversationPath(input) {
    try {
      const value = typeof input === 'string' || input instanceof URL ? input : input?.url
      return new URL(String(value || ''), location.origin).pathname
    } catch {
      return ''
    }
  }

  function isProviderConversationFetch(input, init) {
    const method = String(init?.method || input?.method || 'GET').toUpperCase()
    if (method !== 'POST') return false
    const path = providerConversationPath(input)
    return path === '/backend-api/f/conversation' || path === '/backend-api/conversation'
  }

  async function readProviderConversationPayload(input, init) {
    let body = init?.body
    if (body == null && typeof Request !== 'undefined' && input instanceof Request)
      body = await input.clone().text()
    if (typeof body !== 'string') return null
    try {
      const payload = JSON.parse(body)
      return payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : null
    } catch {
      return null
    }
  }

  function resolveProviderSurfaceId(payload) {
    const conversationId = String(payload?.conversation_id || '').trim()
    if (conversationId && providerSurfaceIds.has(conversationId))
      return providerSurfaceIds.get(conversationId)
    const root = String(
      payload?.parent_message_id || payload?.messages?.[0]?.id || crypto.randomUUID()
    ).trim()
    const surfaceId = `chatgpt:${conversationId || root}`
    if (conversationId) providerSurfaceIds.set(conversationId, surfaceId)
    return surfaceId
  }

  function pageConversationKey() {
    const match = /^\/c\/([^/?#]+)/u.exec(location.pathname)
    return match?.[1] ? `conversation:${match[1]}` : 'draft'
  }

  function providerConversationKey(payload) {
    const conversationId = String(payload?.conversation_id || '').trim()
    return conversationId ? `conversation:${conversationId}` : pageConversationKey()
  }

  function selectedProviderWorkspace(payload) {
    const conversationKey = providerConversationKey(payload)
    return (
      providerWorkspaceSelections.get(conversationKey) ||
      providerWorkspaceSelections.get(pageConversationKey()) ||
      null
    )
  }

  function latestProviderUserMessage(payload) {
    const messages = Array.isArray(payload?.messages) ? payload.messages : []
    const message = [...messages].reverse().find((entry) => entry?.author?.role === 'user')
    if (!message) return null
    const parts = Array.isArray(message.content?.parts) ? message.content.parts : []
    const text = parts
      .map((part) => {
        if (typeof part === 'string') return part
        if (!part || typeof part !== 'object') return ''
        return typeof part.text === 'string'
          ? part.text
          : typeof part.content === 'string'
            ? part.content
            : ''
      })
      .filter(Boolean)
      .join('\n')
      .trim()
    if (!text) return null
    return {
      id: String(message.id || crypto.randomUUID()),
      role: 'user',
      text,
      timestamp: Number(message.create_time) > 0 ? Number(message.create_time) * 1000 : Date.now(),
    }
  }

  function prependProviderProtocol(payload, instruction) {
    if (!instruction) return payload
    const messages = Array.isArray(payload.messages) ? payload.messages : []
    const index = messages.findLastIndex?.((message) => message?.author?.role === 'user') ?? -1
    const targetIndex = index >= 0 ? index : messages.length - 1
    const message = messages[targetIndex]
    if (!message?.content || !Array.isArray(message.content.parts)) return payload
    const parts = [...message.content.parts]
    const textIndex = parts.findIndex((part) => typeof part === 'string')
    if (textIndex >= 0) parts[textIndex] = `${instruction}\n\n${parts[textIndex]}`
    else parts.unshift(instruction)
    const nextMessages = [...messages]
    nextMessages[targetIndex] = {
      ...message,
      content: { ...message.content, parts },
    }
    return { ...payload, messages: nextMessages }
  }

  function createObservedOperation(signal) {
    const controller = new AbortController()
    if (signal?.aborted) controller.abort(signal.reason)
    else signal?.addEventListener('abort', () => controller.abort(signal.reason), { once: true })
    return { cancelled: false, controller, providerSocket: null }
  }

  async function consumeProviderResponse(response, session, operation) {
    let result = await consumeTextStream(response, operation)
    if (result.subscriptionTopicId)
      result = await consumePubSubTopicStream(
        session,
        result.subscriptionTopicId,
        operation,
        result
      )
    else if (result.websocketUrl)
      result = await consumeWebSocketStream(result.websocketUrl, operation, result)
    if (result.error) throw new Error(`ChatGPT 返回错误：${result.error}`)
    return result
  }

  async function requestProviderConversationRaw(endpoint, session, headers, payload, operation) {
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
      const detail = (
        await response
          .clone()
          .text()
          .catch(() => '')
      ).slice(0, 500)
      const error = new Error(
        `ChatGPT 对话接口失败：HTTP ${response.status}${detail ? ` · ${detail}` : ''}`
      )
      error.status = response.status
      throw error
    }
    const result = await consumeProviderResponse(response.clone(), session, operation)
    return { response, result }
  }

  function buildProviderToolContinuation(payload, result, toolResult) {
    const assistantMessageId =
      result.assistantMessageId || result.parentMessageId || crypto.randomUUID()
    return {
      ...payload,
      action: 'next',
      messages: [
        {
          id: crypto.randomUUID(),
          author: { role: 'user' },
          create_time: Date.now() / 1000,
          content: {
            content_type: 'text',
            parts: [
              `<velaros_tool_result protocol="1">${JSON.stringify(toolResult)}</velaros_tool_result>`,
            ],
          },
          metadata: {
            selected_github_repos: [],
            selected_all_github_repos: false,
            serialization_metadata: {
              custom_symbol_offsets: [],
              render_format: 'markdown',
            },
          },
        },
      ],
      parent_message_id: assistantMessageId,
      conversation_id: result.conversationId || payload.conversation_id,
      websocket_request_id: crypto.randomUUID(),
    }
  }

  async function continueProviderOwnedToolTurn(payload, operation) {
    const session = await getSession(operation.controller.signal)
    const requirements = await getChatRequirements(session, operation.controller.signal)
    const conduitToken = await getConversationConduitToken(session, payload, operation)
    let lastError = null
    for (const endpoint of ['/backend-api/f/conversation', '/backend-api/conversation']) {
      try {
        const endpointPayload =
          endpoint === '/backend-api/conversation'
            ? buildRegularConversationPayload(payload)
            : payload
        return await requestProviderConversationRaw(
          endpoint,
          session,
          {
            ...requirements,
            ...(endpoint === '/backend-api/f/conversation' && conduitToken
              ? { 'X-Conduit-Token': conduitToken }
              : {}),
          },
          endpointPayload,
          operation
        )
      } catch (error) {
        lastError = error
        if (
          endpoint !== '/backend-api/f/conversation' ||
          ![400, 404, 405, 422].includes(error.status)
        )
          break
      }
    }
    throw lastError || new Error('没有可用的 ChatGPT 对话接口。')
  }

  async function interceptProviderConversationFetch(input, init) {
    const payload = await readProviderConversationPayload(input, init)
    if (!payload) return nativeFetch(input, init)
    const workspaceBindingId = selectedProviderWorkspace(payload)
    // 未选择 VelarOS 工作区时保持 ChatGPT 原生行为，不建立 Kernel 会话，也不注入契约。
    if (!workspaceBindingId) return nativeFetch(input, init)
    const surfaceId = resolveProviderSurfaceId(payload)
    const userMessage = latestProviderUserMessage(payload)
    let firstResponse = null
    try {
      const contractResponse = await callExtension('provider_surface_prepare', {
        surfaceId,
        workspaceBindingId,
        providerConversationId: payload.conversation_id || null,
        providerParentMessageId: payload.parent_message_id || null,
        message: userMessage,
      })
      const binding = contractResponse?.binding
      if (!binding || binding.surfaceOwner !== 'provider') return nativeFetch(input, init)
      const instruction = buildToolCatalogInstruction(
        contractResponse.toolCatalog,
        binding.toolContract
      )
      const requestPayload = prependProviderProtocol(payload, instruction)
      firstResponse = await nativeFetch(input, { ...init, body: JSON.stringify(requestPayload) })
      if (!firstResponse.ok) return firstResponse

      const operation = createObservedOperation(init?.signal || input?.signal)
      const session = await getSession(operation.controller.signal)
      let current = {
        response: firstResponse,
        result: await consumeProviderResponse(firstResponse.clone(), session, operation),
      }
      for (let toolRound = 0; toolRound < 8; toolRound += 1) {
        if (current.result.conversationId) {
          providerSurfaceIds.set(current.result.conversationId, surfaceId)
          const boundConversationKey = `conversation:${current.result.conversationId}`
          providerWorkspaceSelections.set(boundConversationKey, workspaceBindingId)
          emitProviderSurfaceUi({
            type: 'workspace.bound',
            surfaceId,
            providerConversationId: current.result.conversationId,
            workspaceBindingId,
          })
        }
        const parsed = parseConversationProtocol(current.result.text, binding.toolContract)
        const assistantMessage = parsed.visibleText
          ? {
              id: String(
                current.result.assistantMessageId ||
                  current.result.parentMessageId ||
                  crypto.randomUUID()
              ),
              role: 'assistant',
              text: parsed.visibleText,
              timestamp: Date.now(),
            }
          : null
        void callExtension(
          'provider_surface_transcript',
          {
            surfaceId,
            providerConversationId:
              current.result.conversationId || payload.conversation_id || null,
            providerParentMessageId:
              current.result.assistantMessageId || current.result.parentMessageId || null,
            phase: parsed.calls.length ? 'running' : 'completed',
            message: assistantMessage,
          },
          5_000
        ).catch(() => undefined)
        void callExtension(
          'provider_surface_state',
          {
            surfaceId,
            providerConversationId:
              current.result.conversationId || payload.conversation_id || null,
            providerParentMessageId:
              current.result.assistantMessageId || current.result.parentMessageId || null,
            contractAcknowledged: parsed.contractAcknowledged,
          },
          5_000
        ).catch(() => undefined)
        const call = parsed.calls[0]
        if (!call) return current.response

        emitProviderSurfaceUi({ type: 'tool.started', surfaceId, call })
        const command = await callExtension(
          'provider_surface_tool_call',
          { surfaceId, call },
          30 * 60_000
        )
        const toolResult = command?.result
        if (!toolResult) throw new Error('VelarOS Kernel 没有返回工具结果。')
        emitProviderSurfaceUi({ type: 'tool.completed', surfaceId, result: toolResult })
        const continuation = buildProviderToolContinuation(
          requestPayload,
          current.result,
          toolResult
        )
        current = await continueProviderOwnedToolTurn(continuation, operation)
      }
      throw new Error('官网会话的连续工具调用超过安全上限。')
    } catch (error) {
      void callExtension(
        'provider_surface_transcript',
        {
          surfaceId,
          phase: 'error',
          error: error?.message || String(error),
        },
        5_000
      ).catch(() => undefined)
      emitProviderSurfaceUi({
        type: 'tool.error',
        surfaceId,
        error: error?.message || String(error),
      })
      // 未连接 Kernel 时完全退化为原生 ChatGPT；已经发出的请求则把原始响应交还页面。
      return firstResponse || nativeFetch(input, init)
    }
  }

  async function getConversationConduitToken(session, payload, operation) {
    const response = await nativeFetch('/backend-api/f/conversation/prepare', {
      method: 'POST',
      credentials: 'include',
      headers: authorizedHeaders(session),
      body: JSON.stringify(buildConversationPreparePayload(payload)),
      signal: operation.controller.signal,
    })
    if ([404, 405].includes(response.status)) return null
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 500)
      throw new Error(
        `ChatGPT 对话准备失败：HTTP ${response.status}${detail ? ` · ${detail}` : ''}`
      )
    }
    const prepared = await response.json().catch(() => null)
    if (prepared?.status && prepared.status !== 'ok')
      throw new Error(`ChatGPT 对话准备失败：${prepared.status}`)
    return prepared?.conduit_token || prepared?.conduitToken || null
  }

  function bytesToBase64(bytes) {
    let binary = ''
    const chunkSize = 32_768
    for (let offset = 0; offset < bytes.length; offset += chunkSize)
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
    return btoa(binary)
  }

  function fileIdFromPointer(pointer) {
    if (pointer.startsWith('file-service://')) return pointer.slice('file-service://'.length)
    if (pointer.startsWith('sediment://')) return pointer.slice('sediment://'.length)
    return null
  }

  async function fetchGeneratedFile(session, pointer, operation) {
    const fileId = fileIdFromPointer(pointer)
    const candidates = fileId
      ? [
          `/backend-api/files/${encodeURIComponent(fileId)}/download`,
          `/backend-api/files/${encodeURIComponent(fileId)}`,
        ]
      : [pointer]
    for (const candidate of candidates) {
      const response = await nativeFetch(candidate, {
        method: 'GET',
        credentials: 'include',
        headers: candidate.startsWith('/') ? authorizedHeaders(session) : { Accept: 'image/*' },
        signal: operation.controller.signal,
      }).catch(() => null)
      if (!response?.ok) continue
      const mediaType = String(response.headers.get('content-type') || '').split(';', 1)[0]
      if (mediaType === 'application/json') {
        const payload = await response.json().catch(() => null)
        const downloadUrl = payload?.download_url || payload?.downloadUrl || payload?.url
        if (typeof downloadUrl === 'string' && downloadUrl !== candidate)
          return fetchGeneratedFile(session, downloadUrl, operation)
        continue
      }
      if (!mediaType.startsWith('image/')) continue
      const declaredSize = Number(response.headers.get('content-length') || 0)
      if (declaredSize > MAX_OUTPUT_FILE_BYTES) continue
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (bytes.byteLength > MAX_OUTPUT_FILE_BYTES) continue
      return { mediaType, data: bytesToBase64(bytes), size: bytes.byteLength }
    }
    return null
  }

  async function collectResultArtifacts(session, result, operation) {
    const files = []
    let totalBytes = 0
    for (const pointer of [...result.filePointers].slice(0, MAX_OUTPUT_FILES)) {
      const file = await fetchGeneratedFile(session, pointer, operation)
      if (!file || totalBytes + file.size > MAX_OUTPUT_FILE_BYTES) continue
      totalBytes += file.size
      files.push({ mediaType: file.mediaType, data: file.data })
    }
    return { sources: [...result.sources.values()], files }
  }

  function parseConversationProtocol(text, contract) {
    const calls = []
    const expectedContractId = String(contract?.id || '').trim()
    const expectedCatalogRevision = String(contract?.catalogRevision || '').trim()
    let contractAcknowledged = false
    let visibleText = String(text || '').replace(
      /<velaros_contract_ack\s+protocol=["']1["']\s+id=["']([^"']+)["']\s+catalog=["']([^"']+)["']\s*\/?\s*>/giu,
      (_raw, contractId, catalogRevision) => {
        contractAcknowledged =
          !!expectedContractId &&
          String(contractId).trim() === expectedContractId &&
          String(catalogRevision).trim() === expectedCatalogRevision
        return ''
      }
    )
    visibleText = visibleText.replace(
      /<velaros_tool_call(?:\s+protocol=["']1["'])?>\s*([\s\S]*?)\s*<\/velaros_tool_call>/giu,
      (_raw, payload) => {
        try {
          const parsed = JSON.parse(payload)
          const contractId = String(parsed?.contractId || '').trim()
          const catalogRevision = String(parsed?.catalogRevision || '').trim()
          const toolCallId = String(parsed?.toolCallId || parsed?.id || '').trim()
          const toolName = String(parsed?.toolName || parsed?.name || '').trim()
          const input = parsed?.input ?? parsed?.arguments ?? {}
          if (
            !expectedContractId ||
            contractId !== expectedContractId ||
            catalogRevision !== expectedCatalogRevision ||
            !toolCallId ||
            !toolName ||
            !input ||
            typeof input !== 'object' ||
            Array.isArray(input)
          )
            return ''
          calls.push({
            protocolVersion: 1,
            contractId,
            catalogRevision,
            toolCallId,
            toolName,
            input,
          })
          return ''
        } catch {
          return ''
        }
      }
    )
    if (calls.length > 1)
      throw new Error('官网会话一次返回了多个 VelarOS 工具调用，请让模型串行调用工具。')
    // A valid call proves that the model is following the current contract. Do
    // not require a separate visible acknowledgement in ordinary final replies.
    if (calls.length === 1) contractAcknowledged = true
    return {
      visibleText: visibleText.replace(/\n{3,}/gu, '\n\n').trim(),
      calls,
      contractAcknowledged,
    }
  }

  function buildToolCatalogInstruction(toolCatalog, contract) {
    if (!toolCatalog?.tools?.length || !contract?.id) return ''
    const schemaNames = new Set([
      'velaros_tool_catalog',
      'velaros_tool_schema',
      'tool_map',
      'tool_replace',
    ])
    const compactCatalog = toolCatalog.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      ...(tool.category ? { category: tool.category } : {}),
      ...(tool.readOnly ? { readOnly: true } : {}),
    }))
    const residentSchemas = toolCatalog.tools
      .filter((tool) => schemaNames.has(tool.name))
      .map((tool) => ({ name: tool.name, inputSchema: tool.inputSchema || {} }))
    return [
      `<velaros_tool_protocol protocol="1" contract="${contract.id}">`,
      'VelarOS can execute the local tools listed below. Use at most one tool at a time.',
      `This contract remains active until VelarOS sends a replacement. Its id is ${contract.id}.`,
      `The current tool catalog revision is ${contract.catalogRevision}.`,
      'The call protocol and the tool catalog are separate leases. Never infer the current tool list from an older call.',
      'If the current tool list is uncertain, call velaros_tool_catalog. If a tool input schema is uncertain, call velaros_tool_schema before using it.',
      'When a local tool is needed, return exactly one JSON envelope:',
      `<velaros_tool_call protocol="1">{"contractId":"${contract.id}","catalogRevision":"${contract.catalogRevision}","toolCallId":"unique-id","toolName":"exact-name","input":{}}</velaros_tool_call>`,
      'Never use <velaros_action> or alternate tool names. Only the exact velaros_tool_call envelope and exact tool names above are valid.',
      'Do not invent a result. VelarOS will send a velaros_tool_result message, then you continue the same conversation.',
      `TOOLS ${JSON.stringify(compactCatalog)}`,
      `SCHEMAS ${JSON.stringify(residentSchemas)}`,
      '</velaros_tool_protocol>',
    ].join('\n')
  }

  function resolveConversationMode(binding) {
    const values = binding?.capabilityValues || {}
    if (values['deep-research'] === true || values.mode === 'deep-research') return 'deep_research'
    return 'primary_assistant'
  }

  function buildProviderCapabilityInstruction(binding) {
    const values = binding?.capabilityValues || {}
    if (values['image-generation'] === true)
      return 'Use ChatGPT native image generation for this request and return the generated image.'
    if (values['web-search'] === true)
      return 'Use ChatGPT web search for this request and include the useful sources.'
    return ''
  }

  async function sendConversationMessage(payload) {
    const request = payload?.request
    if (!request?.requestId || !request?.sessionId)
      return { ok: false, error: '官网会话请求缺少 requestId 或 sessionId。' }
    const operation = {
      cancelled: false,
      controller: new AbortController(),
      providerSocket: null,
    }
    operations.set(request.requestId, operation)
    try {
      const session = await getSession(operation.controller.signal)
      const [providerSnapshot, requirements] = await Promise.all([
        getProviderSnapshot(session, operation.controller.signal),
        getChatRequirements(session, operation.controller.signal),
      ])
      const binding = request.binding || {}
      const providerModel = resolveRequestedModel(
        providerSnapshot,
        binding.selectedModelId || providerSnapshot.defaultModelId
      )
      const selectedEffort = String(binding.selectedReasoningEffort || '').trim()
      const supportedEfforts = providerModel.reasoning?.efforts || []
      const thinkingEffort = supportedEfforts.some((effort) => effort.id === selectedEffort)
        ? selectedEffort
        : providerModel.reasoning?.defaultEffort || null
      const uploadedAttachments = []
      for (const attachment of request.attachments || []) {
        if (!attachment.data)
          throw new Error(`附件 ${attachment.name || attachment.id} 缺少可上传内容。`)
        uploadedAttachments.push(
          await uploadAttachment(
            session,
            {
              filename: attachment.name,
              mediaType: attachment.mediaType,
              data: attachment.data,
            },
            operation.controller.signal
          )
        )
      }
      const protocolInstruction = buildToolCatalogInstruction(
        request.toolCatalog,
        binding.toolContract
      )
      const providerCapabilityInstruction = buildProviderCapabilityInstruction(binding)
      const userText = [
        protocolInstruction,
        providerCapabilityInstruction,
        String(request.text || ''),
      ]
        .filter(Boolean)
        .join('\n\n')
      const content = uploadedAttachments.length
        ? {
            content_type: 'multimodal_text',
            parts: [
              userText,
              ...uploadedAttachments.map((attachment) => ({ url: attachment.url })),
            ],
          }
        : { content_type: 'text', parts: [userText] }
      const requestPayload = {
        action: 'next',
        messages: [
          {
            // VelarOS message ids belong to the local archive. ChatGPT validates
            // conversation tree node ids as UUIDs, so never leak the local `msg-*`
            // identifier into the provider-owned tree.
            id: toProviderMessageId(request.messageId),
            author: { role: 'user' },
            create_time: Date.now() / 1000,
            content,
            metadata: {
              selected_github_repos: [],
              selected_all_github_repos: false,
              ...(uploadedAttachments.length
                ? {
                    attachments: uploadedAttachments.map((attachment) => ({
                      id: attachment.id,
                      size: attachment.size,
                      name: attachment.name,
                      mime_type: attachment.mimeType,
                      source: 'local',
                    })),
                  }
                : {}),
              serialization_metadata: {
                custom_symbol_offsets: [],
                render_format: 'markdown',
              },
            },
          },
        ],
        parent_message_id:
          binding.providerConversationId && binding.providerParentMessageId
            ? binding.providerParentMessageId
            : crypto.randomUUID(),
        ...(binding.providerConversationId
          ? { conversation_id: binding.providerConversationId }
          : {}),
        model: providerModel.id,
        ...(thinkingEffort ? { thinking_effort: thinkingEffort } : {}),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        timezone_offset_min: new Date().getTimezoneOffset(),
        client_prepare_state: 'N/A',
        enable_message_followups: true,
        system_hints: [],
        supports_buffering: true,
        supported_encodings: ['v1'],
        conversation_mode: { kind: resolveConversationMode(binding) },
        client_contextual_info: buildClientContextualInfo(),
        paragen_cot_summary_display_override: 'allow',
        force_parallel_switch: 'auto',
        // The provider uses this request id to return a request-scoped stream.
        // Without it the fast endpoint falls back to a shared PubSub topic, and
        // subscribing after the POST can miss the beginning of a quick reply.
        websocket_request_id: crypto.randomUUID(),
      }

      const conduitToken = await getConversationConduitToken(session, requestPayload, operation)

      let result = null
      let lastError = null
      for (const endpoint of ['/backend-api/f/conversation', '/backend-api/conversation']) {
        try {
          const endpointPayload =
            endpoint === '/backend-api/conversation'
              ? buildRegularConversationPayload(requestPayload)
              : requestPayload
          result = await requestConversation(
            endpoint,
            session,
            {
              ...requirements,
              ...(endpoint === '/backend-api/f/conversation' && conduitToken
                ? { 'X-Conduit-Token': conduitToken }
                : {}),
            },
            endpointPayload,
            operation
          )
          break
        } catch (error) {
          lastError = error
          if (
            endpoint !== '/backend-api/f/conversation' ||
            (![400, 404, 405, 422, undefined].includes(error.status) &&
              error.code !== 'TURNSTILE_REQUIRED' &&
              error.code !== 'EMPTY_RESPONSE')
          )
            break
        }
      }
      if (!result) throw lastError || new Error('没有可用的 ChatGPT 对话接口。')

      const artifacts = await collectResultArtifacts(session, result, operation)
      const parsed = parseConversationProtocol(result.text, binding.toolContract)
      const now = Date.now()
      const assistantMessageId =
        result.assistantMessageId || result.parentMessageId || crypto.randomUUID()
      const nextBinding = {
        provider: 'chatgpt',
        surfaceOwner: binding.surfaceOwner === 'provider' ? 'provider' : 'desktop',
        workspaceSpace: binding.workspaceSpace,
        providerConversationId: result.conversationId || binding.providerConversationId || null,
        providerParentMessageId: assistantMessageId,
        selectedModelId: providerModel.id,
        selectedReasoningEffort: thinkingEffort,
        capabilityValues: binding.capabilityValues || {},
        adapterRevision: providerSnapshot.revision,
        toolContract: binding.toolContract
          ? {
              ...binding.toolContract,
              acknowledgedAt: parsed.contractAcknowledged
                ? now
                : binding.toolContract.acknowledgedAt,
              turnsSinceRefresh: (binding.toolContract.turnsSinceRefresh || 0) + 1,
              needsRefresh: !parsed.contractAcknowledged,
            }
          : null,
        createdAt: Number(binding.createdAt) || now,
        updatedAt: now,
      }
      const events = [
        {
          type: 'conversation.bound',
          sessionId: request.sessionId,
          requestId: request.requestId,
          binding: nextBinding,
          timestamp: now,
        },
        ...artifacts.sources.map((source, index) => ({
          type: 'source.added',
          sessionId: request.sessionId,
          requestId: request.requestId,
          source: {
            id: String(source.id || source.url || `source-${index}`),
            title: String(source.title || source.url || 'Source'),
            url: String(source.url || ''),
          },
          timestamp: now,
        })),
        ...artifacts.files.map((file, index) => ({
          type: 'artifact.created',
          sessionId: request.sessionId,
          requestId: request.requestId,
          artifact: {
            id: `${assistantMessageId}-artifact-${index}`,
            name: `generated-${index + 1}.${String(file.mediaType || 'image/png').split('/')[1] || 'png'}`,
            mediaType: file.mediaType || 'image/png',
            size: Math.floor((String(file.data || '').length * 3) / 4),
            data: file.data,
          },
          timestamp: now,
        })),
        ...parsed.calls.map((call) => ({
          type: 'tool.call',
          sessionId: request.sessionId,
          requestId: request.requestId,
          call,
          timestamp: now,
        })),
        {
          type: 'assistant.completed',
          sessionId: request.sessionId,
          requestId: request.requestId,
          messageId: assistantMessageId,
          text: parsed.visibleText,
          timestamp: now,
        },
      ]
      return { ok: true, events }
    } catch (error) {
      if (operation.cancelled || error?.name === 'AbortError')
        return { ok: false, cancelled: true, error: '已停止官网会话请求。' }
      return { ok: false, error: error.message || String(error) }
    } finally {
      operations.delete(request.requestId)
    }
  }

  function cancelConversationMessage(requestId) {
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
      const providerSnapshot = await getProviderSnapshot(session, controller.signal)
      return {
        provider: 'chatgpt',
        conversationKey: null,
        modelLabel: session.user?.plan_type ? `ChatGPT ${session.user.plan_type}` : 'ChatGPT Web',
        providerSnapshot,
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
    if (message.type === 'provider_surface_response') {
      const request = extensionRequests.get(message.requestId)
      if (!request) return
      extensionRequests.delete(message.requestId)
      clearTimeout(request.timeout)
      if (message.ok) request.resolve(message.value)
      else request.reject(new Error(message.error || 'VelarOS Kernel 请求失败。'))
      return
    }
    if (message.type === 'provider_workspace_selection') {
      const conversationKey = String(message.conversationKey || '').trim()
      const workspaceBindingId = String(message.workspaceBindingId || '').trim()
      if (!conversationKey) return
      if (workspaceBindingId) providerWorkspaceSelections.set(conversationKey, workspaceBindingId)
      else {
        providerWorkspaceSelections.delete(conversationKey)
        const conversationId = conversationKey.startsWith('conversation:')
          ? conversationKey.slice('conversation:'.length)
          : ''
        const surfaceId = conversationId ? providerSurfaceIds.get(conversationId) : null
        if (surfaceId)
          void callExtension('provider_surface_release', { surfaceId }, 5_000).catch(
            () => undefined
          )
      }
      return
    }
    const operation =
      message.type === 'identity'
        ? getIdentity()
        : message.type === 'provider_snapshot'
          ? getProviderSnapshot(null, undefined, message.payload?.force === true)
          : // @deprecated Desktop 到官网的会话控制；Desktop 已无调用方。
            message.type === 'conversation_message'
            ? sendConversationMessage(message.payload)
            : message.type === 'cancel_conversation'
              ? Promise.resolve(cancelConversationMessage(message.payload?.requestId))
              : message.type === 'provider_surface_progress'
                ? Promise.resolve(
                    emitProviderSurfaceUi({
                      type: 'tool.progress',
                      ...message.payload,
                    })
                  ).then(() => ({ ok: true }))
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
