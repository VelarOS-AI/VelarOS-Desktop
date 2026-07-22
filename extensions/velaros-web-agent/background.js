/* global importScripts -- Chrome MV3 service workers expose the classic worker loader. */

importScripts('providers/chatgpt.js')

const PORT_START = 43137
const PORT_END = 43147
const SOCKET_PATH = '/v1/external-agent/ws'
const TRANSPORT_VERSION = 2
const STORAGE_KEY = 'velarosWebAgentBridge'
const PROVIDER_ADAPTERS = Object.freeze([...(globalThis.VelarOSWebAgentProviderAdapters || [])])
const HEARTBEAT_MS = 20_000
const RECONNECT_MS = 1_500
const MAX_RECONNECT_DELAY_MS = 5_000
const MAX_LOCAL_DEVICES = 8
const RECONNECT_ALARM_PREFIX = 'velaros-web-agent-reconnect:'
const DEV_GENERATION_RESOURCE = 'dev-generation.json'
const DEV_RELOAD_POLL_MS = 1_000

const connections = new Map()
const reconnectTimers = new Map()
const reconnectAttempts = new Map()
const resumeOperations = new Map()
const conversationTurns = new Map()
const providerSurfaceWaiters = new Map()
let storeMutation = Promise.resolve()
let devGeneration = null
let devReloadTimer = null

async function readDevGeneration() {
  if (typeof chrome.runtime?.getURL !== 'function') return null
  try {
    const response = await fetch(
      `${chrome.runtime.getURL(DEV_GENERATION_RESOURCE)}?at=${Date.now()}`,
      { cache: 'no-store' }
    )
    if (!response.ok) return null
    const payload = await response.json()
    return typeof payload?.generation === 'string' && payload.generation ? payload.generation : null
  } catch {
    return null
  }
}

async function pollDevGeneration() {
  const nextGeneration = await readDevGeneration()
  if (!nextGeneration) return
  if (!devGeneration) {
    devGeneration = nextGeneration
    return
  }
  if (nextGeneration === devGeneration) return
  if (devReloadTimer) clearInterval(devReloadTimer)
  devReloadTimer = null
  chrome.runtime.reload()
}

async function startDevReloadWatcher() {
  const initialGeneration = await readDevGeneration()
  if (!initialGeneration || devReloadTimer) return
  devGeneration = initialGeneration
  devReloadTimer = setInterval(() => void pollDevGeneration(), DEV_RELOAD_POLL_MS)
}

function resolveProviderAdapter(url) {
  return PROVIDER_ADAPTERS.find((provider) => url?.startsWith(provider.origin)) || null
}

function resolveProviderById(providerId) {
  return PROVIDER_ADAPTERS.find((provider) => provider.id === providerId) || null
}

function socketEndpoint(value) {
  if (value?.startsWith('ws://') || value?.startsWith('wss://')) return value
  return `${String(value).replace(/^http/u, 'ws')}${SOCKET_PATH}`
}

function reconnectAlarmName(deviceId) {
  return `${RECONNECT_ALARM_PREFIX}${deviceId}`
}

function allEndpoints(endpointHint) {
  const endpoints = []
  if (endpointHint) endpoints.push(socketEndpoint(endpointHint))
  for (let port = PORT_START; port <= PORT_END; port += 1) {
    const endpoint = `ws://127.0.0.1:${port}${SOCKET_PATH}`
    if (!endpoints.includes(endpoint)) endpoints.push(endpoint)
  }
  return endpoints
}

