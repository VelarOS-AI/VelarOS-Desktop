// 用途：真实简历创建与成员页面，仅替换账号、IPC 和全局通知边界。
import './fixture.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'
// 招募与记忆均按需打开；夹具显式预加载这些原语，避免首次交互触发依赖预构建重载。
import '@velaros-ai/ui/conversation'
import '@velaros-ai/ui/primitives/display/Label'
import '@velaros-ai/ui/primitives/forms/Select'
import '@velaros-ai/ui/primitives/forms/Textarea'
import '@velaros-ai/ui/primitives/overlays/Dialog'
import '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import '@velaros-ai/ui/product/layout/Settings'
import '@phosphor-icons/react/dist/csr/Trash'
import '@phosphor-icons/react/dist/csr/X'
import 'ahooks'

import { ServerPersonTemplates } from '@test/peopleCatalog'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import { Result } from '@velaros-ai/velaros/core/result'

import '@/errors'
import { PeopleSurface } from '@/features/people/PeopleSurface'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'

const listeners = new Map()
const calls = []
const people = []
const unhandled = []
const pending = []
let holdNext = false
let failNext = false
let templatesUnavailable = false
const emit = (kind) => {
  for (const listener of listeners.get(kind) ?? []) listener()
}
window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))
window.teamUiProof = {
  disconnectTemplates() {
    templatesUnavailable = true
  },
  holdNextCreate() {
    holdNext = true
  },
  failNextCreate() {
    failNext = true
  },
  releaseCreate() {
    pending.shift()?.()
  },
  seedDesignRoster(fullProfile = false) {
    const samples = [
      {
        id: '00000000-0000-4000-8000-000000000002',
        name: '程墨',
        specialty: '项目统筹',
        description: '明确交付目标，拆解任务、协调负责人，让工作有序推进。',
      },
      {
        id: '00000000-0000-4000-8000-000000000003',
        name: '许诺',
        specialty: '产品策划',
        description: '把用户问题转成清晰需求，梳理流程与验收标准。',
      },
      {
        id: '00000000-0000-4000-8000-000000000004',
        name: '林澈',
        specialty: '前端开发',
        description: '将设计落成响应式界面，完善交互与页面性能。',
      },
    ]
    people.splice(
      0,
      people.length,
      ...(fullProfile ? samples.slice(0, 1) : samples).map((sample) => {
        const template = ServerPersonTemplates.find(
          (candidate) => candidate.name === sample.specialty
        )
        return {
          ...sample,
          id: fullProfile ? '00000000-0000-4000-8000-000000000006' : sample.id,
          description: fullProfile ? template.description : sample.description,
          tags: [],
          templateId: template.id,
          templateVersion: template.version,
          createdAt: 0,
          configuration: {
            ...structuredClone(template.configuration),
            instructions: fullProfile
              ? template.configuration.instructions
              : '## 工作方式\n\n- 明确目标与交付标准；\n- 拆解任务并协调负责人；\n- 跟进依赖，汇总结果与风险。',
          },
        }
      })
    )
    emit('people')
  },
  subscribe(kind, callback) {
    const current = listeners.get(kind) ?? new Set()
    listeners.set(kind, current)
    current.add(callback)
    return () => current.delete(callback)
  },
  invoke(kind, request) {
    calls.push({ kind, request: structuredClone(request) })
    if (kind === 'people.list') return Result.ok(structuredClone(people))
    if (kind === 'templates.list') {
      if (templatesUnavailable) throw Error('服务器人才库暂时不可用。')
      return Result.ok(structuredClone(ServerPersonTemplates))
    }
    if (kind === 'features.list')
      return Result.ok([{ id: 'sample-feature', name: '资料整理', installed: true }])
    if (kind === 'memory.entries') {
      const person = people.find((candidate) => candidate.id === request.personId)
      const source = `local:${person.id}`
      return Result.ok({
        provider: 'local',
        source,
        status: 'completed',
        nextPage: null,
        total: 2,
        records: [
          {
            reference: { source, id: 'work-preference' },
            type: 'user',
            title: `${person.name}的工作偏好`,
            description: '汇报时先给结论，再说明进度与需要协调的问题。',
            content: '先说明本次交付结果，再列出尚未解决的依赖与下一步安排。',
            tags: [],
            updatedAt: '2026-11-13T09:30:00+08:00',
          },
          {
            reference: { source, id: 'review' },
            type: 'work',
            title: '任务验收经验',
            description: '开始工作前明确验收标准，完成后核对实际结果。',
            content: '任务需要明确的输入、产物、负责人和验收条件。',
            tags: [],
            updatedAt: '2026-11-12T14:20:00+08:00',
          },
        ],
      })
    }
    if (kind === 'people.create') {
      if (failNext) {
        failNext = false
        throw Error('本次创建失败，请重试。')
      }
      const commit = () => {
        const template = ServerPersonTemplates.find((profile) => profile.id === request.templateId)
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
        <Route path="/teams" element={<PeopleSurface />} />
      </Routes>
    </MemoryRouter>
  </I18nContext.Provider>
)
