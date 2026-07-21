const PORT_START = 43137
const PORT_END = 43147
const SOCKET_PATH = '/v1/external-agent/ws'
const STORAGE_KEY = 'velarosWebAgentBridge'
const PROVIDER_ADAPTERS = [
  {
    id: 'chatgpt',
    origin: 'https://chatgpt.com/',
    mainScript: 'content/chatgpt-network-main.js',
    relayScript: 'content/chatgpt-network.js',
  },
]
const HEARTBEAT_MS = 20_000
const RECONNECT_MS = 1_500

const connections = new Map()
const reconnectTimers = new Map()
const resumingConnections = new Set()
const generationTurns = new Map()
const cancelledTurns = new Set()
let storeMutation = Promise.resolve()

const cancelledTurnKey = (stateKey, turnId) => `${stateKey}:${turnId || 'unknown'}`

function resolveProviderAdapter(url) {
  return PROVIDER_ADAPTERS.find((provider) => url?.startsWith(provider.origin)) || null
}

function socketEndpoint(value) {
  if (value?.startsWith('ws://') || value?.startsWith('wss://')) return value
  return `${String(value).replace(/^http/u, 'ws')}${SOCKET_PATH}`
}

function normalizeStore(value) {
  const bindings = value?.bindings && typeof value.bindings === 'object' ? value.bindings : {}
  if (value?.token && value?.binding?.id) {
    bindings[value.binding.id] = { ...value, stateKey: value.binding.id }
  }
  for (const [stateKey, state] of Object.entries(bindings)) {
    const transportState = { ...state }
    delete transportState.lockedConversationKey
    bindings[stateKey] = {
      ...transportState,
      stateKey,
      endpoint: socketEndpoint(transportState.endpoint),
      after: Number.isInteger(transportState.after) ? transportState.after : 0,
      pendingEvents: Array.isArray(transportState.pendingEvents)
        ? transportState.pendingEvents.slice(-32)
        : [],
    }
  }
  return { version: 5, bindings }
}

async function readStore() {
  const stored = await chrome.storage.local.get(STORAGE_KEY)
  return normalizeStore(stored[STORAGE_KEY])
}

function mutateStore(mutator) {
  const operation = storeMutation.then(async () => {
    const store = await readStore()
    const result = await mutator(store)
    await chrome.storage.local.set({ [STORAGE_KEY]: store })
    return result
  })
  storeMutation = operation.catch(() => undefined)
  return operation
}

async function readState(stateKey) {
  return (await readStore()).bindings[stateKey] || null
}

async function writeState(stateKey, state) {
  return mutateStore((store) => {
    if (state) store.bindings[stateKey] = state
    else delete store.bindings[stateKey]
    return state
  })
}

async function patchState(stateKey, expectedToken, patch) {
  return mutateStore((store) => {
    const current = store.bindings[stateKey]
    if (!current || (expectedToken && current.token !== expectedToken)) return null
    const next = { ...current, ...patch }
    store.bindings[stateKey] = next
    return next
  })
}

function parseMessage(event) {
  if (typeof event.data !== 'string') throw new Error('本地桥返回了未知二进制帧。')
  return JSON.parse(event.data)
}

function waitForSocketMessage(socket, expectedTypes, timeoutMs = 5_000) {
  const accepted = new Set(Array.isArray(expectedTypes) ? expectedTypes : [expectedTypes])
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => finish(new Error('等待 VelarOS WebSocket 响应超时。')),
      timeoutMs
    )
    const onMessage = (event) => {
      try {
        const message = parseMessage(event)
        if (message.type === 'error') {
          finish(new Error(message.error || 'VelarOS WebSocket 返回错误。'))
          return
        }
        if (accepted.has(message.type)) finish(null, message)
      } catch (error) {
        finish(error)
      }
    }
    const onClose = () => finish(new Error('VelarOS WebSocket 在握手完成前关闭。'))
    const finish = (error, value) => {
      clearTimeout(timeout)
      socket.removeEventListener('message', onMessage)
      socket.removeEventListener('close', onClose)
      if (error) reject(error)
      else resolve(value)
    }
    socket.addEventListener('message', onMessage)
    socket.addEventListener('close', onClose)
  })
}

async function openSocket(endpoint) {
  const socket = new WebSocket(socketEndpoint(endpoint))
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(new Error('连接 VelarOS WebSocket 超时。')), 2_500)
    const onOpen = () => finish()
    const onError = () => finish(new Error('无法连接 VelarOS 本地 WebSocket。'))
    const finish = (error) => {
      clearTimeout(timeout)
      socket.removeEventListener('open', onOpen)
      socket.removeEventListener('error', onError)
      if (error) reject(error)
      else resolve()
    }
    socket.addEventListener('open', onOpen)
    socket.addEventListener('error', onError)
  })
  return socket
}

