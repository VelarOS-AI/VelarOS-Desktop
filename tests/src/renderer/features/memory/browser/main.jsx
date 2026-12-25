// 用途：实际记忆配置与成员侧栏，仅替换 IPC、外层配置与本地化端口。
import '../../teams/browser/fixture.css'
import '@/styles/entry/base/forms-scrollbar.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'
import '@velaros-ai/velaros/core'
import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { MemorySettingsSection } from '@/features/memory/MemorySettingsSection'
import { MemoryPanel } from '@/features/memory/MemoryPanel'

const requests = []
const unhandled = []
const events = new Map()
const configListeners = new Set()
let root
let config

window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function publishMemory(patch, saving = false) {
  config = {
    memory: {
      ...config.memory,
      config: { ...config.memory.config, ...patch },
      isSaving: saving,
    },
  }
  for (const listener of configListeners) listener()
}

config = {
  memory: {
    config: { provider: 'local', userProvider: 'local', mem0: { apiKey: '' } },
    isReady: true,
    isLoading: false,
    isSaving: false,
    issue: null,
    refresh: async () => Result.ok(undefined),
    async setConfig(patch) {
      publishMemory({}, true)
      const result = await window.memoryProof.request('config', patch)
      publishMemory(result.ok ? patch : {}, false)
      return result
    },
  },
}

window.memoryProof = {
  useConfig() {
    return useSyncExternalStore(
      (listener) => {
        configListeners.add(listener)
        return () => configListeners.delete(listener)
      },
      () => config
    )
  },
  mount(surface = 'memory') {
    root ??= createRoot(document.getElementById('root'))
    flushSync(() =>
      root.render(
        surface === 'settings' || surface === 'personalSettings' ? (
          <MemorySettingsSection peopleEnabled={surface === 'settings'} />
        ) : (
          <MemoryPanel
            key={surface}
            personId={surface === 'other' ? 'other-person' : 'f11d45b8-ae41-4db6-97de-c9b89d89c12a'}
            title={surface === 'other' ? 'Sam' : 'Alex'}
          />
        )
      )
    )
  },
  unmount() {
    flushSync(() => root.unmount())
    root = null
  },
  on(name, listener) {
    const listeners = events.get(name) ?? new Set()
    listeners.add(listener)
    events.set(name, listeners)
    return () => listeners.delete(listener)
  },
  emit(name, payload) {
    for (const listener of events.get(name) ?? []) listener(payload)
  },
  setMemoryConfig(patch) {
    flushSync(() => publishMemory(patch))
  },
  request(method, input) {
    return new Promise((resolve, reject) =>
      requests.push({ method, input, resolve, reject, settled: false })
    )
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
      unhandled,
    }
  },
}
