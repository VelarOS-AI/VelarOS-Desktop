// 用途：真实人才库浏览、筛选和简历详情，目录直接消费产品定义，仅控制账号与进程通信边界。
import './fixture.css'
import '@velaros-ai/ui/styles/tokens/theme-light.css'

import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import { Result } from '@velaros-ai/velaros/core/result'

import { SystemPersonTemplates } from '../../../../../../src/main/domain/rules/SystemPersonTemplates'
import '@/errors'
import { PeopleSurface } from '@/features/people/PeopleSurface'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'

const calls = []
const unhandled = []
const i18n = {
  locale: 'zh-CN',
  setLocale: async () => {},
  t: (key, params) => translateMessage('zh-CN', key, params),
}
window.addEventListener('unhandledrejection', (event) => unhandled.push(String(event.reason)))

window.peopleProof = {
  subscribe: () => () => {},
  invoke(method, request) {
    calls.push({ method, request: structuredClone(request) })
    if (method === 'getPeopleCatalog')
      return Promise.resolve(Result.ok({ templates: SystemPersonTemplates, people: [] }))
    throw new Error(`浏览人才库时不应执行写入：${method}`)
  },
  message: i18n.t,
  snapshot() {
    return {
      templates: structuredClone(SystemPersonTemplates),
      people: [],
      calls: structuredClone(calls),
      unhandled: [...unhandled],
    }
  },
}

createRoot(document.getElementById('root')).render(
  <MemoryRouter initialEntries={['/people']}>
    <I18nContext.Provider value={i18n}>
      <PeopleSurface />
    </I18nContext.Provider>
  </MemoryRouter>
)