async function findBridgeSocket(endpointHint) {
  if (endpointHint)
    return { endpoint: socketEndpoint(endpointHint), socket: await openSocket(endpointHint) }
  for (let port = PORT_START; port <= PORT_END; port += 1) {
    const endpoint = `ws://127.0.0.1:${port}${SOCKET_PATH}`
    let socket = null
    try {
      socket = await openSocket(endpoint)
      const hello = waitForSocketMessage(socket, 'hello', 1_000)
      socket.send(JSON.stringify({ version: 1, type: 'probe' }))
      const response = await hello
      if (response.service === 'velaros-external-agent') return { endpoint, socket }
    } catch {
      socket?.close()
    }
  }
  throw new Error('没有发现 VelarOS 本地桥。请先在 VelarOS 中生成配对码。')
}

async function getActiveProviderTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  const provider = resolveProviderAdapter(tab?.url)
  if (!tab?.id || !provider) throw new Error('请先在当前窗口打开并登录 chatgpt.com。')
  return { tab, provider }
}

async function injectProviderAdapter(tabId) {
  const tab = await chrome.tabs.get(tabId)
  const provider = resolveProviderAdapter(tab?.url)
  if (!provider) throw new Error('绑定标签页已经离开受支持的聊天厂商。')
  await chrome.scripting.executeScript({
    target: { tabId },
    files: [provider.mainScript],
    world: 'MAIN',
    injectImmediately: true,
  })
  await chrome.scripting.executeScript({
    target: { tabId },
    files: [provider.relayScript],
    world: 'ISOLATED',
    injectImmediately: true,
  })
}

async function sendToTab(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message)
  } catch (error) {
    if (!String(error?.message).includes('Receiving end does not exist'))
      throw new Error(`无法访问 ChatGPT 网络适配器：${error.message}`)
    try {
      await injectProviderAdapter(tabId)
      return await chrome.tabs.sendMessage(tabId, message)
    } catch (retryError) {
      throw new Error(`无法注入 ChatGPT 网络适配器：${retryError.message}`)
    }
  }
}

function closeConnection(stateKey, reconnect = false) {
  const reconnectTimer = reconnectTimers.get(stateKey)
  if (reconnectTimer) clearTimeout(reconnectTimer)
  reconnectTimers.delete(stateKey)
  const connection = connections.get(stateKey)
  if (!connection) return
  connection.allowReconnect = reconnect
  clearInterval(connection.heartbeat)
  connection.socket.close()
  connections.delete(stateKey)
}

async function disconnectState(stateKey, notifyDesktop = true) {
  const state = await readState(stateKey)
  const turnId = generationTurns.get(stateKey)
  if (turnId) cancelledTurns.add(cancelledTurnKey(stateKey, turnId))
  generationTurns.delete(stateKey)
  const connection = connections.get(stateKey)
  if (state && notifyDesktop && connection?.socket.readyState === WebSocket.OPEN) {
    connection.socket.send(JSON.stringify({ version: 1, type: 'disconnect' }))
  }
  closeConnection(stateKey, false)
  await writeState(stateKey, null)
  return { connected: false }
}

async function pair(code, endpointHint) {
  const { tab, provider } = await getActiveProviderTab()
  const identity = await sendToTab(tab.id, { type: 'velaros:v4:get_identity' })
  if (!identity?.ready) throw new Error(identity?.error || 'ChatGPT 网页会话尚未准备完成。')
  if (identity.provider && identity.provider !== provider.id)
    throw new Error('网页适配器与当前聊天厂商不匹配，请刷新页面后重试。')

  const connection = await findBridgeSocket(endpointHint)
  const pairedMessage = waitForSocketMessage(connection.socket, 'paired')
  connection.socket.send(
    JSON.stringify({
      version: 1,
      type: 'pair',
      code: String(code).trim(),
      provider: provider.id,
      conversationKey: `network:temporary:${tab.id}`,
      tabUrl: tab.url,
      modelLabel: identity.modelLabel || null,
    })
  )
  const result = await pairedMessage

  const store = await readStore()
  const replaced = Object.entries(store.bindings).find(([, state]) => state.tabId === tab.id)
  if (replaced) await disconnectState(replaced[0])

  const stateKey = result.binding.id
  const state = {
    stateKey,
    endpoint: connection.endpoint,
    token: result.token,
    binding: result.binding,
    tabId: tab.id,
    after: 0,
    pendingEvents: [],
    lastError: null,
  }
  await writeState(stateKey, state)
  attachConnection(stateKey, connection.socket)
  return publicState(state)
}

