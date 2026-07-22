;(() => {
  const INSTALL_KEY = '__velarosWebAgentNetworkRelayV10__'
  if (globalThis[INSTALL_KEY]) return
  Object.defineProperty(globalThis, INSTALL_KEY, { value: true, configurable: false })

  const CHANNEL = 'velaros-web-agent-network-v10'
  const pending = new Map()

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== location.origin) return
    const message = event.data
    if (message?.channel !== CHANNEL || message.direction !== 'main-to-extension') return
    if (message.type === 'ready') return
    if (message.type === 'provider_surface_request') {
      chrome.runtime
        .sendMessage({
          type: 'velaros:v10:provider_surface_request',
          requestId: message.requestId,
          eventType: message.eventType,
          payload: message.payload,
        })
        .then(
          (value) =>
            window.postMessage(
              {
                channel: CHANNEL,
                direction: 'extension-to-main',
                type: 'provider_surface_response',
                requestId: message.requestId,
                ok: true,
                value,
              },
              location.origin
            ),
          (error) =>
            window.postMessage(
              {
                channel: CHANNEL,
                direction: 'extension-to-main',
                type: 'provider_surface_response',
                requestId: message.requestId,
                ok: false,
                error: error?.message || String(error),
              },
              location.origin
            )
        )
      return
    }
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
    // send/cancel 是已废弃的 Desktop 到官网命令，仅供扩展回滚。
    const supportedTypes = new Set([
      'velaros:v10:get_identity',
      'velaros:v10:get_provider_snapshot',
      'velaros:v10:send_conversation_message',
      'velaros:v10:cancel_conversation_message',
      'velaros:v10:provider_surface_progress',
    ])
    if (!supportedTypes.has(message?.type)) return false
    const operation =
      message?.type === 'velaros:v10:get_identity'
        ? callMain('identity', null, 10_000)
        : message?.type === 'velaros:v10:get_provider_snapshot'
          ? callMain('provider_snapshot', { force: message.force === true }, 15_000)
          : message?.type === 'velaros:v10:send_conversation_message'
            ? callMain('conversation_message', { request: message.request }, 30 * 60_000)
            : message?.type === 'velaros:v10:cancel_conversation_message'
              ? callMain('cancel_conversation', { requestId: message.requestId }, 10_000)
              : message?.type === 'velaros:v10:provider_surface_progress'
                ? callMain('provider_surface_progress', message.payload, 10_000)
                : Promise.reject(new Error('未知的 ChatGPT 网络桥命令。'))
    operation.then(sendResponse, (error) => sendResponse({ ok: false, error: error.message }))
    return true
  })
})()