function normalizeStore(value) {
  if (
    (value?.version !== 6 && value?.version !== 7) ||
    !value.devices ||
    typeof value.devices !== 'object'
  )
    return {
      version: 7,
      devices: {},
    }
  const devices = {}
  for (const [deviceId, raw] of Object.entries(value.devices)) {
    if (!raw?.token || !raw?.device?.id || raw.device.id !== deviceId) continue
    devices[deviceId] = {
      ...raw,
      deviceId,
      endpoint: socketEndpoint(raw.endpoint),
      tabId: Number.isInteger(raw.tabId) ? raw.tabId : null,
      after: Number.isInteger(raw.after) ? raw.after : 0,
      pendingEvents: Array.isArray(raw.pendingEvents) ? raw.pendingEvents.slice(-64) : [],
    }
  }
  return {
    version: 7,
    devices,
  }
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

async function readState(deviceId) {
  return (await readStore()).devices[deviceId] || null
}

async function writeState(deviceId, state) {
  return mutateStore((store) => {
    if (state) store.devices[deviceId] = state
    else delete store.devices[deviceId]
    return state
  })
}

async function patchState(deviceId, expectedToken, patch) {
  return mutateStore((store) => {
    const current = store.devices[deviceId]
    if (!current || (expectedToken && current.token !== expectedToken)) return null
    const next = { ...current, ...patch }
    store.devices[deviceId] = next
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

async function probeSocket(socket) {
  const hello = waitForSocketMessage(socket, 'hello', 1_000)
  socket.send(JSON.stringify({ version: TRANSPORT_VERSION, type: 'probe' }))
  return hello
}

async function findPairConnection(code, provider, tab, identity, endpointHint) {
  let foundBridge = false
  let foundPairingInstance = false
  let lastError = null
  for (const endpoint of allEndpoints(endpointHint)) {
    let socket = null
    try {
      socket = await openSocket(endpoint)
      const hello = await probeSocket(socket)
      if (hello.service !== 'velaros-external-agent') throw new Error('不是 VelarOS 本地桥。')
      foundBridge = true
      if (!hello.pairingAvailable) {
        socket.close()
        continue
      }
      foundPairingInstance = true
      const paired = waitForSocketMessage(socket, 'paired')
      socket.send(
        JSON.stringify({
          version: TRANSPORT_VERSION,
          type: 'pair',
          code: String(code).trim(),
          provider: provider.id,
          capabilities: provider.capabilities,
          tabUrl: tab.url,
          modelLabel: identity.modelLabel || null,
          providerSnapshot: identity.providerSnapshot || null,
        })
      )
      return { endpoint, socket, result: await paired }
    } catch (error) {
      lastError = error
      socket?.close()
    }
  }
  if (!foundBridge) throw new Error('没有发现 VelarOS 本地桥，请先启动 VelarOS。')
  if (!foundPairingInstance)
    throw new Error('没有 VelarOS 正在等待配对，请先在任一 VelarOS 中生成配对码。')
  throw lastError || new Error('配对码不正确。')
}

async function findResumeConnection(state) {
  let lastError = null
  for (const endpoint of allEndpoints(state.endpoint)) {
    let socket = null
    try {
      socket = await openSocket(endpoint)
      const hello = await probeSocket(socket)
      if (hello.deviceId !== state.device.id) {
        socket.close()
        continue
      }
      const resumed = waitForSocketMessage(socket, 'resumed')
      socket.send(
        JSON.stringify({
          version: TRANSPORT_VERSION,
          type: 'resume',
          token: state.token,
          deviceId: state.device.id,
          after: state.after || 0,
        })
      )
      const result = await resumed
      const device = result.device?.id === state.device.id ? result.device : state.device
      const after = Number.isInteger(result.after) && result.after >= 0 ? result.after : 0
      return { endpoint, socket, device, after }
    } catch (error) {
      lastError = error
      socket?.close()
    }
  }
  throw lastError || new Error('对应的 VelarOS 实例尚未启动。')
}

async function getActiveProviderTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  const provider = resolveProviderAdapter(tab?.url)
  if (!tab?.id || !provider) throw new Error('请先在当前窗口打开并登录受支持的网页模型。')
  return { tab, provider }
}

async function injectProviderAdapter(tabId) {
  const tab = await chrome.tabs.get(tabId)
  const provider = resolveProviderAdapter(tab?.url)
  if (!provider) throw new Error('网页模型标签页已经关闭或离开受支持的站点。')
  await chrome.scripting.executeScript({
    target: { tabId },
    files: [provider.mainScript],
    world: 'MAIN',
    injectImmediately: true,
  })
  await chrome.scripting.executeScript({
    target: { tabId },
    files: [provider.relayScript, provider.surfaceScript].filter(Boolean),
    world: 'ISOLATED',
    injectImmediately: true,
  })
}

async function sendToTab(tabId, message) {
  let firstError = null
  try {
    const response = await chrome.tabs.sendMessage(tabId, message)
    // A refreshed extension can share an already-open provider tab with the previous
    // content-script generation. Chrome still sees that stale listener as a receiver,
    // so sendMessage resolves with undefined instead of throwing "Receiving end does
    // not exist". Treat the empty response as a stale adapter and inject the current
    // generation before retrying; users should not have to reload their ChatGPT tab.
    if (response !== undefined) return response
  } catch (error) {
    firstError = error
  }
  try {
    await injectProviderAdapter(tabId)
    return await chrome.tabs.sendMessage(tabId, message)
  } catch (retryError) {
    const original = firstError?.message ? `（首次通信：${firstError.message}）` : ''
    throw new Error(`无法注入网页模型网络适配器：${retryError.message}${original}`)
  }
}

async function resolveProviderTab(state) {
  const provider = resolveProviderById(state.device?.provider)
  if (!provider) throw new Error('已配对网页模型的适配器未安装，请更新或重新安装扩展。')
  if (Number.isInteger(state.tabId)) {
    const tab = await chrome.tabs.get(state.tabId).catch(() => null)
    if (tab?.id && resolveProviderAdapter(tab.url)?.id === provider.id) return tab
  }
  const tabs = await chrome.tabs.query({ url: [`${provider.origin}*`] })
  const tab =
    tabs.find((candidate) => candidate.active) ||
    [...tabs].sort(
      (left, right) => Number(right.lastAccessed || 0) - Number(left.lastAccessed || 0)
    )[0]
  if (!tab?.id) throw new Error('请打开已登录的对应网页模型标签页；设备配对仍会保留。')
  await patchState(state.deviceId, state.token, { tabId: tab.id })
  return tab
}

async function sendToAvailableProviderTab(state, message) {
  const provider = resolveProviderById(state.device?.provider)
  if (!provider) throw new Error('已配对网页模型的适配器未安装，请更新或重新安装扩展。')
  const tabs = await chrome.tabs.query({ url: [`${provider.origin}*`] })
  const candidates = [...tabs].sort((left, right) => {
    if (left.id === state.tabId) return -1
    if (right.id === state.tabId) return 1
    if (left.active !== right.active) return left.active ? -1 : 1
    return Number(right.lastAccessed || 0) - Number(left.lastAccessed || 0)
  })
  if (candidates.length === 0)
    throw new Error('请打开已登录的对应网页模型标签页；设备配对仍会保留。')

  let lastError = null
  for (const tab of candidates) {
    if (!tab.id) continue
    try {
      const response = await sendToTab(tab.id, message)
      if (tab.id !== state.tabId)
        await patchState(state.deviceId, state.token, { tabId: tab.id, lastError: null })
      return { tab, response }
    } catch (error) {
      lastError = error
    }
  }
  throw new Error(
    `没有可用的网页模型页面，请刷新或重新打开 ChatGPT 后重试。${lastError?.message ? `（${lastError.message}）` : ''}`
  )
}

function rejectProviderSurfaceWaiters(deviceId, message) {
  for (const [key, waiter] of providerSurfaceWaiters) {
    if (!key.startsWith(`${deviceId}:`)) continue
    providerSurfaceWaiters.delete(key)
    clearTimeout(waiter.timeout)
    waiter.reject(new Error(message))
  }
}

function closeConnection(deviceId, reconnect = false) {
  const reconnectTimer = reconnectTimers.get(deviceId)
  if (reconnectTimer) clearTimeout(reconnectTimer)
  reconnectTimers.delete(deviceId)
  void chrome.alarms?.clear(reconnectAlarmName(deviceId))
  const connection = connections.get(deviceId)
  if (!connection) return
  rejectProviderSurfaceWaiters(deviceId, 'VelarOS Kernel 连接已中断。')
  connection.allowReconnect = reconnect
  clearInterval(connection.heartbeat)
  connection.socket.close()
  connections.delete(deviceId)
}

async function disconnectDevice(deviceId, notifyDesktop = true) {
  const state = await readState(deviceId)
  const connection = connections.get(deviceId)
  if (state && notifyDesktop && connection?.socket.readyState === WebSocket.OPEN) {
    connection.socket.send(JSON.stringify({ version: TRANSPORT_VERSION, type: 'disconnect' }))
  }
  closeConnection(deviceId, false)
  await writeState(deviceId, null)
  return { connected: false }
}

async function disconnectAllDevices() {
  const store = await readStore()
  for (const deviceId of Object.keys(store.devices)) await disconnectDevice(deviceId)
  return getPopupStatus()
}

async function pair(code, endpointHint) {
  if (Object.keys((await readStore()).devices).length >= MAX_LOCAL_DEVICES) {
    throw new Error(`扩展最多保留 ${MAX_LOCAL_DEVICES} 个本地 VelarOS 实例，请先断开不用的实例。`)
  }
  const { tab, provider } = await getActiveProviderTab()
  const identity = await sendToTab(tab.id, { type: 'velaros:v10:get_identity' })
  if (!identity?.ready) throw new Error(identity?.error || '网页模型会话尚未准备完成。')
  if (identity.provider && identity.provider !== provider.id) {
    throw new Error('网页适配器与当前聊天厂商不匹配，请刷新页面后重试。')
  }

  const connection = await findPairConnection(code, provider, tab, identity, endpointHint)
  const device = connection.result.device
  const store = await readStore()
  for (const [oldDeviceId, oldState] of Object.entries(store.devices)) {
    if (oldDeviceId !== device.id && oldState.endpoint === connection.endpoint) {
      await disconnectDevice(oldDeviceId, false)
    }
  }
  const state = {
    deviceId: device.id,
    endpoint: connection.endpoint,
    token: connection.result.token,
    device,
    tabId: tab.id,
    after: 0,
    pendingEvents: [],
    lastError: null,
  }
  await writeState(device.id, state)
  attachConnection(device.id, connection.socket)
  return getPopupStatus()
}

async function emitEvent(deviceId, event) {
  const state = await readState(deviceId)
  if (!state) return
  const envelope = { eventId: crypto.randomUUID(), event }
  const nextState = await patchState(deviceId, state.token, {
    pendingEvents: [...(state.pendingEvents || []), envelope].slice(-64),
  })
  const socket = connections.get(deviceId)?.socket
  if (nextState && socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ version: TRANSPORT_VERSION, type: 'event', ...envelope }))
  }
}

