import type {
  AgentRoleId,
  TeamExecutionPhase,
  TeamModelRouteCategory,
  TeamWorkerType,
  ToolCategoryId,
} from '../types'

import { SubAgentTypeIdValues } from './typedFieldAsserts'

const SubAgentTypeIds = SubAgentTypeIdValues
type SubAgentTypeId = (typeof SubAgentTypeIds)[number]

/**
 * 子 Agent 类型描述符——一个内置类型全部差异面的声明式单源（B4，参照 SpaceDescriptor 先例）。
 *
 * 取代旧「三重分类学」：SubAgentTypeId→workerType（映射表）→roleId / routeCategory（两个
 * switch 中转）+ 散落的工具面 / 只读默认 / 写租约 / 提示词面 / 执行相位五张小表。新增内置类型
 * = 新增一份描述符，派发链一律查表。
 */
interface SubAgentTypeDescriptor {
  /** 类型身份键（= SubAgentTypeId 枚举值）。 */
  id: SubAgentTypeId
  /** 团队模型矩阵的 worker 轴（模型路由 resolve 的第一参数）。 */
  workerType: TeamWorkerType
  /** 子 Agent 锁定的执行角色（QueryLoop 角色解析恒 locked 到它）。 */
  roleId: AgentRoleId
  /** 模型路由分类（派发 input.routeCategory 缺省时的类型默认值）。 */
  routeCategory: TeamModelRouteCategory
  /** worker 线程状态投影的执行相位。 */
  workerPhase: TeamExecutionPhase
  /** 类型默认工具分类面。 */
  toolCategories: readonly ToolCategoryId[]
  /** 固定小面工具名白名单（空数组 = 不按名收窄，按分类走）。 */
  toolNames: readonly string[]
  /** 写租约 scope；null = 只读派发不占写租约。 */
  writeScope: Nullable<string>
  /** 未显式指定 readonly 时的类型默认值。 */
  readonlyDefault: boolean
  /** 类型专属提示词追加段；自定义 agent 正文追加在其后（安全边界文案先行）。 */
  promptAppend: Nullable<string>
}

const DefaultMaxConcurrentSubAgents = 4
const DefaultMaxSubAgentsPerExecution = 32

/**
 * 子 Agent 软上限：单个子 Agent 运行超过此时长后，不硬杀，而是被注入一条收尾提醒
 * （要求立即停止调用工具、汇报进展/卡点/下一步并结束），带着当前进展返回父 Agent，
 * 由父 Agent 看一眼再决定是否续派或接手。中断权交给父线程，人类只控制父。
 */
const DefaultSubAgentSoftDeadlineMs = 20 * 60_000

/**
 * 整次执行墙钟硬兜底：主 Agent + 所有子 Agent 共享这一个总时长，超时整体中断。
 * 用于防止彻底跑飞/死循环（兜「慢挂」：某一步卡很久）。
 */
const DefaultExecutionWallClockDeadlineMs = 4 * 60 * 60_000
const GoalExecutionWallClockDeadlineMs = 24 * 60 * 60_000

/**
 * 隐藏步数熔断（**不进** `config`/`UI`/`prompt`，纯内部安全兜底）。当前默认设为
 * 高上限而非无限；复杂任务主要由模型自主收手、用户/系统中断和墙钟兜底控制，但异常续轮
 * 不能跑到不可达的轮次。
 *
 * 触发为软收尾：到软上限（硬上限 - `AgentTurnCapWindDownMargin`）注入一条收尾提醒让模型
 * 立即停手、汇报进展；之后最多再放行 `margin` 轮工具调用即强制收尾。`solo` 直接结束本次执行；
 * 子 `Agent` 带当前进展返回父 `Agent`。
 */
const SoloLoopMaxTurnsHardCap = 150
const SubAgentMaxTurnsHardCap = 80
const AgentTurnCapWindDownMargin = 2

/**
 * 派发进展记账（编排级"无进展熔断"，治"改→不够→查→反复横跳"的语义活锁）。
 *
 * 与墙钟/步数兜底互补：那两者兜的是单个 Agent 跑飞，这里兜的是**父 Agent 反复派发
 * 却不收敛**。两道闸：
 * - 硬拦截：同一 (类型 + 归一化 prompt) 第 N 次派发直接拒跑（纯冗余重复，零收益），
 *   退回引导让父 Agent 自行接手，且不消耗派发名额。
 * - 软提醒：同一目标往返超过阈值（且出现过 ≥2 种类型，典型 explore↔edit 横跳）时，
 *   仍放行本次，但在返回结果里追加一条"该目标已多次往返、请综合现有信息收口"的提醒。
 */
const SubAgentMaxIdenticalDispatches = 3
const SubAgentMaxRoundsPerTarget = 4

