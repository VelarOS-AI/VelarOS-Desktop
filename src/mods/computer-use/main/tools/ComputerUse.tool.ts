import { computerTools } from '@velaros-ai/computer/tools'

import type { ToolContext, VelaTool } from '../../../../main/tools/ToolTypes'
import { isComputerUseRuntimeReady } from '../runtime/ComputerUseReadiness'

type ComputerUseToolCollection = Record<string, VelaTool<any>>

/**
 * Computer Use 的能力门属于 Mod 自身：停用 Mod 会撤下整组工具；Mod 启用但资源/权限未就绪时，
 * 每个工具仍 fail-closed，不进入模型目录。
 */
export const ComputerUseTools = Object.freeze<ComputerUseToolCollection>(
  Object.fromEntries(
    Object.entries(computerTools).map(([name, tool]) => [
      name,
      {
        ...tool,
        hideWhenUnavailable: true,
        isAvailable: (context: ToolContext) =>
          context.codingSession.hasPromptFeatureAccess('computer-use') &&
          isComputerUseRuntimeReady(),
      },
    ])
  )
)
