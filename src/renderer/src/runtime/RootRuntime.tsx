/**
 * 根运行时：Hash 路由、启动引导序列，以及主应用分包的按需加载。
 */
import { type ReactElement } from 'react'
import { HashRouter } from 'react-router-dom'

import { I18nProvider } from '@/i18n'

import { AppConfigProvider } from '../hooks/app/provider/AppConfigProvider'

import { StartupSequence } from './StartupSequence'

function RootRuntime(): ReactElement {
  return (
    <HashRouter>
      <AppConfigProvider>
        <I18nProvider>
          <StartupSequence />
        </I18nProvider>
      </AppConfigProvider>
    </HashRouter>
  )
}

export { RootRuntime }
