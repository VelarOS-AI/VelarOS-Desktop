/** Electron 渲染进程入口：配置日志、挂载根组件。 */
// 全局样式表必须先于一切应用模块求值，组件样式才排在共享原语之后（见 styles/globalStyles.ts）。
import './styles/globalStyles'
import './errors'

import ReactDOM from 'react-dom/client'

import { Log } from '@velaros-ai/velaros/core'

import { installStaleModuleRecoveryListener } from '@/utils/app/staleModuleRecovery'
import { installRuntimeInspectionBuffer } from '@/utils/debug/runtimeInspectionBuffer'

import { RootRuntime } from './runtime/RootRuntime'
import { rendererHostPlatform } from './ipc'

Log.configure({
  appName: 'VelarOS Desktop',
  serviceName: 'renderer',
  environment: import.meta.env.DEV ? 'development' : 'production',
  platform: 'electron-renderer',
})

installRuntimeInspectionBuffer()
installStaleModuleRecoveryListener()
document.documentElement.dataset.hostPlatform = rendererHostPlatform

// ChatPage 等首屏后半段使用动态 import；dev profile 需要保留完整资源时序，避免
// 浏览器默认 250 条上限把真正拖尾的模块丢掉。生产不扩大 performance entry buffer。
if (import.meta.env.DEV) globalThis.performance?.setResourceTimingBufferSize(4_000)

const rootElement = document.querySelector('#root')

if (!rootElement) {
  throw new RendererError('Missing renderer root element')
}

ReactDOM.createRoot(rootElement).render(<RootRuntime />)
