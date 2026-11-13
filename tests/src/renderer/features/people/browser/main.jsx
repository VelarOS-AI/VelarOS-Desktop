// 用途：真实人才库浏览、筛选和简历详情，目录直接消费产品定义，仅控制账号与进程通信边界。
import './fixture.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'

import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import { Result } from '@velaros-ai/velaros/core/result'

import { ServerPersonTemplates } from '@test/peopleCatalog'
import '@/errors'
import { PeopleSurface } from '@/features/people/PeopleSurface'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'

const calls = []
const unhandled = []
const listeners = new Map()
const pending = []
let holdNextRead = false
let account = {
  state: { status: 'ready', snapshot: { account: { id: 'people-browser-account' } } },
}
const i18n = {
  locale: 'zh-CN',
  setLocale: async () => {},
  t: (key, params) => translateMessage('zh-CN', key, params),
}
window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

function emit(kind, value) {
  for (const listener of [...(listeners.get(kind) ?? [])]) listener(value)
}

function catalog() {
  return {
    templates:
      account.state.snapshot.account.id === 'other-account'
        ? [
            ...ServerPersonTemplates,
            {
              ...ServerPersonTemplates[0],
              id: 'e6b2f0c9-c89e-4d54-9ddb-ce300c4841b6',
              origin: 'server',
              name: '新账号专属简历',
            },
          ]
        : ServerPersonTemplates,
    people: [],
  }
}

window.peopleProof = {
  account: () => account,
  subscribe(kind, listener) {
    if (!listeners.has(kind)) listeners.set(kind, new Set())
    listeners.get(kind).add(listener)
    return () => listeners.get(kind).delete(listener)
  },
  holdNextRead() {
    holdNextRead = true
  },
  releaseRead() {
    pending.shift()?.()
  },
  refreshTemplates() {
    document.querySelector('section[aria-label="人才库"] button[aria-label="刷新"]').click()
  },
  updateAccount(id = 'people-browser-account') {
    account = { state: { status: 'ready', snapshot: { account: { id } } } }
    emit('context')
    emit('account', account.state.snapshot)
  },
  invalidateAccount() {
    account = { state: { status: 'signed-out' } }
    emit('context')
    emit('invalidated')
  },
  invoke(method, request) {
    calls.push({ method, request: structuredClone(request) })
    if (method === 'listPeople') return Promise.resolve(Result.ok([]))
    if (method === 'listPersonTemplates') {
      const result = Result.ok(catalog().templates)
      if (holdNextRead) {
        holdNextRead = false
        return new Promise((resolve) => pending.push(() => resolve(result)))
      }
      return Promise.resolve(result)
    }
    throw new Error(`浏览人才库时不应执行写入：${method}`)
  },
  message: i18n.t,
  snapshot() {
    return {
      templates: structuredClone(ServerPersonTemplates),
      people: [],
      calls: structuredClone(calls),
      pending: pending.length,
      unhandled: [...unhandled],
    }
  },
}

createRoot(document.getElementById('root')).render(
  <MemoryRouter initialEntries={['/teams?view=library']}>
    <I18nContext.Provider value={i18n}>
      <PeopleSurface />
    </I18nContext.Provider>
  </MemoryRouter>
)
