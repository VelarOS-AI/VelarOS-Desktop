/**
 * 根运行时：Hash 路由、开发者组件库预览、启动引导序列，以及主应用分包的按需加载。
 */
import { type ReactElement } from 'react'
import { HashRouter } from 'react-router-dom'

import { I18nProvider } from '@/i18n/core/I18nProvider'

import { AppConfigProvider } from './hooks/app/provider/AppConfigProvider'
import {
  ComponentLibraryPreviewRuntime,
  isComponentLibraryPreviewRuntime,
} from './runtime/componentLibraryPreviewRuntime'
import { StartupSequence } from './runtime/StartupSequence'

function RootRuntime(): ReactElement {
  if (isComponentLibraryPreviewRuntime()) {
    return <ComponentLibraryPreviewRuntime />
  }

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
