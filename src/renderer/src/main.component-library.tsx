/** 组件库独立网页入口：不经 Electron 主应用路由，仅供浏览器预览。 */
import './errors'

import ReactDOM from 'react-dom/client'

import { ComponentLibraryPreviewRuntime } from './runtime/componentLibraryPreviewRuntime'

import './index.css'

async function bootstrapComponentLibrary(): Promise<void> {
  await import('@shared/extensions')

  Log.configure({
    appName: 'VelarOS Component Library',
    serviceName: 'component-library-browser',
    environment: import.meta.env.DEV ? 'development' : 'production',
    platform: 'browser',
  })

  // 本入口无任何错误边界,懒加载 chunk 失效会白屏;必须动态装载——该模块依赖
  // '@shared/extensions' 注入的全局,不能先于上面的 await 求值。
  const { installStaleModuleRecoveryListener } = await import('@utils/app/staleModuleRecovery')
  installStaleModuleRecoveryListener()

  const rootElement = document.querySelector('#root')

  if (!rootElement) {
    throw new RendererError('Missing component library root element')
  }

  ReactDOM.createRoot(rootElement).render(<ComponentLibraryPreviewRuntime />)
}

void bootstrapComponentLibrary()
