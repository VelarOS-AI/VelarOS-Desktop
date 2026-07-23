import { type ReactElement, type ReactNode, useMemo } from 'react'

import { BrowserCompositionProvider } from '@velaros/browser-composition'
import {
  WorkbenchChatProvider,
  WorkbenchProductRuntimeProvider,
  type WorkbenchProductRuntimeValue,
} from '@velaros/workbench/composition'

import { useSystemConfig } from '@/hooks/app/provider/AppConfigProvider'
import { desktopBrowserCompositionAdapter } from '@/runtime/browser/desktopBrowserCompositionAdapter'

import { desktopWorkbenchChatAdapter } from './chat/desktopWorkbenchChatAdapter'

import workbenchStyles from '@/styles/features/workbench/WorkbenchPage.module.css'

/** Desktop runtime 到 Workbench/Browser 产品 composition contract 的唯一根适配器。 */
export function DesktopWorkbenchProductRuntimeProvider({
  children,
}: {
  children: ReactNode
}): ReactElement {
  const systemConfig = useSystemConfig()
  // @arch-guard:suspend velaros/code-style/prefer-meaningful-use-memo 理由：Provider value 必须按配置切片保持引用稳定，避免整个 Workbench 产品树被无关 AppConfig 更新重渲染。
  const value = useMemo<WorkbenchProductRuntimeValue>(
    () => ({
      config: {
        defaultEditor: systemConfig.execution.defaultEditor,
        git: systemConfig.git.config,
        model: {
          auxiliaryModels: systemConfig.modelProvider.auxiliaryModels,
          providerRuntimeConfigs: systemConfig.modelProvider.providerRuntimeConfigs,
          setAuxiliaryModelConfig: systemConfig.modelProvider.setAuxiliaryModelConfig,
        },
      },
      ui: {
        chatPanel: {
          spinIcon: workbenchStyles.spinIcon,
          toolWindowPanel: workbenchStyles.toolWindowPanel,
          workbenchChatBody: workbenchStyles.workbenchChatBody,
          workbenchChatIconButton: workbenchStyles.workbenchChatIconButton,
          workbenchChatLoading: workbenchStyles.workbenchChatLoading,
          workbenchChatPanel: workbenchStyles.workbenchChatPanel,
          workbenchChatSessionCurrentTitle: workbenchStyles.workbenchChatSessionCurrentTitle,
          workbenchChatSessionMenuAnchor: workbenchStyles.workbenchChatSessionMenuAnchor,
          workbenchChatSessionMenuButton: workbenchStyles.workbenchChatSessionMenuButton,
          workbenchChatSessionMenuCheck: workbenchStyles.workbenchChatSessionMenuCheck,
          workbenchChatSessionMenuIcon: workbenchStyles.workbenchChatSessionMenuIcon,
          workbenchChatSessionMenuItem: workbenchStyles.workbenchChatSessionMenuItem,
          workbenchChatSessionMenuList: workbenchStyles.workbenchChatSessionMenuList,
          workbenchChatSessionMenuPanel: workbenchStyles.workbenchChatSessionMenuPanel,
          workbenchChatSessionMenuText: workbenchStyles.workbenchChatSessionMenuText,
          workbenchChatSessionMenuTitle: workbenchStyles.workbenchChatSessionMenuTitle,
          workbenchChatTopBar: workbenchStyles.workbenchChatTopBar,
        },
      },
    }),
    [
      systemConfig.execution.defaultEditor,
      systemConfig.git.config,
      systemConfig.modelProvider.auxiliaryModels,
      systemConfig.modelProvider.providerRuntimeConfigs,
      systemConfig.modelProvider.setAuxiliaryModelConfig,
    ]
  )

  return (
    <WorkbenchProductRuntimeProvider value={value}>
      <WorkbenchChatProvider adapter={desktopWorkbenchChatAdapter}>
        <BrowserCompositionProvider adapter={desktopBrowserCompositionAdapter}>
          {children}
        </BrowserCompositionProvider>
      </WorkbenchChatProvider>
    </WorkbenchProductRuntimeProvider>
  )
}