function publicState(state, tab = null) {
  if (!state) return {
      connected: false,
      tab: tab
        ? {
            supported: Boolean(resolveProviderAdapter(tab.url)),
            provider: resolveProviderAdapter(tab.url)?.id || null,
            title: tab.title || null,
            url: tab.url || null,
          }
        : null,
    }
  return {
    connected: true,
    binding: state.binding,
    endpoint: state.endpoint,
    lastError: state.lastError || null,
  }
}

async function emitEvent(stateKey, event) {
  const state = await readState(stateKey)
  if (!state) return
  const envelope = { eventId: crypto.randomUUID(), event }
  const nextState = await patchState(stateKey, state.token, {
    pendingEvents: [...(state.pendingEvents || []), envelope].slice(-32),
  })
  const socket = connections.get(stateKey)?.socket
  if (nextState && socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ version: 1, type: 'event', ...envelope }))
  }
}

async function assertProviderReady(state) {
  const identity = await sendToTab(state.tabId, { type: 'velaros:v4:get_identity' })
  if (!identity?.ready) throw new Error(identity?.error || 'ChatGPT 网络适配器不可用。')
  return identity
}

async function runGeneration(stateKey, command) {
  const state = await readState(stateKey)
  if (!state) return
  const request = command.payload?.request
  const requestId = request?.requestId
  if (!requestId) return
  if (generationTurns.has(stateKey)) {
    await emitEvent(stateKey, {
      type: 'model_error',
      requestId,
      error: 'ChatGPT 网络会话仍在处理上一条消息。',
    })
    return
  }

  const cancelKey = cancelledTurnKey(stateKey, requestId)
  generationTurns.set(stateKey, requestId)
  try {
    if (cancelledTurns.has(cancelKey)) return
    await assertProviderReady(state)
    const response = await sendToTab(state.tabId, {
      type: 'velaros:v4:send_model_request',
      request,
    })
    if (cancelledTurns.has(cancelKey) || response?.cancelled) return
    if (!response?.ok) throw new Error(response?.error || 'ChatGPT 网络接口未返回结果。')

    const nextState = await patchState(stateKey, state.token, {
      lastError: null,
    })
    if (!nextState || cancelledTurns.has(cancelKey)) return
    if (generationTurns.get(stateKey) === requestId) generationTurns.delete(stateKey)
    await emitEvent(stateKey, {
      type: 'model_stream',
      requestId,
      parts: response.parts || [],
      conversationKey: null,
    })
  } catch (error) {
    const cancelled = cancelledTurns.has(cancelKey)
    if (!cancelled) {
      const latest = await patchState(stateKey, state.token, { lastError: error.message })
      if (latest)
        await emitEvent(stateKey, {
          type: 'model_error',
          requestId,
          error: error.message,
        })
    }
  } finally {
    if (generationTurns.get(stateKey) === requestId) generationTurns.delete(stateKey)
    cancelledTurns.delete(cancelKey)
  }
}

async function processCommand(stateKey, state, command) {
  if (command.type === 'cancel_model_request') {
    const activeRequestId = generationTurns.get(stateKey)
    const requestId = command.payload?.requestId || activeRequestId
    if (requestId) cancelledTurns.add(cancelledTurnKey(stateKey, requestId))
    await sendToTab(state.tabId, {
      type: 'velaros:v4:cancel_model_request',
      requestId,
    }).catch(() => undefined)
    return
  }
  if (command.type === 'model_request') await runGeneration(stateKey, command)
}

async function handleSocketMessage(stateKey, message) {
  const state = await readState(stateKey)
  if (!state) return
  if (message.type === 'command') {
    const sequence = Number(message.command?.sequence || 0)
    if (sequence <= state.after) {
      connections
        .get(stateKey)
        ?.socket.send(JSON.stringify({ version: 1, type: 'ack', sequence: state.after }))
      return
    }
    const latest = await patchState(stateKey, state.token, {
      after: sequence,
      lastError: null,
    })
    if (latest)
      connections.get(stateKey)?.socket.send(JSON.stringify({ version: 1, type: 'ack', sequence }))
    void processCommand(stateKey, latest || state, message.command).catch(async (error) => {
      const current = await readState(stateKey)
      if (current) await patchState(stateKey, current.token, { lastError: error.message })
    })
    return
  }
  if (message.type === 'event_ack' && message.eventId) {
    await patchState(stateKey, state.token, {
      pendingEvents: (state.pendingEvents || []).filter(
        (entry) => entry.eventId !== message.eventId
      ),
    })
    return
  }
  if (message.type === 'error') {
    await patchState(stateKey, state.token, { lastError: message.error || '本地桥返回错误。' })
  }
}

