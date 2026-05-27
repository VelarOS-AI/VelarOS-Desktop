/**
 * 代码分析工具集：死代码检测、依赖分析、导出覆盖率检查。
 *
 * 这些工具帮助模型在重构前快速定位可安全删除的代码，
 * 减少"改了一个文件却不知道影响哪里"的盲目操作。
 */
import { z } from 'zod'

import { logRuntime } from '@velaros/core/logger'
import { isTrue } from '@velaros/core/typeGuards'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'

import type { VelaTool } from './Types'

export const log = logRuntime.tag('WorkspaceAnalysisTools')
