// 用途：在隔离 Electron 窗口挂载真实设置页，测试可切换应用语言。
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { GlobalMessageProvider } from '@/contexts/GlobalMessageContext'
import { FeatureSettingsSection } from '@/features/features/FeatureSettingsSection'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'

const root = createRoot(document.getElementById('root'))
function setLocale(locale) {
  flushSync(() =>
    root.render(
      <I18nContext.Provider
        value={{ locale, setLocale, t: (key, params) => translateMessage(locale, key, params) }}
      >
        <GlobalMessageProvider>
          <FeatureSettingsSection />
        </GlobalMessageProvider>
      </I18nContext.Provider>
    )
  )
}
window.setArchiveTestLocale = setLocale
setLocale('en-US')
