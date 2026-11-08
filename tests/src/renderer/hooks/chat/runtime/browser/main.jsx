// 用途：真实交互恢复和回答钩子只替换 Main IPC 与全局消息出口。
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { useChatInteractionAnswer } from '@/hooks/chat/runtime/hooks/useChatExecutionActions/useChatInteractionAnswer'
import { reconcileSessionPendingInteractionWithMain } from '@/hooks/chat/runtime/ipc/chatSessionPendingInteractionEffects'
import {
  getChatState,
  setChatState,
  updateChatSession,
  useChatStore,
} from '@/hooks/chat/runtime/models/chatStore'
import {
  loadAllSessionsFromDisk,
  loadStartupSessionFromDisk,
} from '@/hooks/chat/state/session/chatSessionDiskIO'
import { createFolder, createSession } from '@/hooks/chat/state/session/chatSessionFactories'
import { serializeSessionForDiskSnapshot } from '@/hooks/chat/state/session/chatSessionPersistence'

import { createChatSessionDiskEntry } from '../../../../fixtures/chatSessionSnapshot'

const root = createRoot(document.getElementById('root'))
const notices = []
const reports = []
const streams = []
const failures = []
const operations = new Map()
let answer
let mode = 'none'
let releaseQuery
let queryWaiting = false
let answerCalls = 0
const translate = (key) => key
const message = { error: (notice) => notices.push(notice) }

function pendingSession() {
  const session = createSession({
    id: 'pending-member',
    folderId: 'pending-folder',
    space: 'system',
  })
  return {
    ...session,
    runtime: {
      ...session.runtime,
      status: 'awaiting-input',
      teamPhase: 'waiting-confirmation',
      awaitingInputExecutionId: 'run-1',
      awaitingInputQuestion: 'Which value?',
      lastRunStartedAt: 1,
    },
    messages: [
      {
        id: 'question-message',
        role: 'assistant',
        timestamp: 1,
        blocks: [
          {
            type: 'interaction',
            id: 'question',
            kind: 'input',
            message: 'Which value?',
            status: 'pending',
          },
          {
            type: 'interaction',
            id: 'confirmation',
            kind: 'confirm',
            message: 'Continue?',
            status: 'pending',
          },
        ],
      },
    ],
  }
}
function summarize(session) {
  return {
    status: session.runtime.status,
    isStreaming: session.isStreaming,
    startedAt: session.runtime.lastRunStartedAt,
    question: session.runtime.awaitingInputQuestion,
    cards: session.messages.flatMap((item) =>
      item.blocks
        .filter((block) => block.type === 'interaction')
        .map((block) => ({ id: block.id, status: block.status }))
    ),
  }
}
function Probe() {
  answer = useChatInteractionAnswer({
    prepareSessionStreamStart: () => {},
    markSessionStreaming: (_sessionId, value) => streams.push(value),
    handleExecutionFailureForSession: (_sessionId, error) => failures.push(String(error)),
  })
  const session = useChatStore((state) => state.chat.sessions[0])
  return <output id="interaction">{JSON.stringify(session ? summarize(session) : null)}</output>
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
function diskEntry() {
  return createChatSessionDiskEntry(serializeSessionForDiskSnapshot(pendingSession()))
}
function report(error) {
  reports.push(String(error))
}

window.interactionRecovery = {
  message,
  translate,
  ipc: {
    chat: {
      async hasPendingExecutionInteraction({ kind }) {
        if (mode === `reject-${kind}`) throw new Error(`${kind} query unavailable`)
        if (mode === 'held-input' && kind === 'input') {
          queryWaiting = true
          return new Promise((_resolve, reject) => {
            releaseQuery = () => reject(new Error('late query unavailable'))
          })
        }
        return mode === 'pending' && kind === 'input'
          ? {
              ok: true,
              data: {
                available: true,
                interaction: {
                  kind: 'input',
                  executionId: 'run-1',
                  requestId: 'question',
                  question: 'Which value?',
                },
              },
            }
          : { ok: true, data: { available: false } }
      },
      async answerInteraction() {
        answerCalls++
        throw new Error('answer unavailable')
      },
      loadStartupSessionState: async () => ({
        ok: true,
        data: { activeEntry: diskEntry(), sessionCount: 1 },
      }),
      loadAllSessionStates: async () => ({ ok: true, data: [diskEntry()] }),
    },
  },
  mount(queryMode) {
    mode = queryMode
    queryWaiting = false
    const session = pendingSession()
    const folder = {
      ...createFolder({ id: session.folderId }),
      memberSessionIds: [session.id],
      activeMemberSessionId: session.id,
    }
    flushSync(() => {
      setChatState({ sessions: [session], folders: [folder], activeFolderId: folder.id })
      root.render(<Probe />)
    })
  },
  reconcile(label, queryMode) {
    mode = queryMode
    const original = pendingSession()
    start(label, async () => {
      const result = await reconcileSessionPendingInteractionWithMain(original, report)
      return { same: result === original, ...summarize(result) }
    })
  },
  load(label, kind, queryMode) {
    mode = queryMode
    start(label, async () => {
      const result =
        kind === 'startup'
          ? (await loadStartupSessionFromDisk(report, () => true)).session
          : (await loadAllSessionsFromDisk(report, () => true)).sessions[0]
      return summarize(result)
    })
  },
  answer: (label) => start(label, () => answer('pending-member', 'question', { text: '42' })),
  releaseQuery: () => releaseQuery(),
  advance() {
    flushSync(() =>
      updateChatSession('pending-member', (session) => ({
        ...session,
        isStreaming: true,
        runtime: {
          ...session.runtime,
          status: 'running',
          lastRunStartedAt: 2,
          awaitingInputQuestion: null,
        },
      }))
    )
  },
  snapshot: () => ({
    notices: [...notices],
    reports: [...reports],
    streams: [...streams],
    failures: [...failures],
    queryWaiting,
    answerCalls,
    session: getChatState().sessions[0] ? summarize(getChatState().sessions[0]) : null,
    operations: Object.fromEntries(
      [...operations].map(([label, operation]) => [label, { ...operation }])
    ),
  }),
}
