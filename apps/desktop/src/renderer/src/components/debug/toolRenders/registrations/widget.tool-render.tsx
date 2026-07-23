import { lazy } from 'react'

import { defineToolRenderRegistration } from '@velaros/conversation-ui'

import { WidgetRenderToolNames } from '@shared/constants/toolRendering'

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
