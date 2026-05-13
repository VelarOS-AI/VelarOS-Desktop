/** Electron 渲染进程入口：配置日志、挂载根组件。 */
import ReactDOM from 'react-dom/client'
import '@shared/extensions'
import { RootRuntime } from './RootRuntime'
import { installRuntimeInspectionBuffer } from '@utils/debug/runtimeInspectionBuffer'
import './index.css'

Log.configure({
  appName: 'VelarOS Desktop',
  serviceName: 'renderer',
  environment: import.meta.env.DEV ? 'development' : 'production',
  platform: 'electron-renderer',
})

installRuntimeInspectionBuffer()

ReactDOM.createRoot(document.getElementById('root')!).render(<RootRuntime />)
