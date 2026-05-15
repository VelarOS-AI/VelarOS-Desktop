import { SystemToolInstallToolNames } from '@shared/constants/toolRendering'
import { defineToolRenderRegistration } from '@utils/tool/ToolRenderRegistry'

import { SystemToolInstallToolRender } from '../systemToolInstall/SystemToolInstallToolRender'

export default defineToolRenderRegistration({
  toolNames: SystemToolInstallToolNames,
  component: SystemToolInstallToolRender,
})