async function assertProviderReady(state) {
  const { tab, response: identity } = await sendToAvailableProviderTab(state, {
    type: 'velaros:v10:get_identity',
  })
  if (!identity?.ready) throw new Error(identity?.error || '网页模型网络适配器不可用。')
  if (
    identity.providerSnapshot &&
    identity.providerSnapshot.revision !== state.device.providerSnapshot?.revision
  ) {
    const nextDevice = { ...state.device, providerSnapshot: identity.providerSnapshot }
    await patchState(state.deviceId, state.token, { device: nextDevice, tabId: tab.id })
    await emitEvent(state.deviceId, {
      type: 'provider_snapshot',
      snapshot: identity.providerSnapshot,
      tabUrl: tab.url,
      modelLabel: identity.modelLabel || null,
    })
  }
  return { tab, identity }
}

async function syncProviderSnapshot(deviceId, force = false) {
  const state = await readState(deviceId)
  if (!state) return
  const { tab, response: snapshot } = await sendToAvailableProviderTab(state, {
    type: 'velaros:v10:get_provider_snapshot',
    force,
  })
  if (!snapshot?.revision) throw new Error('网页模型没有返回有效的模型目录。')
  if (snapshot.revision === state.device.providerSnapshot?.revision) return
  const nextDevice = { ...state.device, providerSnapshot: snapshot }
  await patchState(deviceId, state.token, { device: nextDevice, tabId: tab.id, lastError: null })
  await emitEvent(deviceId, {
    type: 'provider_snapshot',
    snapshot,
    tabUrl: tab.url,
  })
}

