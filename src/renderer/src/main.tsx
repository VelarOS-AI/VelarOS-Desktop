/** Electron 渲染进程入口：配置日志、挂载根组件。 */
import ReactDOM from 'react-dom/client'

import { installRuntimeInspectionBuffer } from '@utils/debug/runtimeInspectionBuffer'

import { RootRuntime } from './runtime/RootRuntime'

import './index.css'

import './errors'
import '@shared/extensions'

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
