// 用途：挂真实 Desktop 消息槽、UI 错误边界与宿主 Alert；仅控制富子树故障和外围回执。
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import JSZip from 'jszip'

import '@/errors'
import '@velaros-ai/ui/styles/tokens/design-tokens.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'

import { desktopConversationRenderSlots } from '@/runtime/conversation/desktopConversationRenderSlots'

const feedback = []
const recoveries = []
const caught = []
const uncaught = []
const unexpectedCalls = []
const unhandled = []
const faults = new Map()
const attempts = new Map()
let root
let messages = []

window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function RichRenderer({ message }) {
  attempts.set(message.id, (attempts.get(message.id) ?? 0) + 1)
  if (faults.get(message.id) === 'ordinary') throw new Error('D22 rich renderer fixture failed')
  if (faults.get(message.id) === 'stale')
    throw new TypeError('Failed to fetch dynamically imported module: fixture-stale-module.js')
  return (
    <article data-rich-message={message.id}>
      {message.blocks
        .filter((block) => block.type === 'text')
        .map((block, index) => (
          <p key={index}>{block.text}</p>
        ))}
    </article>
  )
}

function view() {
  return messages.map((message) => (
    <section key={message.id} data-message-id={message.id}>
      {desktopConversationRenderSlots.renderMessageBoundary({
        message,
        children: <RichRenderer message={message} />,
      })}
    </section>
  ))
}

function render() {
  flushSync(() => root.render(view()))
}

window.messageRenderFailureProof = {
  mount(entries) {
    faults.clear()
    attempts.clear()
    messages = entries.map(({ id, blocks, fault = 'healthy' }) => {
      faults.set(id, fault)
      return { id, role: 'assistant', conversationKind: 'assistant-output', timestamp: 1, blocks }
    })
    root ??= createRoot(document.getElementById('root'), {
      onCaughtError: (error) => caught.push({ name: error.name, message: error.message }),
      onUncaughtError: (error) => uncaught.push(String(error)),
    })
    render()
  },
  updateMessage({ id, blocks }) {
    messages = messages.map((message) => (message.id === id ? { ...message, blocks } : message))
    render()
  },
  recover(id) {
    // 不重渲染 root、不换 message：必须由真正的「重试渲染」按钮触发边界 reset。
    faults.set(id, 'healthy')
  },
  async submitFeedback(input) {
    const bytes = Uint8Array.from(input.evidencePackage.bytes)
    const archive = await JSZip.loadAsync(bytes)
    const files = await Promise.all(
      Object.values(archive.files)
        .filter((file) => !file.dir)
        .map(async (file) => ({
          name: file.name,
          text: await file.async('string'),
        }))
    )
    feedback.push({
      message: input.message,
      name: input.evidencePackage.name,
      mediaType: input.evidencePackage.mediaType,
      signature: Array.from(bytes.slice(0, 4)),
      files,
      appVersion: input.appVersion,
      platform: input.platform,
    })
    return { id: `local-render-feedback-${feedback.length}` }
  },
  reload() {
    // 保留真实自愈策略，IPC 回执只记录意图；不调用 Electron 或 window.location.reload。
    recoveries.push('reloadWindowIgnoringCache')
    return Promise.resolve()
  },
  unexpected(method) {
    unexpectedCalls.push(method)
    throw new Error(`Unexpected render fixture call: ${method}`)
  },
  snapshot() {
    return {
      feedback,
      recoveries,
      caught,
      uncaught,
      unexpectedCalls,
      unhandled,
      attempts: Object.fromEntries(attempts),
    }
  },
  unmount() {
    flushSync(() => root.unmount())
    root = null
  },
}
