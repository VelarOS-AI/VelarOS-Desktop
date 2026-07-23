import { toNullable } from '@velaros/core'
import type { CustomSubAgentDefinition, SubAgentTypeId } from '@velaros/core/constants/subAgent'
import {
  SubAgentToolCategoriesByType,
  SubAgentToolNamesByType,
} from '@velaros/core/constants/subAgent'
import type {
  AgentRoleId,
  TeamExecutionPhase,
  TeamModelRouteCategory,
  TeamWorkerType,
  ToolCategoryId,
} from '@velaros/core/types'

interface SubAgentTypeDefinition {
  subagentType: SubAgentTypeId
  workerType: TeamWorkerType
  roleId: AgentRoleId
  routeCategory: TeamModelRouteCategory
  toolCategories: readonly ToolCategoryId[]
  toolNames: readonly string[]
  writeScope: Nullable<string>
  readonlyDefault: boolean
  promptAppend: Nullable<string>
}

const SubAgentTypeToWorkerType: Record<SubAgentTypeId, TeamWorkerType> = {
  explore: 'scout',
  edit: 'coder',
  verify: 'verifier',
  general: 'synthesizer',
  browser: 'browser',
  shell: 'executor',
  review: 'verifier',
  ci: 'scout',
  experiment: 'coder',
  office: 'coder',
  recipe: 'browser',
  memory: 'synthesizer',
}

const SubAgentReadonlyDefaults: Partial<Record<SubAgentTypeId, boolean>> = {
  explore: true,
  review: true,
  ci: true,
}

const SubAgentWriteScopeByType: Partial<Record<SubAgentTypeId, string>> = {
  edit: 'workspace-mutate',
  verify: 'workspace-mutate',
  experiment: 'workspace-mutate',
}

const ReadonlyWorkspaceBoundary = [
  '只读边界：不得创建/新建文件，不得修改文件，不得删除文件，不得移动或复制文件。',
  '命令只能用于观察：ls、git status、git log、git diff、find、grep、cat、head、tail 等；不要运行会改变状态的命令、重定向、heredoc、安装依赖或 git 写操作。',
  '输出聚焦可复用发现：关键文件/符号、证据、风险、后续建议；不要生成临时文件或文档。',
].join('\n')

const VerificationEvidenceProtocol = [
  '验证模式：只运行能证明结果的检查，目标是尝试发现问题，而不是替实现背书。',
  '不要修改项目文件，不安装依赖，不执行 git add/commit/push 等写操作；如确需临时脚本，只能放系统临时目录并在结果中说明。',
  '每个检查必须包含命令证据：检查目标、Command run、Output observed、Result=PASS/FAIL；只读代码不是 PASS 证据。',
  '结尾单独输出一行 verdict：VERDICT: PASS、VERDICT: FAIL 或 VERDICT: PARTIAL。',
].join('\n')

const SubAgentPromptAppends: Partial<Record<SubAgentTypeId, string>> = {
  explore: ['只读探索：快速搜索、阅读和归纳代码结构。', ReadonlyWorkspaceBoundary].join('\n'),
  shell: '专注终端/命令执行；改动应最小且可解释。',
  review: [
    '代码审查模式：只读审查，不修改文件。按 severity 列出 findings（file/line/issue/suggestion）。',
    ReadonlyWorkspaceBoundary,
  ].join('\n'),
  ci: [
    'CI/测试失败诊断：只读分析日志、配置和失败根因，给出修复建议。',
    ReadonlyWorkspaceBoundary,
  ].join('\n'),
  verify: VerificationEvidenceProtocol,
  experiment: '隔离试验：在 sandbox 内尝试方案；完成后给出可合并建议与风险。',
  office:
    '办公产物模式：只使用固定 Office 工具面生成、转换、预览或轻量编辑交付物；不要扩展到代码改动。',
  recipe: '浏览器流程配方模式：专注 browser_recipe 和站点私有工区文件；优先预演，再执行受控流程。',
  memory: '记忆管理模式：先搜索/读取已有记忆，再合并保存或归档；避免创建平行重复记忆。',
}

