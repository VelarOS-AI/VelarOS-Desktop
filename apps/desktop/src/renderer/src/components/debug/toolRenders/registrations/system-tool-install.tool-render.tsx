import { lazy } from 'react'

import { SystemToolInstallToolNames } from '@shared/constants/toolRendering'
import { defineToolRenderRegistration } from '@utils/tool/ToolRenderRegistry'

// PERF GUARD: 注册文件会被 eager 扫描，实际 renderer 必须保留在 React.lazy 后面。
const LazySystemToolInstallToolRender = lazy(async () =>
  import('../systemToolInstall/SystemToolInstallToolRender').then((module) => ({
    default: module.SystemToolInstallToolRender,
  }))
)

export default defineToolRenderRegistration({
  toolNames: SystemToolInstallToolNames,
  component: LazySystemToolInstallToolRender,
})