function attachConnection(stateKey, socket) {
  closeConnection(stateKey, false)
  const connection = {
    socket,
    allowReconnect: true,
    heartbeat: null,
    processing: Promise.resolve(),
  }
  connections.set(stateKey, connection)
  connection.heartbeat = setInterval(() => {
    if (socket.readyState === WebSocket.OPEN)
      socket.send(JSON.stringify({ version: 1, type: 'ping', at: Date.now() }))
  }, HEARTBEAT_MS)
  socket.addEventListener('message', (event) => {
    connection.processing = connection.processing
      .then(() => handleSocketMessage(stateKey, parseMessage(event)))
      .catch(async (error) => {
        const state = await readState(stateKey)
        if (state) await patchState(stateKey, state.token, { lastError: error.message })
      })
  })
  socket.addEventListener('close', () => {
    clearInterval(connection.heartbeat)
    if (connections.get(stateKey) === connection) connections.delete(stateKey)
    if (connection.allowReconnect) scheduleReconnect(stateKey)
  })
  socket.addEventListener('error', () => undefined)
  void resendPendingEvents(stateKey)
}

async function resendPendingEvents(stateKey) {
  const state = await readState(stateKey)
  const socket = connections.get(stateKey)?.socket
  if (!state || socket?.readyState !== WebSocket.OPEN) return
  for (const envelope of state.pendingEvents || [])
    socket.send(JSON.stringify({ version: 1, type: 'event', ...envelope }))
}

function scheduleReconnect(stateKey) {
  if (
    reconnectTimers.has(stateKey) ||
    resumingConnections.has(stateKey) ||
    connections.get(stateKey)?.socket?.readyState === WebSocket.OPEN
  )
    return
  const timer = setTimeout(() => {
    reconnectTimers.delete(stateKey)
    void resumeConnection(stateKey)
  }, RECONNECT_MS)
  reconnectTimers.set(stateKey, timer)
}

function isTerminalResumeError(error) {
  const message = String(error?.message || error)
  return message.includes('恢复令牌无效') || message.includes('尚未完成配对或恢复')
}

async function resumeConnection(stateKey) {
  if (resumingConnections.has(stateKey)) return
  resumingConnections.add(stateKey)
  const state = await readState(stateKey)
  if (!state) {
    closeConnection(stateKey, false)
    resumingConnections.delete(stateKey)
    return
  }
  let socket = null
  try {
    socket = await openSocket(state.endpoint)
    const resumed = waitForSocketMessage(socket, 'resumed')
    socket.send(
      JSON.stringify({
        version: 1,
        type: 'resume',
        token: state.token,
        bindingId: state.binding.id,
        after: state.after || 0,
      })
    )
    await resumed
    await patchState(stateKey, state.token, { lastError: null })
    attachConnection(stateKey, socket)
  } catch (error) {
    socket?.close()
    if (isTerminalResumeError(error)) {
      await writeState(stateKey, null)
      return
    }
    await patchState(stateKey, state.token, { lastError: error.message })
  } finally {
    resumingConnections.delete(stateKey)
  }
  if (!connections.has(stateKey)) scheduleReconnect(stateKey)
}

async function startAllConnections() {
  const store = await readStore()
  for (const [stateKey, state] of Object.entries(store.bindings)) {
    const tab = await chrome.tabs.get(state.tabId).catch(() => null)
    if (!resolveProviderAdapter(tab?.url)) {
      await disconnectState(stateKey, false)
      continue
    }
    void resumeConnection(stateKey)
  }
}

async function getStateForActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab?.id) return { state: null, tab: null }
  const state =
    Object.values((await readStore()).bindings).find((entry) => entry.tabId === tab.id) || null
  return { state, tab }
}

async function getPopupStatus() {
  const { state, tab } = await getStateForActiveTab()
  return publicState(state, tab)
}

async function disconnectActiveTab() {
  const { state } = await getStateForActiveTab()
  return state ? disconnectState(state.stateKey) : { connected: false }
}

async function disconnectTabBindings(tabId) {
  const store = await readStore()
  for (const [stateKey, state] of Object.entries(store.bindings)) {
    if (state.tabId === tabId) await disconnectState(stateKey)
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const operation =
    message?.type === 'velaros:pair'
      ? pair(message.code, message.endpoint)
      : message?.type === 'velaros:disconnect'
        ? disconnectActiveTab()
        : message?.type === 'velaros:get_status'
          ? getPopupStatus()
          : Promise.reject(new Error('Unknown bridge command'))
  operation.then(
    (value) => sendResponse({ ok: true, ...value }),
    (error) => sendResponse({ ok: false, error: error.message })
  )
  return true
})

chrome.tabs.onRemoved.addListener((tabId) => void disconnectTabBindings(tabId))
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url && !resolveProviderAdapter(changeInfo.url)) void disconnectTabBindings(tabId)
})
chrome.runtime.onInstalled.addListener(startAllConnections)
chrome.runtime.onStartup.addListener(startAllConnections)
void startAllConnections()
