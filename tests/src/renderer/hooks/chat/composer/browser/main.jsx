// 用途：以真实组合器、队列和 React 生命周期验证发送与目标提示的准入归属。
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import {
  ChatSurfaceComposer,
  ConversationComposerPortProvider,
  emptyConversationComposerPort,
} from '@velaros-ai/ui/conversation/composer'
import { ConversationLocalizationProvider } from '@velaros-ai/ui/conversation/i18n'
import { buildChatPageComposerControl } from '@/features/chat/hooks/useChatPageComposerSurface/buildChatPageComposerControl'
import { translateMessage } from '@/i18n/core/i18n.shared'
import { HTML_PREVIEW_PROMPT_EVENT } from '@velaros-ai/ui/conversation/html-preview/htmlPreviewConstants'
import { useChatPageComposerDraftQueueSubmission } from '@/features/chat/hooks/useChatPageComposerSurface/useChatPageComposerDraftQueueSubmission'
import { useChatQueuedSubmissionDrainEffect } from '@/hooks/chat/runtime/hooks/useChat/useChatQueuedSubmissionDrain'
import { useChatFeatureBindings } from '@/hooks/chat/runtime/hooks/useChat/useChatFeatureBindings'
import { queuedComposerDraftStore } from '@/hooks/chat/composer/QueuedComposerDraftStore'
import { snapshotComposerDraft } from '@/hooks/chat/composer/useChatComposerDraftState'
import {
  chatStore,
  enqueueDeferredChatSubmission,
  setChatState,
  setQueuedChatSubmissionsBySession,
} from '@/hooks/chat/runtime/models/chatStore'
import { createSession } from '@/hooks/chat/state/session/chatSessionFactories'

const root = createRoot(document.getElementById('root'))
const operations = new Map()
const sends = []
const sendFeatures = []
const featureListeners = new Set()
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
let locale = 'zh-CN'
let catalog = [
  { id: 'visualization', name: '可视化', description: '图表', enabled: true, installed: true },
]
const translate = (key, params) => translateMessage(locale, key, params)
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

function DeferredProbe({ id, send }) {
  useChatFeatureBindings(true)
  useChatQueuedSubmissionDrainEffect({
    nextQueuedSubmission: chatStore.getState().queuedSubmissionsBySession[id]?.[0],
    currentSessionId: id,
    runtimeStatus: 'idle',
    activeWorkspaceContextStreamActive: false,
    sendMessageRef: { current: send },
    queueDrainVersion: 0,
    setQueuedSubmissionsBySession: setQueuedChatSubmissionsBySession,
    setQueueDrainVersion: () => {},
  })
  return null
}

function Probe() {
  useChatFeatureBindings(true)
  surface = useChatPageComposerDraftQueueSubmission({
    currentSession: session,
    runtime: session.runtime,
    config: null,
    isStreaming: session.runtime.status === 'running',
    locale,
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
      sendFeatures.push(submission.features)
      sends.push({
        input: submission.displayText,
        goalMode: submission.goalMode,
        target: target.sessionId,
      })
      return true
    },
  })
  if (location.search === '?features') {
    const control = buildChatPageComposerControl({
      placeholder: 'Message',
      runtime: session.runtime,
      stopStreaming: () => {},
      wiring: surface,
    })
    return (
      <ConversationLocalizationProvider value={{ locale, t: translate }}>
        <ConversationComposerPortProvider value={emptyConversationComposerPort}>
          <ChatSurfaceComposer control={control} variant="default" />
        </ConversationComposerPortProvider>
      </ConversationLocalizationProvider>
    )
  }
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
  get locale() {
    return locale
  },
  setLocale(next) {
    locale = next
    render()
  },
  setCatalog(next) {
    catalog = next
  },
  ipc: {
    settings: {
      listFeatures: async () => ({ ok: true, data: { profile: 'lite', features: catalog } }),
      onFeaturesChanged: (listener) => {
        featureListeners.add(listener)
        return () => featureListeners.delete(listener)
      },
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
  selectFeatures: (features) => flushSync(() => surface.composerDraft.setFeatures(features)),
  setInput: (input) => flushSync(() => surface.composerDraft.setInput(input)),
  featureChange: (change) =>
    flushSync(() => {
      for (const listener of featureListeners) listener(change)
    }),
  defer: (id, features) =>
    enqueueDeferredChatSubmission({
      sessionId: id,
      id: 'late',
      message: { id: 'queued' },
      submission: { features, displayText: '延后发送' },
    }),
  drain: (id, send) => flushSync(() => root.render(<DeferredProbe id={id} send={send} />)),
  restore: (id) => {
    setChatState({ activeSessionId: id, sessions: [session], folders: [] })
    flushSync(() => root.render(null))
    render()
  },
  selections: (id) => ({
    draft: snapshotComposerDraft(id),
    queue: queuedComposerDraftStore.serialize(id),
    deferred: chatStore.getState().queuedSubmissionsBySession[id],
    sent: sendFeatures,
  }),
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