// @deprecated Desktop 到官网的会话控制；仅在扩展侧保留，供回滚使用。
async function emitConversationEvent(deviceId, event) {
  await emitEvent(deviceId, { type: 'conversation_event', event })
}

function providerSurfaceWaiterKey(deviceId, correlationId) {
  return `${deviceId}:${correlationId}`
}

function settleProviderSurfaceWaiter(deviceId, payload) {
  const correlationId = String(payload?.correlationId || '').trim()
  if (!correlationId) return false
  const key = providerSurfaceWaiterKey(deviceId, correlationId)
  const waiter = providerSurfaceWaiters.get(key)
  if (!waiter) return false
  providerSurfaceWaiters.delete(key)
  clearTimeout(waiter.timeout)
  if (payload.error) waiter.reject(new Error(String(payload.error)))
  else waiter.resolve(payload)
  return true
}

async function resolveProviderSurfaceDevice(sender) {
  const tabId = sender?.tab?.id
  if (!Number.isInteger(tabId)) throw new Error('官网 Kernel 请求缺少 ChatGPT 标签页。')
  const provider = resolveProviderAdapter(sender.tab?.url)
  if (!provider) throw new Error('当前标签页不是受支持的网页模型。')
  let store = await readStore()
  const connectedCandidates = () =>
    Object.values(store.devices)
      .filter((state) => state.device?.provider === provider.id)
      .filter((state) => connections.get(state.deviceId)?.socket?.readyState === WebSocket.OPEN)
      .sort((left, right) => {
        if (left.tabId === tabId && right.tabId !== tabId) return -1
        if (right.tabId === tabId && left.tabId !== tabId) return 1
        return Number(right.device?.connectedAt || 0) - Number(left.device?.connectedAt || 0)
      })
  let candidates = connectedCandidates()
  if (!candidates.length) {
    const matchingDeviceIds = Object.values(store.devices)
      .filter((state) => state.device?.provider === provider.id)
      .map((state) => state.deviceId)
    await Promise.all(matchingDeviceIds.map((deviceId) => resumeConnection(deviceId)))
    store = await readStore()
    candidates = connectedCandidates()
  }
  const state = candidates[0]
  if (!state) throw new Error('VelarOS Kernel 尚未连接。')
  if (state.tabId !== tabId) await patchState(state.deviceId, state.token, { tabId })
  return state
}

