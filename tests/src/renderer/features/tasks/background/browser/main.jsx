// 用途：实际任务页/model/hook，只有 Main 回执、外层会话名单和消息/i18n 是边界。
import {
  createContext,
  startTransition,
  StrictMode,
  Suspense,
  useLayoutEffect,
  useMemo,
} from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { useBackgroundTasksPageModel } from '@/features/tasks/background/useBackgroundTasksPageModel'
import TasksPage from '@/pages/TasksPage'

const Roster = createContext(null)
window.taskProofRosterContext = Roster
const requests = []
const listeners = new Set()
const notices = []
const operations = new Map()
const captured = new Map()
const unhandled = []
const suspendedRenders = []
const suspension = new Promise(() => {})
let root
let props
let committedProps
let controller

window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function Controller() {
  const model = useBackgroundTasksPageModel()
  useLayoutEffect(() => {
    controller = model
  }, [model])
  return (
    <output id="task-state">
      {JSON.stringify({
        ids: model.tasks.map((task) => task.id),
        loading: model.loading,
        error: model.error?.message ?? null,
      })}
    </output>
  )
}
function ScopeSuspender({ suspend, ids }) {
  if (suspend) {
    suspendedRenders.push(ids)
    throw suspension
  }
  return null
}
function Scene(value) {
  const roster = useMemo(
    () => ({
      folderGroups: [
        {
          members: value.ids.map((memberSessionId) => ({ memberSessionId })),
        },
      ],
    }),
    [value.ids]
  )
  useLayoutEffect(() => {
    committedProps = value
  }, [value])
  return (
    <Roster.Provider value={roster}>
      {value.mode === 'page' ? <TasksPage /> : <Controller />}
      <ScopeSuspender {...value} />
    </Roster.Provider>
  )
}
function view() {
  const content = (
    <Suspense fallback={<p>Suspended task scope</p>}>
      <Scene {...props} />
    </Suspense>
  )
  return props.strict ? <StrictMode>{content}</StrictMode> : content
}

window.taskProof = {
  mount(options = {}) {
    root ??= createRoot(document.getElementById('root'))
    flushSync(() => root.render(null))
    controller = null
    props = { ids: ['A'], strict: false, suspend: false, mode: 'controller', ...options }
    flushSync(() => root.render(view()))
  },
  render(patch) {
    props = { ...props, ...patch }
    flushSync(() => root.render(view()))
  },
  transition(patch) {
    props = { ...props, ...patch }
    startTransition(() => root.render(view()))
  },
  recover() {
    props = committedProps
    flushSync(() => root.render(view()))
  },
  capture(label) {
    captured.set(label, controller)
  },
  call({ method, args = [], label, from }) {
    const target = from ? captured.get(from) : controller
    operations.set(label, { status: 'pending' })
    void Promise.resolve()
      .then(() => target[method](...args))
      .then(
        (value) => operations.set(label, { status: 'fulfilled', value }),
        (error) => operations.set(label, { status: 'rejected', message: error.message })
      )
  },
  unmount() {
    flushSync(() => root.unmount())
    root = null
    controller = null
  },
  request(method, input) {
    return new Promise((resolve, reject) =>
      requests.push({ method, input, resolve, reject, settled: false })
    )
  },
  subscribe(listener) {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  changed() {
    for (const listener of listeners)
      listener({
        kind: 'velaros.systemBackgroundTasksChanged',
        changeKind: 'recorded',
        sessionId: 'A',
        taskIds: ['current-A'],
        changedAt: 1000,
      })
  },
  message: { error: (value) => notices.push(value) },
  complete(index, { data, failure, reject }) {
    const request = requests[index]
    if (request.settled) throw new Error('Boundary receipt was already delivered')
    request.settled = true
    if (reject) request.reject(new Error(reject))
    else if (failure) request.resolve(Result.fail(new AppError('IO', failure)))
    else request.resolve(Result.ok(data))
  },
  snapshot() {
    return {
      requests: requests.map(({ method, input, settled }) => ({ method, input, settled })),
      operations: Object.fromEntries(operations),
      notices,
      unhandled,
      suspendedRenders,
      subscriptions: listeners.size,
      state: controller
        ? {
            ids: controller.tasks.map((task) => task.id),
            loading: controller.loading,
            error: controller.error?.message ?? null,
          }
        : null,
    }
  },
}