/**
 * 跨派发"发现复用"（治"无黑板 → 重新探索从零重付成本"）。
 *
 * 每个子 Agent 完成后，把其摘要作为"已知发现"按执行留存；后续同一执行内派发时，
 * 把最近若干条发现注入子 Agent 指令前缀，让被重新派发的 explore/edit 直接看到先前学到的东西，
 * 避免每轮从零重探。容量受限以免反向撑爆上下文。
 */
const SubAgentFindingsMaxRecords = 8
const SubAgentFindingsMaxCharsEach = 480

const SubAgentBlockedToolCategories = [] as const satisfies readonly ToolCategoryId[]
const SubAgentBlockedToolNames = [
  'dispatch_agent',
  'run_agent_workflow',
  'create_goal',
  'update_goal',
  'update_plan',
  'workspace_add_root',
  'request_confirmation',
  'show_user_action_cards',
  'read_background_job_output',
  'wait_background_jobs',
  'cancel_background_job',
] as const
const SubAgentBlockedToolNameSet: ReadonlySet<string> = new Set(SubAgentBlockedToolNames)

function isSubAgentBlockedToolName(toolName: string): boolean {
  return SubAgentBlockedToolNameSet.has(toolName)
}

// ── 类型描述符共享提示词面（安全边界文案，多类型复用）──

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

// ── 内置类型描述符单表（行为逐字节：值原样搬迁自旧三重分类学与散落小表）──

const SubAgentTypeDescriptors: Record<SubAgentTypeId, SubAgentTypeDescriptor> = {
  explore: {
    id: 'explore',
    workerType: 'scout',
    roleId: 'operator',
    routeCategory: 'scout',
    workerPhase: 'researching',
    toolCategories: ['workspace-inspect', 'web', 'code-intelligence', 'general'],
    toolNames: [],
    writeScope: null,
    readonlyDefault: true,
    promptAppend: ['只读探索：快速搜索、阅读和归纳代码结构。', ReadonlyWorkspaceBoundary].join('\n'),
  },
  edit: {
    id: 'edit',
    workerType: 'coder',
    roleId: 'coder',
    routeCategory: 'writer',
    workerPhase: 'executing',
    toolCategories: [
      'workspace-inspect',
      'workspace-edit',
      'workspace-execute',
      'code-intelligence',
      'general',
    ],
    toolNames: [],
    writeScope: 'workspace-mutate',
    readonlyDefault: false,
    promptAppend: null,
  },
  verify: {
    id: 'verify',
    workerType: 'verifier',
    roleId: 'coder',
    routeCategory: 'verifier',
    workerPhase: 'verifying',
    toolCategories: ['workspace-inspect', 'workspace-execute', 'general'],
    toolNames: [],
    writeScope: 'workspace-mutate',
    readonlyDefault: false,
    promptAppend: VerificationEvidenceProtocol,
  },
  general: {
    id: 'general',
    workerType: 'synthesizer',
    roleId: 'chat',
    routeCategory: 'synthesizer',
    workerPhase: 'executing',
    toolCategories: ['general', 'web', 'workspace-inspect'],
    toolNames: [],
    writeScope: null,
    readonlyDefault: false,
    promptAppend: null,
  },
  browser: {
    id: 'browser',
    workerType: 'browser',
    roleId: 'browser',
    routeCategory: 'browser',
    workerPhase: 'executing-tool',
    toolCategories: ['browser', 'web', 'general'],
    toolNames: [],
    writeScope: null,
    readonlyDefault: false,
    promptAppend: null,
  },
  shell: {
    id: 'shell',
    workerType: 'executor',
    roleId: 'operator',
    routeCategory: 'writer',
    workerPhase: 'executing-tool',
    toolCategories: ['workspace-inspect', 'workspace-execute', 'general'],
    toolNames: [],
    writeScope: null,
    readonlyDefault: false,
    promptAppend: '专注终端/命令执行；改动应最小且可解释。',
  },
  review: {
    id: 'review',
    workerType: 'verifier',
    roleId: 'coder',
    routeCategory: 'verifier',
    workerPhase: 'verifying',
    toolCategories: ['workspace-inspect', 'code-intelligence', 'general'],
    toolNames: [],
    writeScope: null,
    readonlyDefault: true,
    promptAppend: [
      '代码审查模式：只读审查，不修改文件。按 severity 列出 findings（file/line/issue/suggestion）。',
      ReadonlyWorkspaceBoundary,
    ].join('\n'),
  },
  ci: {
    id: 'ci',
    workerType: 'scout',
    roleId: 'operator',
    routeCategory: 'scout',
    workerPhase: 'researching',
    toolCategories: ['workspace-inspect', 'web', 'general'],
    toolNames: [],
    writeScope: null,
    readonlyDefault: true,
    promptAppend: [
      'CI/测试失败诊断：只读分析日志、配置和失败根因，给出修复建议。',
      ReadonlyWorkspaceBoundary,
    ].join('\n'),
  },
  experiment: {
    id: 'experiment',
    workerType: 'coder',
    roleId: 'coder',
    routeCategory: 'writer',
    workerPhase: 'executing',
    toolCategories: [
      'workspace-inspect',
      'workspace-edit',
      'workspace-execute',
      'code-intelligence',
      'general',
    ],
    toolNames: [],
    writeScope: 'workspace-mutate',
    readonlyDefault: false,
    promptAppend: '隔离试验：在 sandbox 内尝试方案；完成后给出可合并建议与风险。',
  },
  office: {
    id: 'office',
    workerType: 'coder',
    roleId: 'coder',
    routeCategory: 'writer',
    workerPhase: 'executing',
    toolCategories: ['office', 'general'],
    toolNames: [
      'tool_map',
      'tool_replace',
      'create_word_document',
      'create_spreadsheet',
      'create_presentation',
      'convert_word_to_pdf',
      'convert_pdf_to_word',
      'create_latex_pdf',
      'edit_pdf_document',
      'preview_office_document',
      'convert_document_to_markdown',
    ],
    writeScope: null,
    readonlyDefault: false,
    promptAppend:
      '办公产物模式：只使用固定 Office 工具面生成、转换、预览或轻量编辑交付物；不要扩展到代码改动。',
  },
  recipe: {
    id: 'recipe',
    workerType: 'browser',
    roleId: 'browser',
    routeCategory: 'browser',
    workerPhase: 'executing-tool',
    toolCategories: ['browser', 'general'],
    toolNames: [
      'tool_map',
      'tool_replace',
      'enter_browser_site',
      'get_browser_site_context',
      'get_browser_workspace_manifest',
      'browser_get_page_state',
      'browser_inspect_page',
      'browser_act',
      'browser_files',
      'browser_recipe',
    ],
    writeScope: null,
    readonlyDefault: false,
    promptAppend:
      '浏览器流程配方模式：专注 browser_recipe 和站点私有工区文件；优先预演，再执行受控流程。',
  },
  memory: {
    id: 'memory',
    workerType: 'synthesizer',
    roleId: 'chat',
    routeCategory: 'synthesizer',
    workerPhase: 'executing',
    toolCategories: ['memory', 'general'],
    toolNames: [
      'tool_map',
      'tool_replace',
      'search_memories',
      'save_memory',
      'get_memory',
      'archive_memory',
    ],
    writeScope: null,
    readonlyDefault: false,
    promptAppend: '记忆管理模式：先搜索/读取已有记忆，再合并保存或归档；避免创建平行重复记忆。',
  },
}

