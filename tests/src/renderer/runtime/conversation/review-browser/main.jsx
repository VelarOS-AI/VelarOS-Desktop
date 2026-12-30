import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import {
  ConversationReviewProvider,
  ReviewAfterMessage,
} from '@/components/chat/conversation/ConversationReview'
import { useChatSuggestions } from '@/features/chat/hooks/useChatSuggestions'

const messages = [
  { id: 'one', role: 'user', conversationKind: 'turn-input' },
  { id: 'answer', role: 'assistant' },
  { id: 'two', role: 'user', conversationKind: 'turn-input' },
  { id: 'latest', role: 'assistant' },
]
window.answers = []
window.requests = []
window.cards = []
window.chat = {
  async getReview() {
    return { ok: true, data: window.cards }
  },
  onReviewChanged(listener) {
    window.changed = listener
    return () => {
      window.changed = undefined
    }
  },
  async answerReview(request) {
    window.answers.push(request)
    return { ok: true, data: true }
  },
  generateChatSuggestions(request) {
    window.requests.push(request)
    return new Promise((resolve) => {
      window.finishSuggestions = () =>
        resolve({ ok: true, data: { suggestions: [{ id: 'late', prompt: 'late' }] } })
    })
  },
}
function App() {
  const [value, set] = useState('')
  const suggestions = useChatSuggestions({
    currentSession: { id: 'chat' },
    messages,
    locale: 'zh-CN',
    runtime: { status: 'completed', lastRunFinishedAt: 10 },
    isStreaming: false,
    nextStepStarted: Boolean(value),
  })
  return (
    <ConversationReviewProvider conversation={{ sessionId: 'chat', messages }}>
      {messages.map(({ id }) => (
        <article key={id} id={id}>
          <ReviewAfterMessage messageId={id} />
        </article>
      ))}
      <textarea value={value} onChange={(event) => set(event.target.value)} />
      <output>{suggestions.followUp.map((item) => item.prompt)}</output>
    </ConversationReviewProvider>
  )
}
createRoot(document.getElementById('root')).render(<App />)
