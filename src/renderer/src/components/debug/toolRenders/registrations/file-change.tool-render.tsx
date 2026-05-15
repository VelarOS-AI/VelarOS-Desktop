import { FileChangeToolNames } from '@shared/constants/toolRendering'
import { defineToolRenderRegistration } from '@utils/tool/ToolRenderRegistry'

import { FileChangeToolRender } from '../fileChange/FileChangeToolRender'

export default defineToolRenderRegistration({
  toolNames: FileChangeToolNames,
  component: FileChangeToolRender,
})
