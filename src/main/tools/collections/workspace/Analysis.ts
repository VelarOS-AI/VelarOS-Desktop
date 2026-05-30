/**
 * 代码分析工具集：死代码检测、依赖分析、导出覆盖率检查。
 *
 * 这些工具帮助模型在重构前快速定位可安全删除的代码，
 * 减少"改了一个文件却不知道影响哪里"的盲目操作。
 */

import { logRuntime } from '@velaros/core/logger'





export const log = logRuntime.tag('WorkspaceAnalysisTools')
