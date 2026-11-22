// 用途：以真实组合器、队列和 React 生命周期验证发送与目标提示的准入归属。
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { HTML_PREVIEW_PROMPT_EVENT } from '@velaros-ai/ui/conversation/html-preview/htmlPreviewConstants'
import { useChatPageComposerDraftQueueSubmission } from '@/features/chat/hooks/useChatPageComposerSurface/useChatPageComposerDraftQueueSubmission'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'

const root = createRoot(document.getElementById('root'))
const operations = new Map()
const sends = []
const notices = []
let providerRuntimeConfigs = [
  {
    provider: 'openai',
    enabled: true,
    apiKey: 'fixture-api-key',
    baseURL: 'https://api.example.test/v1',
    defaultModel: 'fixture-model',
  },
]
let session
let surface
let validation = true
let releaseValidation
let validating = false
let signInRequests = 0
const translate = (key) => key
const message = { warning: (value) => notices.push(value), error: (value) => notices.push(value) }
const account = {
  state: { status: 'signed-out' },
  requestSignIn: async () => {
    signInRequests++
    return false
  },
  updateManagedModelSelection: async () => {},
}
const appConfig = { modelProvider: { setProviderRuntimeConfig: async () => {} } }
const managedModels = []
const queuedMessages = []

function Probe() {
  surface = useChatPageComposerDraftQueueSubmission({
    currentSession: session,
    runtime: session.runtime,
    config: null,
    isStreaming: session.runtime.status === 'running',
    locale: 'zh-CN',
    providerRuntimeConfigs,
    queuedMessages,
    clearPreflightNotice: () => {},
    setSessionGoalMode: () => {},
    setSessionModelSelection: (selectedProvider, selectedModel) => {
      session = { ...session, selectedProvider, selectedModel }
      render()
    },
    validateBeforeSend: async () => {
      validating = true
      return validation === 'held'
        ? new Promise((resolve) => {
            releaseValidation = resolve
          })
        : validation
    },
    sendMessage: async (submission, target) => {
      sends.push({
        input: submission.displayText,
        goalMode: submission.goalMode,
        target: target.sessionId,
      })
      return true
    },
  })
  return (
    <output id="composer">
      {JSON.stringify({
        scope: surface.composerDraft.scopeId,
        input: surface.composerDraft.draft.input,
        card: surface.preflightUserActionCard?.id ?? null,
        queued: surface.queuedDrafts.map((item) => ({ id: item.id, value: item.value })),
      })}
    </output>
  )
}

function render() {
  flushSync(() => root.render(<Probe />))
}
function mount(id, selectedModel = 'fixture-model') {
  session = createSession({
    id,
    selectedProvider: 'openai',
    selectedModel,
    space: 'system',
  })
  validation = true
  validating = false
  render()
}
function start(label, action) {
  const operation = { status: 'pending' }
  operations.set(label, operation)
  void action().then(
    (value) => {
      operation.status = 'fulfilled'
      operation.value = value
    },
    (error) => {
      operation.status = 'rejected'
      operation.error = String(error)
    }
  )
}
function enqueue(value, paused = true) {
  let id
  flushSync(() => {
    id = surface.queuedComposerDrafts.enqueueDraft(
      {
        ...surface.composerDraft.draft,
        value,
      },
      { paused }
    )
  })
  return id
}

window.composerLifecycle = {
  account,
  appConfig,
  managedModels,
  message,
  translate,
  ipc: {
    settings: {
      listFeatures: async () => ({ ok: true, data: [] }),
      onFeaturesChanged: () => () => {},
      listProviderModels: async (request) => ({
        ok: true,
        data: {
          provider: request.provider,
          source: 'remote',
          fetchedAt: Date.now(),
          models: [
            { id: 'fixture-model', label: 'Fixture model' },
            { id: 'next-model', label: 'Next model' },
          ],
        },
      }),
    },
  },
  mount,
  unmount: () => flushSync(() => root.render(null)),
  setRunning: (value) => {
    session = { ...session, runtime: { ...session.runtime, status: value ? 'running' : 'idle' } }
    render()
  },
  send(label, value) {
    flushSync(() => surface.composerDraft.setInput(value))
    start(label, () => surface.handleSend())
  },
  answer(approved, cardId = surface.preflightUserActionCard?.id) {
    flushSync(() =>
      surface.resolvePreflightUserActionCard({
        cardId,
        approved,
        actionKind: approved ? 'acknowledge' : 'reject',
      })
    )
  },
  enqueue,
  run: (label, id) => start(label, () => surface.queuedComposerDrafts.runDraftNow(id)),
  guide: (label, id) => start(label, () => surface.guideQueuedComposerDraft(id)),
  continue: (label, value) => start(label, () => surface.continueGoal(value)),
  widget: (value) =>
    window.dispatchEvent(new CustomEvent(HTML_PREVIEW_PROMPT_EVENT, { detail: { prompt: value } })),
  holdValidation: () => {
    validation = 'held'
    validating = false
  },
  releaseValidation: (value) => releaseValidation(value),
  rejectValidation: () => {
    validation = false
  },
  chooseModel: (model) =>
    flushSync(() => surface.composerOptions.modelSelector.onChange('openai', model)),
  updateProvider(patch) {
    providerRuntimeConfigs = providerRuntimeConfigs.map((config) => ({ ...config, ...patch }))
    render()
  },
  snapshot: () => ({
    model: session.selectedModel,
    visibleModel: surface.composerOptions.modelSelector?.model,
    models:
      surface.composerOptions.modelSelector?.providers.flatMap((provider) =>
        provider.models.map((model) => model.value)
      ) ?? [],
    modelDisabled: surface.composerOptions.modelSelector?.disabled ?? false,
    status: session.runtime.status,
    sends: [...sends],
    notices: [...notices],
    signInRequests,
    validating,
    operations: Object.fromEntries([...operations].map(([key, value]) => [key, { ...value }])),
  }),
}
