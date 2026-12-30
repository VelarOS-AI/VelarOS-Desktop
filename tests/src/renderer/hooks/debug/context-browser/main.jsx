import { useState } from 'react'
import { createRoot } from 'react-dom/client'

import { useDebugTurnDetail } from '@/hooks/debug/useDebugTurnDetail'
import { useDebugTurnTrace } from '@/hooks/debug/useDebugTurnTrace'

const requests = []
const pending = new Map()
let controls
let state

window.debugContextProof = {
  request(input) {
    const id = requests.length
    requests.push(input)
    return new Promise((resolve) => pending.set(id, resolve))
  },
  complete(id, data) {
    pending.get(id)({ ok: true, data })
    pending.delete(id)
  },
  select: (contextId) => controls.setContextId(contextId),
  advance: () => controls.setRevision((value) => value + 1),
  detail: () => controls.setDetails(true),
  snapshot: () => ({ requests, ...state }),
}

function Detail({ contextId, sequence, response }) {
  const detail = useDebugTurnDetail('session', contextId, null, sequence, response)
  return <output data-detail>{detail.turn?.message ?? ''}</output>
}

function App() {
  const [contextId, setContextId] = useState('734522fd-bd23-4db0-912d-274fc5818957')
  const [revision, setRevision] = useState(0)
  const [details, setDetails] = useState(false)
  const trace = useDebugTurnTrace({
    open: true,
    sessionId: 'session',
    contextId,
    branch: null,
    revision: String(revision),
  })
  controls = { setContextId, setRevision, setDetails }
  state = {
    page: trace.page,
    branches: trace.branches,
    contexts: trace.contexts,
    error: trace.error,
  }
  return (
    <>
      <output data-context>{trace.page?.contextId ?? ''}</output>
      {details && trace.page?.contextId && trace.page.turns[0] && (
        <Detail
          key={trace.page.contextId}
          contextId={trace.page.contextId}
          sequence={trace.page.turns[0].sequence}
          response={trace.page.turns[0].response}
        />
      )}
    </>
  )
}

createRoot(document.getElementById('root')).render(<App />)