async function requestProviderSurface(sender, message) {
  const state = await resolveProviderSurfaceDevice(sender)
  const correlationId = String(message?.requestId || '').trim()
  const eventType = String(message?.eventType || '').trim()
  if (!correlationId || !eventType) throw new Error('官网 Kernel 请求格式无效。')
  // The workspace picker is the first extension surface a freshly opened provider
  // tab normally uses. Manifest content scripts can render that isolated-world UI
  // before the MAIN-world request adapter exists (especially after an extension
  // reload). Make catalog readiness also guarantee that the exact sender tab can
  // inject the Kernel contract into its first conversation request.
  if (eventType === 'provider_workspace_catalog') await injectProviderAdapter(sender.tab.id)
  const event = {
    type: eventType,
    correlationId,
    ...(message.payload && typeof message.payload === 'object' ? message.payload : {}),
  }
  if (
    eventType === 'provider_surface_state' ||
    eventType === 'provider_surface_transcript' ||
    eventType === 'provider_surface_release'
  ) {
    await emitEvent(state.deviceId, event)
    return { ok: true }
  }
  const timeoutMs =
    eventType === 'provider_surface_tool_call'
      ? 30 * 60_000
      : eventType === 'provider_project_workspace_pick'
        ? 5 * 60_000
        : 15_000
  const key = providerSurfaceWaiterKey(state.deviceId, correlationId)
  const response = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      providerSurfaceWaiters.delete(key)
      reject(new Error('等待 VelarOS Kernel 响应超时。'))
    }, timeoutMs)
    providerSurfaceWaiters.set(key, { resolve, reject, timeout })
  })
  try {
    await emitEvent(state.deviceId, event)
    return await response
  } catch (error) {
    const waiter = providerSurfaceWaiters.get(key)
    if (waiter) {
      providerSurfaceWaiters.delete(key)
      clearTimeout(waiter.timeout)
    }
    throw error
  }
}

