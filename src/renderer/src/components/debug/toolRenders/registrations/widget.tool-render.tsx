import { WidgetRenderToolNames } from '@shared/constants/toolRendering'
import { defineToolRenderRegistration } from '@utils/tool/ToolRenderRegistry'

import { WidgetToolRender } from '../widget/WidgetToolRender'

export default defineToolRenderRegistration({
  toolNames: WidgetRenderToolNames,
  component: WidgetToolRender,
})
