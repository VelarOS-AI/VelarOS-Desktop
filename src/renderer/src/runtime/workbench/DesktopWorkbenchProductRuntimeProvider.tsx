import { type ReactElement, type ReactNode, useMemo } from 'react'

import {
  WorkbenchProductRuntimeProvider,
  type WorkbenchProductRuntimeValue,
} from '@velaros/workbench/composition'

import { useSystemConfig } from '@/hooks/app/provider/AppConfigProvider'

/** Desktop 配置 Context 到 Workbench 产品配置端口的唯一组合适配器。 */
export function DesktopWorkbenchProductRuntimeProvider({
  children,
}: {
  children: ReactNode
}): ReactElement {
  const systemConfig = useSystemConfig()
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
    }),
    [
      systemConfig.execution.defaultEditor,
      systemConfig.git.config,
      systemConfig.modelProvider.auxiliaryModels,
      systemConfig.modelProvider.providerRuntimeConfigs,
      systemConfig.modelProvider.setAuxiliaryModelConfig,
    ]
  )

  return <WorkbenchProductRuntimeProvider value={value}>{children}</WorkbenchProductRuntimeProvider>
}