// @deprecated Desktop 到官网的会话控制；Desktop 已无调用方。
async function runConversationMessage(deviceId, command) {
  const state = await readState(deviceId)
  if (!state) return
  const request = command.payload?.request
  const requestId = String(request?.requestId || '').trim()
  const sessionId = String(request?.sessionId || '').trim()
  if (!requestId || !sessionId) return
  if (conversationTurns.has(sessionId)) {
    await emitConversationEvent(deviceId, {
      type: 'conversation.error',
      sessionId,
      requestId,
      error: '当前官网会话仍在处理上一条消息。',
      timestamp: Date.now(),
    })
    return
  }

  conversationTurns.set(sessionId, requestId)
  try {
    const { tab } = await assertProviderReady(state)
    const response = await sendToTab(tab.id, {
      type: 'velaros:v10:send_conversation_message',
      request,
    })
    if (!response?.ok) throw new Error(response?.error || '官网会话接口未返回结果。')
    for (const event of response.events || []) await emitConversationEvent(deviceId, event)
    await patchState(deviceId, state.token, { lastError: null, tabId: tab.id })
  } catch (error) {
    const message = error?.message || String(error)
    await patchState(deviceId, state.token, { lastError: message })
    await emitConversationEvent(deviceId, {
      type: 'conversation.error',
      sessionId,
      requestId,
      error: message,
      timestamp: Date.now(),
    })
  } finally {
    if (conversationTurns.get(sessionId) === requestId) conversationTurns.delete(sessionId)
  }
}

async function processCommand(deviceId, state, command) {
  if (
    command.type === 'provider_surface_contract' ||
    command.type === 'provider_surface_tool_result' ||
    command.type === 'provider_workspace_catalog'
  ) {
    settleProviderSurfaceWaiter(deviceId, command.payload)
    return
  }
  if (command.type === 'provider_surface_tool_progress') {
    const tab = await resolveProviderTab(state).catch(() => null)
    if (tab)
      await sendToTab(tab.id, {
        type: 'velaros:v10:provider_surface_progress',
        payload: command.payload,
      }).catch(() => undefined)
    return
  }
  // @deprecated Desktop 到官网的会话控制；仅在扩展侧保留，供回滚使用。
  if (command.type === 'cancel_conversation_message') {
    const sessionId = String(command.payload?.sessionId || '').trim()
    const requestId = String(command.payload?.requestId || '').trim()
    if (!sessionId || !requestId || conversationTurns.get(sessionId) !== requestId) return
    const tab = await resolveProviderTab(state).catch(() => null)
    if (tab)
      await sendToTab(tab.id, {
        type: 'velaros:v10:cancel_conversation_message',
        requestId,
      }).catch(() => undefined)
    return
  }
  // @deprecated Desktop 到官网的会话控制；仅在扩展侧保留，供回滚使用。
  if (command.type === 'conversation_message') {
    await runConversationMessage(deviceId, command)
  }
}

