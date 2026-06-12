import type { SubAgentTypeId } from '@velaros/core/constants/subAgent'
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

const SubAgentPromptAppends: Partial<Record<SubAgentTypeId, string>> = {
  explore:
    '只读探索：不要修改任何文件。返回结构化发现（关键文件、符号、风险）。',
  shell: '专注终端/命令执行；改动应最小且可解释。',
  review:
    '代码审查模式：只读，不修改文件。按 severity 列出 findings（file/line/issue/suggestion）。',
  ci: 'CI/测试失败诊断：只读分析日志与失败根因，给出修复建议。',
  verify: '验证模式：运行测试/校验命令，报告 pass/fail 与关键输出。',
  experiment:
    '隔离试验：在 sandbox 内尝试方案；完成后给出可合并建议与风险。',
  office:
    '办公产物模式：只使用固定 Office 工具面生成、转换、预览或轻量编辑交付物；不要扩展到代码改动。',
  recipe:
    '浏览器流程配方模式：专注 browser_recipe 和站点私有工区文件；优先预演，再执行受控流程。',
  memory:
    '记忆管理模式：先搜索/读取已有记忆，再合并保存或归档；避免创建平行重复记忆。',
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
    writeScope: SubAgentWriteScopeByType[subagentType] ?? null,
    readonlyDefault: SubAgentReadonlyDefaults[subagentType] ?? false,
    promptAppend: SubAgentPromptAppends[subagentType] ?? null,
  }
}

function resolveSubAgentTypeConfig(subagentType: SubAgentTypeId): ResolvedSubAgentTypeConfig {
  return resolveSubAgentTypeDefinition(subagentType)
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
  resolveSubAgentTypeConfig,
  resolveSubAgentTypeDefinition,
  SubAgentTypeToWorkerType,
}
export type { ResolvedSubAgentTypeConfig, SubAgentTypeDefinition }
