// 用途：真实简历创建与成员页面，仅替换账号、IPC 和全局通知边界。
import './fixture.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'
// 简历、招募与记忆均按需打开；夹具显式预加载这些原语，避免交互中的依赖预构建重载。
import '@phosphor-icons/react/dist/csr/CaretDown'
import '@phosphor-icons/react/dist/csr/FolderOpen'
import '@phosphor-icons/react/dist/csr/GithubLogo'
import '@phosphor-icons/react/dist/csr/PencilSimple'
import '@phosphor-icons/react/dist/csr/Plus'
import '@velaros-ai/ui/conversation'
import '@velaros-ai/ui/primitives/display/Label'
import '@velaros-ai/ui/primitives/forms/Select'
import '@velaros-ai/ui/primitives/forms/Textarea'
import '@velaros-ai/ui/primitives/overlays/Dialog'
import '@velaros-ai/ui/primitives/overlays/Popover'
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
import { ChatTopBarResources } from '@/features/chat/surfaces/ChatTopBarResources'
import { createChatExecutionSendMessage } from '@/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionSendMessage'
import { getChatState, getDisplayedChatSession } from '@/hooks/chat/runtime/models/chatStore'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'
import TeamsPage from '@/pages/TeamsPage'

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
  subscribe(kind, callback) {
    const current = listeners.get(kind) ?? new Set()
    listeners.set(kind, current)
    current.add(callback)
    return () => current.delete(callback)
  },
  invoke(kind, request) {
    calls.push({ kind, request: structuredClone(request) })
    if (kind === 'people.list') return Result.ok(structuredClone(people))
    if (kind === 'templates.imported') return Result.ok([])
    if (kind === 'templates.list') {
      if (templatesUnavailable) throw Error('服务器人才库暂时不可用。')
      return Result.ok(structuredClone(ServerPersonTemplates))
    }
    if (kind === 'people.skills') return Result.ok(['核验资料来源'])
    if (kind === 'features.read') return Result.ok('对比原始资料。')
    if (kind === 'people.update' || kind === 'people.delete') {
      const index = people.findIndex((person) => person.id === request.personId)
      const current = people[index]
      if ((current.revision ?? 0) !== request.expectedRevision) throw Error('成员已在其他窗口更新')
      if (kind === 'people.delete') {
        people.splice(index, 1)
        emit('people')
        return Result.ok(undefined)
      }
      const { name, instructions, capabilities, responseStyle } = request
      people[index] = {
        ...current,
        name,
        revision: request.expectedRevision + 1,
        configuration: {
          instructions,
          capabilities,
          preferences: { language: 'auto', responseStyle },
        },
      }
      emit('people')
      return Result.ok(structuredClone(people[index]))
    }
    if (kind === 'people.clone') {
      const original = people.find((person) => person.id === request.sourcePersonId)
      const copied = {
        ...original,
        id: crypto.randomUUID(),
        name: request.name,
        configuration: { ...original.configuration, capabilities: request.capabilities },
      }
      people.push(copied)
      emit('people')
      return Result.ok(structuredClone(copied))
    }
    if (kind === 'features.list')
      return Result.ok({
        profile: 'pro',
        features: [
          ...['people', 'memory'].map((id) => ({
            id,
            name: id,
            installed: true,
            enabled: true,
            delivery: 'builtin',
            generation: null,
          })),
          {
            id: 'sample-feature',
            name: 'Research binder',
            description: 'File research notes with their sources.',
            defaultLocale: 'en-US',
            translations: { 'zh-CN': { name: '资料整理', description: '归档研究记录和来源。' } },
            installed: true,
            generation: 'fixture',
            version: '1.0.0',
            diagnostics: [],
            toolDependencies: [],
            source: 'native',
          },
        ],
      })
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
          portrait: template.portrait,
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
  async submit(text) {
    const send = createChatExecutionSendMessage(
      {
        locale: 'zh-CN',
        prepareSessionStreamStart() {},
        discardSessionStreamState() {},
        enqueueDeferredSubmission() {
          throw Error('首轮发送不应进入队列')
        },
        markSessionStreaming() {},
        handleExecutionFailureForSession(_id, error) {
          throw error
        },
      },
      {
        ports: {
          flushHistory: async () => {},
          sendRequest: async ({ sessionId, personId }) => {
            calls.push({ kind: 'chat.send', request: { sessionId, personId } })
          },
        },
      }
    )
    return send({
      displayText: text,
      summary: text,
      attachments: [],
      serialized: { role: 'user', textBlocks: [text], toolCalls: [] },
    })
  },
  chat() {
    const { id, personId } = getDisplayedChatSession()
    return { id, personId, count: getChatState().sessions.length }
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
    <MemoryRouter initialEntries={[window.location.hash === '#chat' ? '/chat' : '/teams']}>
      <Routes>
        <Route path="/teams" element={<TeamsPage />} />
        <Route path="/chat" element={<ChatTopBarResources resources={{ recentProjects: [] }} />} />
      </Routes>
    </MemoryRouter>
  </I18nContext.Provider>
)
