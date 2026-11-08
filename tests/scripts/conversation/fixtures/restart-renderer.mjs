import { ChatStreamEventApplicator } from '../../../../src/renderer/src/hooks/chat/runtime/ChatStreamEventApplicator'
import { applyOptimisticUserMessageToSession } from '../../../../src/renderer/src/hooks/chat/state/session/chatExecutionActions'
import { createSession } from '../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import { serializeSessionForDiskSnapshot } from '../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'
import { applyStreamStateToSession } from '../../../../src/renderer/src/hooks/chat/state/stream/chatStreamRuntimeState'
import { restoreChatSessionSnapshot } from '../../../src/renderer/fixtures/chatSessionSnapshot'

const ipc = window.restartIpc
let session
let pending = {}
let appliedSequence = 0
function render() {
  document.querySelector('pre').textContent = JSON.stringify({
    status: session.runtime.status, streaming: session.isStreaming,
    messages: session.messages, markers: session.messageRunMarkers,
  }, null, 2)
}
const applicator = new ChatStreamEventApplicator({
  locale: 'en-US',
  clearPendingStreamState: () => { pending = {} },
  getPendingStreamState: () => pending,
  isSessionStreaming: () => session.isStreaming,
  markSessionStreaming: (_, streaming) => { session = { ...session, isStreaming: streaming } },
  updateSession: (_, update) => { session = update(session); render() },
  finalizePendingStop: () => {
    if (!pending.pendingStreamEnd || !pending.pendingDonePayload) return
    session = applyStreamStateToSession(session, pending.pendingDonePayload).session
    session = { ...session, isStreaming: false }
    pending = {}
    render()
  },
})
ipc.onStream((envelope) => {
  if (envelope.sequence <= appliedSequence) return
  applicator.applyCached('session', envelope.event)
  appliedSequence = envelope.sequence
})
async function boot() {
  const data = await ipc.bootstrap()
  session = data.stored ? restoreChatSessionSnapshot(data.stored) : { ...createSession(), id: 'session' }
  if (!data.stored) session = applyOptimisticUserMessageToSession(session, {
    id: 'original', role: 'user', conversationKind: 'turn-input', timestamp: Date.now(), blocks: [{ type: 'text', text: data.original }],
  })
  for (const snapshot of data.snapshots) for (const item of snapshot.items) {
    if (item.sequence <= appliedSequence) continue
    applicator.replayLogEntry('session', item)
    appliedSequence = item.sequence
  }
  if (data.stored) session = restoreChatSessionSnapshot(serializeSessionForDiskSnapshot(session))
  window.restartFixture = {
    continue() {
      session = applyOptimisticUserMessageToSession(session, {
        id: 'continue', role: 'user', conversationKind: 'turn-input', timestamp: Date.now(), blocks: [{ type: 'text', text: 'Continue the original task.' }],
      })
      render()
    },
    snapshot() {
      return { serialized: JSON.stringify(serializeSessionForDiskSnapshot(session)), status: session.runtime.status,
        isStreaming: session.isStreaming, appliedSequence,
        markerStatus: session.messageRunMarkers.at(-1)?.status }
    },
  }
  render()
  ipc.ready()
}
void boot().catch((error) => { document.querySelector('pre').textContent = error.stack; console.error(error) })
