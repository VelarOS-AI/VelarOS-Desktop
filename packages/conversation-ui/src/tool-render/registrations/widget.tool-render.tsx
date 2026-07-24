import { lazy } from 'react'

import { defineToolRenderRegistration } from '../ToolRenderRegistry'
import { WidgetRenderToolNames } from '../toolRenderToolNames'

// PERF GUARD: 注册文件会被 eager 扫描；HtmlPreviewFrame/sandbox 尤其不能静态导入。
const LazyWidgetToolRender = lazy(async () =>
  import('../widget/WidgetToolRender').then((module) => ({
    default: module.WidgetToolRender,
  }))
)

export default defineToolRenderRegistration({
  toolNames: WidgetRenderToolNames,
  component: LazyWidgetToolRender,
})
