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
let holdNextRead = false

window.peopleProof = {
  holdNextRead() {
    holdNextRead = true
  },
  releaseRead() {
    pending.shift()?.()
  },
  invoke(method) {
    calls.push(method)
    if (method === 'listPeople') return Promise.resolve(Result.ok([]))
    if (method === 'listPersonTemplates') {
      const result = Result.ok(ServerPersonTemplates)
      if (!holdNextRead) return Promise.resolve(result)
      holdNextRead = false
      return new Promise((resolve) => pending.push(() => resolve(result)))
    }
    throw new Error(`浏览人才库时不应执行 ${method}`)
  },
  snapshot() {
    return { calls: [...calls], pending: pending.length }
  },
}

const i18n = {
  locale: 'zh-CN',
  setLocale: async () => {},
  t: (key, params) => translateMessage('zh-CN', key, params),
}
createRoot(document.getElementById('root')).render(
  <MemoryRouter initialEntries={['/teams?view=library']}>
    <I18nContext.Provider value={i18n}>
      <PeopleSurface
        onStartConversation={() => {
          throw new Error('浏览人才库时不应开始对话')
        }}
      />
    </I18nContext.Provider>
  </MemoryRouter>
)
