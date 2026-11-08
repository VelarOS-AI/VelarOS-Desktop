// 用途：真实记忆列表 hook/设置区，只控制 Main 记忆端口、外层配置与消息/i18n。
import { StrictMode, useLayoutEffect } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { MemorySettingsSection } from '@/features/memory/MemorySettingsSection'
import { useMemorySettings } from '@/features/memory/useMemorySettings'

const requests = []
const notices = []
const operations = new Map()
const unhandled = []
let root
let controller

window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function Controller() {
  const memory = useMemorySettings()
  useLayoutEffect(() => {
    controller = memory
  }, [memory])
  return (
    <output id="memory-state">
      {JSON.stringify({
        scopes: memory.scopes.map((scope) => ({
          scope: scope.scope,
          count: scope.count,
          updatedAt: scope.updatedAt,
          ids: scope.entries.map((entry) => entry.id),
        })),
        loading: memory.loading,
        error: memory.error?.message ?? null,
      })}
    </output>
  )
}

window.memoryProof = {
  config: {
    memory: {
      config: { enabled: true },
      isReady: true,
      isLoading: false,
      isSaving: false,
      issue: null,
      refresh: async () => Result.ok(undefined),
      setConfig: async () => Result.ok(undefined),
    },
  },
  mount({ mode = 'controller', strict = false } = {}) {
    root ??= createRoot(document.getElementById('root'))
    flushSync(() => root.render(null))
    controller = null
    const content = mode === 'section' ? <MemorySettingsSection /> : <Controller />
    flushSync(() => root.render(strict ? <StrictMode>{content}</StrictMode> : content))
  },
  call({ method, args = [], label }) {
    const target = controller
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
  message: {
    error: (value) => notices.push({ kind: 'error', ...value }),
    success: (value) => notices.push({ kind: 'success', ...value }),
  },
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
      state: controller
        ? {
            scopes: controller.scopes.map((scope) => ({
              scope: scope.scope,
              count: scope.count,
              updatedAt: scope.updatedAt,
              ids: scope.entries.map((entry) => entry.id),
            })),
            loading: controller.loading,
            error: controller.error?.message ?? null,
          }
        : null,
    }
  },
}
