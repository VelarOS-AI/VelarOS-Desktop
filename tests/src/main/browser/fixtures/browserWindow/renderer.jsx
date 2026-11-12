import '@/styles/globalStyles'
import { createRoot } from 'react-dom/client'
import { BrowserWindowPage } from '@/features/browser/BrowserWindowPage'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'

createRoot(document.querySelector('#root')).render(
  <I18nContext.Provider value={{ locale: 'zh-CN', setLocale() {}, t: (key, params) => translateMessage('zh-CN', key, params) }}>
    <BrowserWindowPage />
  </I18nContext.Provider>
)
