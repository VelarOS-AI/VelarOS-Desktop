// 用途：用真实设置行、开关和弹层验证执行环境概览。
import { createRoot } from 'react-dom/client'
import { SettingsCard } from '@velaros-ai/ui/product/layout/Settings'
import { I18nContext } from '@/i18n/core/I18nContext'
import { translateMessage } from '@/i18n/core/i18n.shared'
import { EnvironmentSettingsRow } from '@/components/settings/sections/EnvironmentSettingsRow'
import '@/styles/index.css'

const locale = new URLSearchParams(location.search).get('lang') ?? 'zh-CN'
const t = (key, params) => translateMessage(locale, key, params)
createRoot(document.getElementById('root')).render(
  <I18nContext.Provider value={{ locale, t }}>
    <SettingsCard>
      <EnvironmentSettingsRow />
    </SettingsCard>
  </I18nContext.Provider>
)