function mapTeamWorkerRole(workerType: TeamWorkerType): AgentRoleId {
  switch (workerType) {
    case 'planner':
      return 'architect'
    case 'browser':
      return 'browser'
    case 'coder':
    case 'verifier':
      return 'coder'
    case 'executor':
    case 'scout':
      return 'operator'
    default:
      return 'chat'
  }
}

function mapTeamWorkerRouteCategory(workerType: TeamWorkerType): TeamModelRouteCategory {
  switch (workerType) {
    case 'planner':
      return 'planner'
    case 'scout':
      return 'scout'
    case 'browser':
      return 'browser'
    case 'coder':
    case 'executor':
      return 'writer'
    case 'verifier':
      return 'verifier'
    case 'intake':
      return 'classifier'
    default:
      return 'synthesizer'
  }
}

interface ResolvedSubAgentTypeConfig {
  subagentType: SubAgentTypeId
  workerType: TeamWorkerType
  roleId: AgentRoleId
  routeCategory: TeamModelRouteCategory
  toolCategories: readonly ToolCategoryId[]
  toolNames: readonly string[]
  writeScope: Nullable<string>
  readonlyDefault: boolean
  promptAppend: Nullable<string>
  /** 文件式自定义 agent id；内置类型派发时为 null。 */
  customAgentId?: Nullable<string>
  /** 自定义 agent 展示名；内置类型派发时为 null。 */
  customAgentName?: Nullable<string>
}

function resolveSubAgentTypeDefinition(subagentType: SubAgentTypeId): SubAgentTypeDefinition {
  const workerType = SubAgentTypeToWorkerType[subagentType]
  return {
    subagentType,
    workerType,
    roleId: mapTeamWorkerRole(workerType),
    routeCategory: mapTeamWorkerRouteCategory(workerType),
    toolCategories: SubAgentToolCategoriesByType[subagentType],
    toolNames: SubAgentToolNamesByType[subagentType] ?? [],
    writeScope: toNullable(SubAgentWriteScopeByType[subagentType]),
    readonlyDefault: !!SubAgentReadonlyDefaults[subagentType],
    promptAppend: toNullable(SubAgentPromptAppends[subagentType]),
  }
}

function resolveSubAgentTypeConfig(subagentType: SubAgentTypeId): ResolvedSubAgentTypeConfig {
  return resolveSubAgentTypeDefinition(subagentType)
}

/**
 * 从文件式自定义 agent 定义解析运行配置：路由/角色/阶段/写租约全部沿用 base 内置类型，
 * 自定义只覆盖工具分类、只读默认值，并把正文提示词追加在 base promptAppend 之后
 * （base 的安全边界文案先行，自定义提示词不能顶掉它）。
 */
function resolveCustomSubAgentTypeConfig(
  definition: CustomSubAgentDefinition
): ResolvedSubAgentTypeConfig {
  const base = resolveSubAgentTypeDefinition(definition.base)
  const promptAppend = [base.promptAppend, definition.promptMarkdown.trim() || null]
    .filter(Boolean)
    .join('\n\n')
  return {
    ...base,
    toolCategories: definition.toolCategories ?? base.toolCategories,
    readonlyDefault: definition.readonly ?? base.readonlyDefault,
    promptAppend: promptAppend || null,
    customAgentId: definition.id,
    customAgentName: definition.name,
  }
}

function mapSubAgentWorkerPhase(subagentType: SubAgentTypeId): TeamExecutionPhase {
  switch (subagentType) {
    case 'explore':
    case 'ci':
      return 'researching'
    case 'verify':
    case 'review':
      return 'verifying'
    case 'browser':
    case 'recipe':
      return 'executing-tool'
    case 'shell':
      return 'executing-tool'
    case 'edit':
    case 'experiment':
    case 'general':
    default:
      return 'executing'
  }
}

export {
  mapSubAgentWorkerPhase,
  mapTeamWorkerRole,
  mapTeamWorkerRouteCategory,
  resolveCustomSubAgentTypeConfig,
  resolveSubAgentTypeConfig,
  resolveSubAgentTypeDefinition,
  SubAgentTypeToWorkerType,
}
export type { ResolvedSubAgentTypeConfig, SubAgentTypeDefinition }
