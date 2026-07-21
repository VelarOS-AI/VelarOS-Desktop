;(() => {
  const INSTALL_KEY = '__velarosWebAgentNetworkRelayV4__'
  if (globalThis[INSTALL_KEY]) return
  Object.defineProperty(globalThis, INSTALL_KEY, { value: true, configurable: false })

  const CHANNEL = 'velaros-web-agent-network-v4'
  const pending = new Map()

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== location.origin) return
    const message = event.data
    if (message?.channel !== CHANNEL || message.direction !== 'main-to-extension') return
    if (message.type === 'ready') return
    const request = pending.get(message.requestId)
    if (!request) return
    pending.delete(message.requestId)
    clearTimeout(request.timeout)
    if (message.ok) request.resolve(message.value)
    else request.reject(new Error(message.error || 'ChatGPT 网络适配器执行失败。'))
  })

  function callMain(type, payload, timeoutMs) {
    const requestId = crypto.randomUUID()
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(requestId)
        reject(new Error('等待 ChatGPT 网络适配器响应超时。'))
      }, timeoutMs)
      pending.set(requestId, { resolve, reject, timeout })
      window.postMessage(
        {
          channel: CHANNEL,
          direction: 'extension-to-main',
          requestId,
          type,
          payload,
        },
        location.origin
      )
    })
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const supportedTypes = new Set([
      'velaros:v4:get_identity',
      'velaros:v4:send_model_request',
      'velaros:v4:cancel_model_request',
    ])
    if (!supportedTypes.has(message?.type)) return false
    const operation =
      message?.type === 'velaros:v4:get_identity'
        ? callMain('identity', null, 10_000)
        : message?.type === 'velaros:v4:send_model_request'
          ? callMain('model_request', { request: message.request }, 10 * 60_000)
          : message?.type === 'velaros:v4:cancel_model_request'
            ? callMain('cancel', { requestId: message.requestId }, 10_000)
            : Promise.reject(new Error('未知的 ChatGPT 网络桥命令。'))
    operation.then(sendResponse, (error) => sendResponse({ ok: false, error: error.message }))
    return true
  })
})()
