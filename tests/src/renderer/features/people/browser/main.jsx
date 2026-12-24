// 用途：使用受控目录回执验证真实人才库界面。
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
const pending = []
const imported = []
const importRequests = []
const params = new URLSearchParams(window.location.search)
const heldReads = new Set(params.getAll('hold'))
let holdNextRead = false

window.peopleProof = {
  holdNextRead() {
    holdNextRead = true
  },
  releaseRead() {
    pending.shift()?.()
  },
  invoke(method, request) {
    calls.push(method)
    if (method === 'listPeople' && heldReads.delete(method)) {
      return new Promise((resolve) => pending.push(() => resolve(Result.ok([]))))
    }
    if (method === 'listPeople') {
      const template = ServerPersonTemplates[0]
      return Promise.resolve(
        Result.ok(
          params.has('sample')
            ? [
                {
                  ...template,
                  templateId: template.id,
                  name: '示例成员',
                  createdAt: 1,
                  configuration: { ...template.configuration, capabilities: ['sample-review'] },
                },
              ]
            : []
        )
      )
    }
    if (method === 'listImportedPersonTemplates') return Promise.resolve(Result.ok([...imported]))
    if (method === 'pickDirectory') return Promise.resolve(Result.ok('D:/test/local-workflows'))
    if (method === 'importPersonTemplate') {
      importRequests.push(request)
      const name =
        request.name ?? (request.source === 'github' ? 'mattpocock/skills' : 'local-workflows')
      const template = {
        ...ServerPersonTemplates[0],
        id: crypto.randomUUID(),
        name,
        origin: request.source,
        suggestedName: undefined,
        portrait:
          request.source === 'github'
            ? 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII='
            : undefined,
        githubSource:
          request.source === 'github'
            ? {
                repository: 'mattpocock/skills',
                commit: 'abcdef0123456789abcdef0123456789abcdef01',
                path: 'skills',
              }
            : undefined,
        skillSummaries:
          request.source === 'github'
            ? [
                'review · 核对交付物',
                'debug · 复现错误',
                'doc · 写文档',
                'table · 整理表格',
                'chart · 可视化',
                'check · 核对资料',
              ]
            : undefined,
        description: request.description ?? 'Repository description',
        cover: request.source === 'custom' ? undefined : '# 仓库封面',
        configuration: {
          ...ServerPersonTemplates[0].configuration,
          instructions: request.instructions ?? 'Injected repository instructions.',
        },
      }
      imported.unshift(template)
      return Promise.resolve(Result.ok(template))
    }
    if (method === 'listPersonTemplates') {
      const result = Result.ok(ServerPersonTemplates)
      if (!holdNextRead && !heldReads.delete(method)) return Promise.resolve(result)
      holdNextRead = false
      return new Promise((resolve) => pending.push(() => resolve(result)))
    }
    throw new Error(`浏览人才库时不应执行 ${method}`)
  },
  snapshot() {
    return { calls: [...calls], pending: pending.length, importRequests: [...importRequests] }
  },
}

const i18n = {
  locale: 'zh-CN',
  setLocale: async () => {},
  t: (key, params) => translateMessage('zh-CN', key, params),
}
createRoot(document.getElementById('root')).render(
  <MemoryRouter initialEntries={[params.has('members') ? '/teams' : '/teams?view=library']}>
    <I18nContext.Provider value={i18n}>
      <PeopleSurface
        onStartConversation={() => {
          throw new Error('浏览人才库时不应开始对话')
        }}
      />
    </I18nContext.Provider>
  </MemoryRouter>
)
