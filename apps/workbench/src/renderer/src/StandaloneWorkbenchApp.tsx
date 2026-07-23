import type { ReactElement } from 'react'

import { WorkbenchProductRuntimeProvider } from '@velaros/workbench/composition'
import { WorkbenchLocalizationProvider } from '@velaros/workbench/i18n'

import { standaloneWorkbenchLocalization } from './host/standaloneWorkbenchLocalization'
import { standaloneWorkbenchProductRuntimeValue } from './host/standaloneWorkbenchProductRuntime'

/**
 * 独立 Workbench 应用的产品壳骨架。
 *
 * 本批只把 `@velaros/workbench` 的组合 Provider 装配起来并渲染一个占位壳，证明独立宿主适配器可以驱动
 * 产品边界。完整 IDE 界面（编辑器 / 文件树 / Git / 终端）随其 desktop CSS/hooks 耦合解除后从
 * `packages/workbench` 迁入，独立页与 Desktop 内嵌舞台共享同一批组件。
 */
export function StandaloneWorkbenchApp(): ReactElement {
  return (
    <WorkbenchLocalizationProvider value={standaloneWorkbenchLocalization}>
      <WorkbenchProductRuntimeProvider value={standaloneWorkbenchProductRuntimeValue}>
        <main className="standalone-workbench-shell">
          <h1>VelarOS Workbench</h1>
          <p>独立宿主骨架已启动。Workbench 产品端口已通过占位适配器安装。</p>
          <p className="standalone-workbench-shell__status">
            Kernel: 未连接（Phase 3 stub）· 待接入 kernel-protocol 客户端
          </p>
        </main>
      </WorkbenchProductRuntimeProvider>
    </WorkbenchLocalizationProvider>
  )
}
