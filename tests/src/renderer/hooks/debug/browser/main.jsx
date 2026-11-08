import { useState } from 'react'
import { createRoot } from 'react-dom/client'

import { appendDebugIpcEntry } from '@/hooks/debug/debugIpcTraceStore'
import { useDebugIpcTrace } from '@/hooks/debug/useDebugIpcTrace'

function Panel({ sessionId, enabled }) {
  const events = useDebugIpcTrace(enabled, sessionId)
  return <output data-session={sessionId}>{events.map((event) => event.id).join(',')}</output>
}

function App() {
  const [enabled, setEnabled] = useState(true)
  window.debugTraceProof = {
    enable: setEnabled,
    append(sessionId, id) {
      appendDebugIpcEntry({
        id,
        sessionId,
        channel: 'test',
        startedAt: 0,
        finishedAt: 0,
        durationMs: 0,
        ok: true,
      })
    },
  }
  return (
    <>
      <Panel sessionId="first" enabled={enabled} />
      <Panel sessionId="second" enabled={enabled} />
    </>
  )
}

createRoot(document.getElementById('root')).render(<App />)
