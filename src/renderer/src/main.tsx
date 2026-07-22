/** 须最先加载：后续 import 的依赖链可能在模块顶层使用 Log 等全局注入。 */
/** Electron 渲染进程入口：配置日志、挂载根组件。 */
import '@shared/extensions'

import './errors'

import ReactDOM from 'react-dom/client'

import { installStaleModuleRecoveryListener } from '@utils/app/staleModuleRecovery'
import { installRuntimeInspectionBuffer } from '@utils/debug/runtimeInspectionBuffer'

import { RootRuntime } from './runtime/RootRuntime'
import { installDesktopWorkbenchHost } from './runtime/workbench/installDesktopWorkbenchHost'

import './index.css'

Log.configure({
  appName: 'VelarOS Desktop',
  serviceName: 'renderer',
  environment: import.meta.env.DEV ? 'development' : 'production',
  platform: 'electron-renderer',
})

installRuntimeInspectionBuffer()
installStaleModuleRecoveryListener()
installDesktopWorkbenchHost()

// ChatPage 等首屏后半段使用动态 import；dev profile 需要保留完整资源时序，避免
// 浏览器默认 250 条上限把真正拖尾的模块丢掉。生产不扩大 performance entry buffer。
if (import.meta.env.DEV) globalThis.performance?.setResourceTimingBufferSize(4_000)

const rootElement = document.querySelector('#root')

if (!rootElement) {
  throw new RendererError('Missing renderer root element')
}

ReactDOM.createRoot(rootElement).render(<RootRuntime />)
