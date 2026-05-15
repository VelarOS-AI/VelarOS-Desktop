import { CommandToolNames } from '@shared/constants/toolRendering'
import { defineToolRenderRegistration } from '@utils/tool/ToolRenderRegistry'

import { CommandToolRender } from '../command/CommandToolRender'

export default defineToolRenderRegistration({
  toolNames: CommandToolNames,
  component: CommandToolRender,
})
