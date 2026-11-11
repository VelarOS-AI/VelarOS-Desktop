// 用途：真实简历创建与成员页面，仅替换账号、IPC 和全局通知边界。
import './fixture.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'

import { SystemPersonTemplates } from '@test/peopleCatalog'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import { Result } from '@velaros-ai/velaros/core/result'

import '@/errors'
import { PeopleSurface } from '@/features/people/PeopleSurface'
import { TeamsSurface } from '@/features/teams/TeamsSurface'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'

const listeners = new Map()
const calls = []
const people = []
const unhandled = []
const pending = []
let holdNext = false
let failNext = false
const emit = (kind) => {
  for (const listener of listeners.get(kind) ?? []) listener()
}
window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))
window.teamUiProof = {
  holdNextCreate() {
    holdNext = true
  },
  failNextCreate() {
    failNext = true
  },
  releaseCreate() {
    pending.shift()?.()
  },
  subscribe(kind, callback) {
    const current = listeners.get(kind) ?? new Set()
    listeners.set(kind, current)
    current.add(callback)
    return () => current.delete(callback)
  },
  invoke(kind, request) {
    calls.push({ kind, request: structuredClone(request) })
    if (kind === 'people.catalog')
      return Result.ok(structuredClone({ templates: SystemPersonTemplates, people }))
    if (kind === 'features.list')
      return Result.ok([{ id: 'sample-feature', name: '资料整理', installed: true }])
    if (kind === 'people.create') {
      if (failNext) {
        failNext = false
        throw Error('本次创建失败，请重试。')
      }
      const commit = () => {
        const template = SystemPersonTemplates.find((profile) => profile.id === request.templateId)
        const person = {
          id: crypto.randomUUID(),
          name: request.name,
          specialty: template.name,
          description: template.description,
          tags: [...template.tags],
          templateId: template.id,
          templateVersion: template.version,
          createdAt: Date.now(),
          configuration: {
            ...structuredClone(template.configuration),
            instructions: [template.configuration.instructions, request.extraInstructions]
              .filter(Boolean)
              .join('\n\n'),
            preferences: {
              ...template.configuration.preferences,
              responseStyle: request.responseStyle,
            },
            capabilities: request.capabilities,
          },
        }
        people.push(person)
        emit('people')
        return Result.ok(structuredClone(person))
      }
      if (holdNext) {
        holdNext = false
        return new Promise((resolve) => pending.push(() => resolve(commit())))
      }
      return commit()
    }
    throw Error(`成员流程不应调用 ${kind}`)
  },
  snapshot() {
    return structuredClone({ calls, people, unhandled, pending: pending.length })
  },
}
const i18n = {
  locale: 'zh-CN',
  setLocale: async () => {},
  t: (key, params) => translateMessage('zh-CN', key, params),
}
createRoot(document.getElementById('root')).render(
  <I18nContext.Provider value={i18n}>
    <MemoryRouter initialEntries={['/teams']}>
      <Routes>
        <Route path="/teams" element={<TeamsSurface />} />
        <Route path="/people" element={<PeopleSurface />} />
      </Routes>
    </MemoryRouter>
  </I18nContext.Provider>
)