/** 按内置类型取描述符（枚举键 Record 保证 12 类型编译期齐全，恒命中）。 */
function getSubAgentTypeDescriptor(id: SubAgentTypeId): SubAgentTypeDescriptor {
  return SubAgentTypeDescriptors[id]
}

export {
  AgentTurnCapWindDownMargin,
  DefaultExecutionWallClockDeadlineMs,
  DefaultMaxConcurrentSubAgents,
  DefaultMaxSubAgentsPerExecution,
  DefaultSubAgentSoftDeadlineMs,
  getSubAgentTypeDescriptor,
  GoalExecutionWallClockDeadlineMs,
  isSubAgentBlockedToolName,
  SoloLoopMaxTurnsHardCap,
  SubAgentBlockedToolCategories,
  SubAgentBlockedToolNames,
  SubAgentFindingsMaxCharsEach,
  SubAgentFindingsMaxRecords,
  SubAgentMaxIdenticalDispatches,
  SubAgentMaxRoundsPerTarget,
  SubAgentMaxTurnsHardCap,
  SubAgentTypeDescriptors,
  SubAgentTypeIds,
}
export type { SubAgentTypeDescriptor }

export type {
  CustomAgentMarketCatalog,
  CustomAgentMarketEntry,
  CustomSubAgentDefinition,
  CustomSubAgentDescriptor,
  SubAgentSessionRecord,
  SubAgentSessionStatus,
  SubAgentTaskMode,
  SubAgentTaskRequest,
  SubAgentTaskResult,
  SubAgentTaskResultStatus,
  SubAgentToolScope,
  SubAgentUsage,
  SubAgentWindDownReason,
  SubAgentWorkerOutcome,
} from '../types/subAgentTask'
export type { SubAgentTypeId } from './typedFieldAsserts'
export { assertSubAgentTypeId, isSubAgentTypeId, resolveSubAgentTypeId } from './typedFieldAsserts'
