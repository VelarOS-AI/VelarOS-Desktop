import { createRoot } from 'react-dom/client'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'
import SettingsPage from '@/pages/SettingsPage'
import '@/styles/index.css'

const locale = 'zh-CN'
const t = (key, params) => translateMessage(locale, key, params)
createRoot(document.getElementById('root')).render(
  <I18nContext.Provider value={{ locale, t }}>
    <SettingsPage
      requestedTab={new URLSearchParams(location.search).get('tab') ?? undefined}
      requestedFocus={new URLSearchParams(location.search).get('focus') ?? undefined}
    />
  </I18nContext.Provider>
)