async function handleSocketMessage(deviceId, message) {
  const state = await readState(deviceId)
  if (!state) return
  if (message.type === 'command') {
    const sequence = Number(message.command?.sequence || 0)
    if (sequence <= state.after) {
      connections
        .get(deviceId)
        ?.socket.send(
          JSON.stringify({ version: TRANSPORT_VERSION, type: 'ack', sequence: state.after })
        )
      return
    }
    const providerSurfaceCommand = String(message.command?.type || '').startsWith(
      'provider_surface_'
    )
    if (providerSurfaceCommand) await processCommand(deviceId, state, message.command)
    const latest = await patchState(deviceId, state.token, { after: sequence, lastError: null })
    if (latest) {
      connections
        .get(deviceId)
        ?.socket.send(JSON.stringify({ version: TRANSPORT_VERSION, type: 'ack', sequence }))
    }
    if (!providerSurfaceCommand)
      void processCommand(deviceId, latest || state, message.command).catch(async (error) => {
        const current = await readState(deviceId)
        if (current) await patchState(deviceId, current.token, { lastError: error.message })
      })
    return
  }
  if (message.type === 'event_ack' && message.eventId) {
    await patchState(deviceId, state.token, {
      pendingEvents: (state.pendingEvents || []).filter(
        (entry) => entry.eventId !== message.eventId
      ),
    })
    return
  }
  if (message.type === 'error') {
    await patchState(deviceId, state.token, { lastError: message.error || '本地桥返回错误。' })
  }
}

function attachConnection(deviceId, socket) {
  closeConnection(deviceId, false)
  reconnectAttempts.delete(deviceId)
  const connection = {
    socket,
    allowReconnect: true,
    heartbeat: null,
    processing: Promise.resolve(),
  }
  connections.set(deviceId, connection)
  connection.heartbeat = setInterval(() => {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ version: TRANSPORT_VERSION, type: 'ping', at: Date.now() }))
    }
  }, HEARTBEAT_MS)
  socket.addEventListener('message', (event) => {
    connection.processing = connection.processing
      .then(() => handleSocketMessage(deviceId, parseMessage(event)))
      .catch(async (error) => {
        const state = await readState(deviceId)
        if (state) await patchState(deviceId, state.token, { lastError: error.message })
      })
  })
  socket.addEventListener('close', () => {
    clearInterval(connection.heartbeat)
    if (connections.get(deviceId) === connection) connections.delete(deviceId)
    rejectProviderSurfaceWaiters(deviceId, 'VelarOS Kernel 连接已中断。')
    if (connection.allowReconnect) scheduleReconnect(deviceId)
  })
  socket.addEventListener('error', () => undefined)
  void resendPendingEvents(deviceId)
  void syncProviderSnapshot(deviceId, true).catch(async (error) => {
    const state = await readState(deviceId)
    if (state) await patchState(deviceId, state.token, { lastError: error.message })
  })
}

async function resendPendingEvents(deviceId) {
  const state = await readState(deviceId)
  const socket = connections.get(deviceId)?.socket
  if (!state || socket?.readyState !== WebSocket.OPEN) return
  for (const envelope of state.pendingEvents || []) {
    socket.send(JSON.stringify({ version: TRANSPORT_VERSION, type: 'event', ...envelope }))
  }
}

function scheduleReconnect(deviceId) {
  if (
    reconnectTimers.has(deviceId) ||
    resumeOperations.has(deviceId) ||
    connections.get(deviceId)?.socket?.readyState === WebSocket.OPEN
  )
    return
  const attempt = reconnectAttempts.get(deviceId) || 0
  const delay = Math.min(RECONNECT_MS * 2 ** Math.min(attempt, 5), MAX_RECONNECT_DELAY_MS)
  reconnectAttempts.set(deviceId, attempt + 1)
  chrome.alarms?.create(reconnectAlarmName(deviceId), { when: Date.now() + delay })
  const timer = setTimeout(() => {
    reconnectTimers.delete(deviceId)
    void chrome.alarms?.clear(reconnectAlarmName(deviceId))
    void resumeConnection(deviceId)
  }, delay)
  reconnectTimers.set(deviceId, timer)
}

