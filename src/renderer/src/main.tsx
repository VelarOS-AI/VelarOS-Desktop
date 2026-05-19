/** 须最先加载：后续 import 的依赖链可能在模块顶层使用 Log / isBoolean 等全局注入。 */
/** Electron 渲染进程入口：配置日志、挂载根组件。 */
import '@shared/extensions'

import './errors'

import ReactDOM from 'react-dom/client'

import { installRuntimeInspectionBuffer } from '@utils/debug/runtimeInspectionBuffer'

import { RootRuntime } from './runtime/RootRuntime'

import './index.css'

Log.configure({
  appName: 'VelarOS Desktop',
  serviceName: 'renderer',
  environment: import.meta.env.DEV ? 'development' : 'production',
  platform: 'electron-renderer',
})

installRuntimeInspectionBuffer()

const rootElement = document.querySelector('#root')

if (!rootElement) {
  throw new RendererError('Missing renderer root element')
}

ReactDOM.createRoot(rootElement).render(<RootRuntime />)
