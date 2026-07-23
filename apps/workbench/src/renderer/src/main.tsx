/** 独立 Workbench 应用渲染进程入口：安装占位宿主，挂载产品壳骨架。 */
import ReactDOM from 'react-dom/client'

import { installStandaloneWorkbenchHost } from './host/standaloneWorkbenchHost'
import { StandaloneWorkbenchApp } from './StandaloneWorkbenchApp'

import './index.css'

installStandaloneWorkbenchHost()

const rootElement = document.querySelector('#root')

if (!rootElement) {
  throw new Error('Missing standalone Workbench root element')
}

ReactDOM.createRoot(rootElement).render(<StandaloneWorkbenchApp />)