async function resumeConnection(deviceId) {
  const activeOperation = resumeOperations.get(deviceId)
  if (activeOperation) return activeOperation
  const operation = (async () => {
    const state = await readState(deviceId)
    if (!state) {
      closeConnection(deviceId, false)
      return
    }
    try {
      const connection = await findResumeConnection(state)
      await patchState(deviceId, state.token, {
        endpoint: connection.endpoint,
        device: connection.device,
        after: connection.after,
        lastError: null,
      })
      attachConnection(deviceId, connection.socket)
    } catch (error) {
      await patchState(deviceId, state.token, { lastError: error.message })
    }
  })()
  resumeOperations.set(deviceId, operation)
  try {
    await operation
  } finally {
    if (resumeOperations.get(deviceId) === operation) resumeOperations.delete(deviceId)
  }
  if (!connections.has(deviceId)) scheduleReconnect(deviceId)
}

async function startAllConnections() {
  const store = await readStore()
  for (const deviceId of Object.keys(store.devices)) void resumeConnection(deviceId)
}

async function getPopupStatus() {
  const store = await readStore()
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  const devices = Object.values(store.devices).map((state) => ({
    device: state.device,
    endpoint: state.endpoint,
    connected: connections.get(state.deviceId)?.socket?.readyState === WebSocket.OPEN,
    lastError: state.lastError || null,
  }))
  const provider = resolveProviderAdapter(tab?.url)
  return {
    paired: devices.length > 0,
    connected: devices.some((entry) => entry.connected),
    deviceCount: devices.length,
    devices,
    binding: devices[0]?.device || null,
    lastError: devices.find((entry) => entry.lastError)?.lastError || null,
    tab: tab
      ? {
          supported: Boolean(provider),
          provider: provider?.id || null,
          title: tab.title || null,
          url: tab.url || null,
        }
      : null,
  }
}

async function detachClosedTab(tabId) {
  const store = await readStore()
  for (const [deviceId, state] of Object.entries(store.devices)) {
    if (state.tabId === tabId) await patchState(deviceId, state.token, { tabId: null })
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const operation =
    message?.type === 'velaros:v10:provider_surface_request'
      ? requestProviderSurface(sender, message)
      : message?.type === 'velaros:pair'
        ? pair(message.code, message.endpoint)
        : message?.type === 'velaros:disconnect'
          ? disconnectAllDevices()
          : message?.type === 'velaros:get_status'
            ? getPopupStatus()
            : Promise.reject(new Error('Unknown bridge command'))
  operation.then(
    (value) => sendResponse({ ok: true, ...value }),
    (error) => sendResponse({ ok: false, error: error.message })
  )
  return true
})

chrome.tabs.onRemoved.addListener((tabId) => void detachClosedTab(tabId))
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url && !resolveProviderAdapter(changeInfo.url)) void detachClosedTab(tabId)
  if (changeInfo.status === 'complete') {
    void readStore().then((store) => {
      for (const [deviceId, state] of Object.entries(store.devices)) {
        if (state.tabId === tabId) void syncProviderSnapshot(deviceId, true).catch(() => undefined)
      }
    })
  }
})
chrome.alarms?.onAlarm.addListener((alarm) => {
  if (!alarm.name.startsWith(RECONNECT_ALARM_PREFIX)) return
  const deviceId = alarm.name.slice(RECONNECT_ALARM_PREFIX.length)
  if (!deviceId) return
  const timer = reconnectTimers.get(deviceId)
  if (timer) clearTimeout(timer)
  reconnectTimers.delete(deviceId)
  void resumeConnection(deviceId)
})
chrome.runtime.onInstalled.addListener(startAllConnections)
chrome.runtime.onStartup.addListener(startAllConnections)
void startAllConnections()
void startDevReloadWatcher()
