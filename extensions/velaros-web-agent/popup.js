const pairForm = document.querySelector('#pair-form')
const pairCode = document.querySelector('#pair-code')
const pairButton = document.querySelector('#pair-button')
const connected = document.querySelector('#connected')
const disconnectButton = document.querySelector('#disconnect-button')
const bindingLabel = document.querySelector('#binding-label')
const bindingStatus = document.querySelector('#binding-status')
const errorLabel = document.querySelector('#error')
const tabStatus = document.querySelector('#tab-status')

const BRIDGE_PORT_START = 43137
const BRIDGE_PORT_END = 43147
let busy = false
let lastResponse = null

function callBackground(message) {
  return chrome.runtime.sendMessage(message)
}

async function requestLocalNetworkPermission() {
  for (let port = BRIDGE_PORT_START; port <= BRIDGE_PORT_END; port += 1) {
    const endpoint = `ws://127.0.0.1:${port}/v1/external-agent/ws`
    let socket = null
    try {
      // The popup is an active extension document, so it can surface Chrome's Local Network
      // Access prompt before the service worker owns the long-lived WebSocket.
      socket = new WebSocket(endpoint)
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => finish(new Error('timeout')), 1_200)
        const finish = (error, value) => {
          clearTimeout(timeout)
          socket.removeEventListener('open', onOpen)
          socket.removeEventListener('message', onMessage)
          socket.removeEventListener('error', onError)
          if (error) reject(error)
          else resolve(value)
        }
        const onOpen = () => socket.send(JSON.stringify({ version: 2, type: 'probe' }))
        const onMessage = (event) => {
          const message = JSON.parse(event.data)
          if (message.type === 'hello' && message.service === 'velaros-external-agent')
            finish(null, endpoint)
        }
        const onError = () => finish(new Error('connection failed'))
        socket.addEventListener('open', onOpen)
        socket.addEventListener('message', onMessage)
        socket.addEventListener('error', onError)
      })
      socket.close()
      return endpoint
    } catch {
      // Continue scanning the reserved loopback port range.
    } finally {
      socket?.close()
    }
  }
  throw new Error(
    'Chrome 未允许扩展访问本机网络，或 VelarOS 本地桥未启动。请在本地网络访问提示中选择“允许”后重试。'
  )
}

function describeTab(tab) {
  if (!tab?.supported)
    return {
      text: '当前标签页不是 ChatGPT，请先打开并登录 chatgpt.com。',
      warning: true,
    }
  return {
    text: '已检测到 ChatGPT。连接后可使用 VelarOS Kernel。',
    warning: false,
  }
}

function describeAppEdition(value) {
  if (value === 'development') return '开发版'
  if (value === 'preview') return '预览版'
  if (value === 'test') return '测试版'
  if (value === 'stable') return '正式版'
  return ''
}

function render(response) {
  const state = response?.ok === false ? null : response
  if (state) lastResponse = response
  const displayState = state || lastResponse
  const deviceEntry = displayState?.devices?.[0] || null
  const binding = deviceEntry?.device || displayState?.binding
  const isPaired = Boolean(displayState?.paired ?? binding)
  const isConnected = Boolean(deviceEntry?.connected ?? displayState?.connected)
  pairForm.hidden = isPaired
  connected.hidden = !isPaired
  if (isPaired) {
    const version = String(binding?.appVersion || '').trim().replace(/^v/u, '')
    const edition = describeAppEdition(binding?.appEdition)
    const identity = ['VelarOS', edition, version ? `v${version}` : ''].filter(Boolean).join(' ')
    bindingLabel.textContent = `${identity} ${isConnected ? '已连接' : '已断开'}`
    bindingStatus.classList.toggle('disconnected', !isConnected)
    tabStatus.hidden = true
  } else if (displayState) {
    tabStatus.hidden = false
    const description = describeTab(displayState.tab)
    tabStatus.textContent = description.text
    tabStatus.classList.toggle('warning', description.warning)
  }

  const error = response?.ok === false ? response.error : displayState?.lastError
  bindingStatus.title = isPaired && !isConnected && error ? error : ''
  errorLabel.hidden = !error || isPaired
  errorLabel.textContent = !isPaired && error ? error : ''
  pairButton.disabled = busy || Boolean(displayState && !displayState.tab?.supported)
  pairButton.textContent = busy
    ? '正在连接…'
    : '连接到 VelarOS'
  disconnectButton.disabled = busy
  disconnectButton.textContent = busy ? '正在断开…' : '断开连接'
}

async function runAction(message) {
  let actionResponse = null
  busy = true
  render(lastResponse || { ok: true, connected: false, tab: { supported: true } })
  try {
    const endpoint = message?.type === 'velaros:pair' ? await requestLocalNetworkPermission() : null
    const response = await callBackground(endpoint ? { ...message, endpoint } : message)
    actionResponse = response
    render(response)
    return response
  } catch (error) {
    const response = { ok: false, error: error.message || '扩展后台没有响应。' }
    actionResponse = response
    render(response)
    return response
  } finally {
    busy = false
    if (actionResponse?.ok === false) {
      // Keep the actionable failure visible instead of immediately replacing it with idle status.
      render(actionResponse)
    } else {
      const latest = await callBackground({ type: 'velaros:get_status' }).catch(() => null)
      if (latest) render(latest)
    }
  }
}

pairForm.addEventListener('submit', async (event) => {
  event.preventDefault()
  const code = pairCode.value.trim()
  if (!/^\d{6}$/.test(code)) {
    render({ ok: false, error: '请输入 6 位配对码。' })
    return
  }
  const result = await runAction({ type: 'velaros:pair', code })
  if (result?.ok !== false) pairCode.value = ''
})

disconnectButton.addEventListener('click', async () => {
  await runAction({ type: 'velaros:disconnect' })
})

async function refresh() {
  if (busy) return
  const response = await callBackground({ type: 'velaros:get_status' }).catch((error) => ({
    ok: false,
    error: error.message || '扩展后台没有响应。',
  }))
  render(response)
}

pairCode.addEventListener('input', () => {
  pairCode.value = pairCode.value.replace(/\D/g, '').slice(0, 6)
})
chrome.storage.onChanged.addListener(refresh)
window.addEventListener('unload', () => chrome.storage.onChanged.removeListener(refresh))
void refresh()
