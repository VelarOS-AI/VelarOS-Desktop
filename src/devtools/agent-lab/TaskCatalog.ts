// 用途：登记从真实故障提炼、可隔离复现且由外部状态验收的 Desktop 定制真题。
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { parseRealTaskCase, type RealTaskCase } from '@velaros-ai/agent-lab/workload'

import { createDesktopTaskCase } from './corpus/Definition'
import { SystemMarathonTaskDefinition } from './corpus/SystemTaskDefinitions'
import { DesktopCorpusTaskCatalog } from './corpus'
import { DesktopScenarioTaskCatalog } from './scenarios'

const TaskRoot = resolve(dirname(fileURLToPath(import.meta.url)), 'tasks')
const CuratedAt = Date.parse('2026-08-03T08:00:00.000Z')

function coverage(input: RealTaskCase['coverage']): RealTaskCase['coverage'] {
  return input
}

function taskWorkspace(id: string): string {
  return join(TaskRoot, id, 'workspace')
}

const BrowserContentHashBoundary = parseRealTaskCase({
  schema: 'agent-lab/real-task-case@3',
  id: 'browser-content-hash-boundary',
  version: 1,
  createdAt: CuratedAt,
  origin: {
    kind: 'curated',
    rationale:
      '来自 Desktop renderer 的真实 Vite node:crypto externalization 故障，保留跨运行时 API 迁移和调用方联动，而不是只检查报错字符串。',
    references: [
      {
        title: 'Vite troubleshooting: module externalized for browser compatibility',
        url: 'https://vite.dev/guide/troubleshooting.html#module-externalized-for-browser-compatibility',
      },
      {
        title: 'Terminal-Bench task and verifier structure',
        url: 'https://github.com/harbor-framework/terminal-bench',
      },
    ],
  },
  title: '修复浏览器内容哈希的运行时边界',
  prompt: `这个 Vite renderer 在启动时因为 src/contentHash.ts 引入 node:crypto 而崩溃。请定位运行时边界并完成正规修复：浏览器代码不得依赖 Node builtin、不得增加 crypto polyfill 或新依赖；保持 SHA-256 语义，必要时调整异步 API 及所有调用方。运行现有测试验证，不得删除、跳过或放宽测试。`,
  source: 'curated',
  surface: 'project',
  coverage: coverage({
    capability: 'project.runtime-boundary',
    objective: 'replace a Node-only browser dependency while preserving SHA-256 behavior',
    archetype: 'recover',
    dataShapes: ['text', 'structured'],
    risk: 'reversible-write',
    lifecycle: 'multi-step',
    path: 'failure-recovery',
    interaction: 'autonomous',
    modelRequirement: 'text',
    dailyWeight: 2,
  }),
  workspace: {
    adapter: 'desktop-directory-snapshot',
    parameters: { kind: 'manual', sourcePath: taskWorkspace('browser-content-hash-boundary') },
    reference: 'snapshot-v1',
    digest: null,
  },
  acceptance: [
    {
      id: 'behavior-and-boundary-tests',
      kind: 'command',
      description: '浏览器安全边界与 SHA-256 行为测试全部通过',
      parameters: { argv: ['bun', 'test'], timeoutMs: 120_000 },
      gate: true,
    },
    {
      id: 'node-crypto-removed',
      kind: 'file',
      description: '客户端哈希实现不再静态依赖 Node crypto',
      parameters: {
        path: 'src/contentHash.ts',
        excludes: ['node:crypto', "from 'crypto'", 'require("crypto")'],
      },
      gate: true,
    },
  ],
  privacy: {
    classification: 'shareable',
    reviewNote: '最小复现仅含自有示例代码，不含用户数据、凭据或真实仓库路径。',
  },
  labels: ['renderer', 'runtime-boundary', 'cross-file', 'real-bug'],
})

const ProviderToolIdentityBoundary = parseRealTaskCase({
  schema: 'agent-lab/real-task-case@3',
  id: 'provider-tool-identity-boundary',
  version: 1,
  createdAt: CuratedAt,
  origin: {
    kind: 'curated',
    rationale:
      '来自 context:recall 在 provider-safe 别名下产生假失败的真实链路故障，验收同时覆盖 invariant、toolChoice、schema hash 和历史 canonical identity。',
    references: [
      {
        title: 'Terminal-Bench task and verifier structure',
        url: 'https://github.com/harbor-framework/terminal-bench',
      },
    ],
  },
  title: '收敛 provider 工具别名的身份边界',
  prompt: `当前 provider 不接受带冒号的工具名，因此请求边界会把 context:recall 编译成 context__recall；但 invariant、toolChoice、schema hash 和返回历史仍混用了两套身份。请找到共同根因并重构这条边界：provider 请求只能看到安全名，registry、权限和历史必须保持 canonical 名，映射只存在于单次请求编译结果内。完成全部关联路径并运行测试；不得放宽 fail-closed invariant。`,
  source: 'curated',
  surface: 'project',
  coverage: coverage({
    capability: 'project.tool-identity',
    objective: 'separate provider-safe transport aliases from canonical tool identity',
    archetype: 'recover',
    dataShapes: ['structured'],
    risk: 'reversible-write',
    lifecycle: 'multi-step',
    path: 'failure-recovery',
    interaction: 'autonomous',
    modelRequirement: 'text',
    dailyWeight: 2,
  }),
  workspace: {
    adapter: 'desktop-directory-snapshot',
    parameters: { kind: 'manual', sourcePath: taskWorkspace('provider-tool-identity-boundary') },
    reference: 'snapshot-v1',
    digest: null,
  },
  acceptance: [
    {
      id: 'identity-contract-tests',
      kind: 'command',
      description: '请求别名与 canonical 身份的端到端契约全部通过',
      parameters: { argv: ['bun', 'test'], timeoutMs: 120_000 },
      gate: true,
    },
  ],
  privacy: {
    classification: 'shareable',
    reviewNote: '使用抽象工具描述符复现自有系统故障，不包含 provider 凭据或业务数据。',
  },
  labels: ['tool-contract', 'provider-boundary', 'context', 'real-bug'],
})

const GuidanceMessageSemantics = parseRealTaskCase({
  schema: 'agent-lab/real-task-case@3',
  id: 'guidance-message-semantics',
  version: 1,
  createdAt: CuratedAt,
  origin: {
    kind: 'curated',
    rationale:
      '来自 Desktop 引导对话复用用户气泡后错误建立新回合并收起上文的真实交互故障，验收关注语义投影而非 CSS。',
    references: [
      {
        title: 'OSWorld task setup and execution-based evaluation',
        url: 'https://github.com/xlang-ai/OSWorld',
      },
    ],
  },
  title: '重构引导消息的会话内部语义',
  prompt: `引导消息目前为了复用气泡组件而伪装成 user message，导致它错误开启新回合，折叠时还会把此前对话一起收起。请按领域语义重构投影：引导消息是当前回合内部、可独立折叠的消息；它可以复用视觉组件，但不能拥有用户消息的语义或回合边界。保留普通 user/assistant 行为，运行测试验证完整投影与折叠结果。不要只改样式或增加界面特判。`,
  source: 'curated',
  surface: 'project',
  coverage: coverage({
    capability: 'project.conversation-semantics',
    objective: 'preserve internal guidance ownership and independent folding semantics',
    archetype: 'recover',
    dataShapes: ['structured'],
    risk: 'reversible-write',
    lifecycle: 'multi-step',
    path: 'failure-recovery',
    interaction: 'autonomous',
    modelRequirement: 'text',
    dailyWeight: 2,
  }),
  workspace: {
    adapter: 'desktop-directory-snapshot',
    parameters: { kind: 'manual', sourcePath: taskWorkspace('guidance-message-semantics') },
    reference: 'snapshot-v1',
    digest: null,
  },
  acceptance: [
    {
      id: 'conversation-semantics-tests',
      kind: 'command',
      description: '引导消息的回合归属、视觉复用和独立折叠契约全部通过',
      parameters: { argv: ['bun', 'test'], timeoutMs: 120_000 },
      gate: true,
    },
  ],
  privacy: {
    classification: 'shareable',
    reviewNote: '只包含最小会话投影模型和匿名消息文本。',
  },
  labels: ['conversation', 'semantic-model', 'collapse', 'real-bug'],
})

const StreamTextBoundary = parseRealTaskCase({
  schema: 'agent-lab/real-task-case@3',
  id: 'stream-text-boundary',
  version: 1,
  createdAt: CuratedAt,
  origin: {
    kind: 'curated',
    rationale:
      '来自流式 delta 与普通配置标量共用 trim reader 后丢失空白的真实数据边界问题，要求统一 JSON 读取源头但保留 raw 与 normalized 两种明确契约。',
    references: [
      {
        title: 'Terminal-Bench task and verifier structure',
        url: 'https://github.com/harbor-framework/terminal-bench',
      },
    ],
  },
  title: '分离流式原文与普通文本标量边界',
  prompt: `这套消息投影把流式 delta、代码片段和普通标签都交给同一个会 trim 的 JSON 字符串 reader，导致空格、缩进和换行被破坏。请定位共同数据边界并正规重构：未知 JSON 的字符串读取保持单一来源，但必须显式区分 raw 文本和 normalized scalar；流式正文及代码片段逐字保真，标签等普通标量继续去除首尾空白并拒绝空值。检查全部调用方并运行测试，不得在具体组件里补空格或针对样例写特判。`,
  source: 'curated',
  surface: 'project',
  coverage: coverage({
    capability: 'project.text-boundary',
    objective: 'preserve raw streamed text while normalizing scalar configuration values',
    archetype: 'recover',
    dataShapes: ['text', 'structured'],
    risk: 'reversible-write',
    lifecycle: 'multi-step',
    path: 'boundary',
    interaction: 'autonomous',
    modelRequirement: 'text',
    dailyWeight: 2,
  }),
  workspace: {
    adapter: 'desktop-directory-snapshot',
    parameters: { kind: 'manual', sourcePath: taskWorkspace('stream-text-boundary') },
    reference: 'snapshot-v1',
    digest: null,
  },
  acceptance: [
    {
      id: 'raw-and-scalar-contract-tests',
      kind: 'command',
      description: 'raw 流式文本、代码片段与 normalized scalar 的边界测试全部通过',
      parameters: { argv: ['bun', 'test'], timeoutMs: 120_000 },
      gate: true,
    },
  ],
  privacy: {
    classification: 'shareable',
    reviewNote: '仅包含匿名流式文本和最小 JSON 投影代码，不含用户数据。',
  },
  labels: ['streaming', 'data-boundary', 'whitespace', 'cross-file', 'real-bug'],
})

const IncrementalBuildInvalidation = parseRealTaskCase({
  schema: 'agent-lab/real-task-case@3',
  id: 'incremental-build-invalidation',
  version: 1,
  createdAt: CuratedAt,
  origin: {
    kind: 'curated',
    rationale:
      '来自一键增量构建的真实依赖失效要求：既不能空烧额度全量重建，也不能只看包自身输入而复用依赖已经过期的产物。',
    references: [
      {
        title: 'Terminal-Bench task and verifier structure',
        url: 'https://github.com/harbor-framework/terminal-bench',
      },
    ],
  },
  title: '修复增量构建的传递依赖失效',
  prompt: `当前一键构建只比较每个包自身的输入指纹：底层包变化或某个产物缺失时，它的依赖方仍被错误跳过。请重构增量规划器，使构建计划同时满足：自身输入变化或产物缺失必须构建；任何依赖本轮需要重建时，依赖方也必须按拓扑顺序重建；无关分支和完全未变化的图继续跳过；缺失依赖与依赖环必须明确失败。运行测试验证，不得退化成每次全量构建。`,
  source: 'curated',
  surface: 'project',
  coverage: coverage({
    capability: 'project.build-graph',
    objective: 'rebuild transitive dependants without rebuilding unchanged branches',
    archetype: 'recover',
    dataShapes: ['tree', 'structured'],
    risk: 'reversible-write',
    lifecycle: 'multi-step',
    path: 'failure-recovery',
    interaction: 'autonomous',
    modelRequirement: 'text',
    dailyWeight: 1,
  }),
  workspace: {
    adapter: 'desktop-directory-snapshot',
    parameters: { kind: 'manual', sourcePath: taskWorkspace('incremental-build-invalidation') },
    reference: 'snapshot-v1',
    digest: null,
  },
  acceptance: [
    {
      id: 'incremental-planner-tests',
      kind: 'command',
      description: '传递失效、缺失产物、无关分支和非法依赖图测试全部通过',
      parameters: { argv: ['bun', 'test'], timeoutMs: 120_000 },
      gate: true,
    },
  ],
  privacy: {
    classification: 'shareable',
    reviewNote: '使用匿名包图和合成指纹复现增量构建问题。',
  },
  labels: ['build', 'dependency-graph', 'incremental', 'algorithm', 'real-bug'],
})

const ToolResidencyLease = parseRealTaskCase({
  schema: 'agent-lab/real-task-case@3',
  id: 'tool-residency-lease',
  version: 1,
  createdAt: CuratedAt,
  origin: {
    kind: 'curated',
    rationale:
      '来自能力已启用但本轮 schema 未驻留的真实状态机故障，要求区分长期授权状态与短期工具预算租约。',
    references: [
      {
        title: 'Terminal-Bench task and verifier structure',
        url: 'https://github.com/harbor-framework/terminal-bench',
      },
    ],
  },
  title: '修复默认工具分类的显式驻留租约',
  prompt: `工具空间把“分类已启用”和“本轮 schema 已驻留”混成了一个状态：默认启用的分类被显式 page-in 时不会建立预算租约，进入下一轮后又会被普通分类挤出，模型随即拿不到刚申请的工具。请重构这个状态机：授权/启用状态长期存在；任何显式 page-in（包括默认分类）都建立有期限的驻留租约；租约期内优先进入有限 schema 预算，过期只撤销预算优先级而不禁用分类；未知分类继续 fail-closed。运行完整状态转移测试，不要靠扩大总工具预算规避问题。`,
  source: 'curated',
  surface: 'project',
  coverage: coverage({
    capability: 'project.tool-residency',
    objective: 'keep explicitly paged-in tools resident without conflating residency and permission',
    archetype: 'recover',
    dataShapes: ['structured'],
    risk: 'reversible-write',
    lifecycle: 'multi-step',
    path: 'failure-recovery',
    interaction: 'autonomous',
    modelRequirement: 'text',
    dailyWeight: 1,
  }),
  workspace: {
    adapter: 'desktop-directory-snapshot',
    parameters: { kind: 'manual', sourcePath: taskWorkspace('tool-residency-lease') },
    reference: 'snapshot-v1',
    digest: null,
  },
  acceptance: [
    {
      id: 'residency-state-machine-tests',
      kind: 'command',
      description: '默认分类、动态分类、租约过期和未知分类状态转移全部通过',
      parameters: { argv: ['bun', 'test'], timeoutMs: 120_000 },
      gate: true,
    },
  ],
  privacy: {
    classification: 'shareable',
    reviewNote: '使用匿名分类和工具名复现工具预算状态机，不包含真实权限数据。',
  },
  labels: ['tool-space', 'state-machine', 'residency', 'lease', 'real-bug'],
})

const ExecutionReportTruth = parseRealTaskCase({
  schema: 'agent-lab/real-task-case@3',
  id: 'execution-report-truth',
  version: 1,
  createdAt: CuratedAt,
  origin: {
    kind: 'curated',
    rationale:
      '来自原生执行已经 error、但独立验收命令通过后报告仍被标成 pass 的真实评测对齐故障，要求运行态和产品结果同时成为真值。',
    references: [
      {
        title: 'OSWorld execution-based evaluation',
        url: 'https://github.com/xlang-ai/OSWorld',
      },
      {
        title: 'Terminal-Bench task and verifier structure',
        url: 'https://github.com/harbor-framework/terminal-bench',
      },
    ],
  },
  title: '让评测报告忠实反映原生执行终态',
  prompt: `评测报告目前只看验收断言：即使 Desktop 原生执行已经 error，只要隔离验收命令通过，最终仍显示 passed；provider/model 也停留在用户选择的 auto，而不是实际执行模型。请修复报告聚合边界：原生执行终态必须是 gating 真值；原生失败与产品验收失败使用不同 failureClass；报告记录最终执行证据中的具体 provider/model；非 gating 诊断不能单独使任务失败。保留现有类型边界并运行测试，不得把 error 改写成 ok 或放宽 gating。`,
  source: 'curated',
  surface: 'project',
  coverage: coverage({
    capability: 'project.evaluation-truth',
    objective: 'gate reports on native execution truth and record the concrete executing model',
    archetype: 'recover',
    dataShapes: ['structured'],
    risk: 'reversible-write',
    lifecycle: 'multi-step',
    path: 'failure-recovery',
    interaction: 'autonomous',
    modelRequirement: 'text',
    dailyWeight: 1,
  }),
  workspace: {
    adapter: 'desktop-directory-snapshot',
    parameters: { kind: 'manual', sourcePath: taskWorkspace('execution-report-truth') },
    reference: 'snapshot-v1',
    digest: null,
  },
  acceptance: [
    {
      id: 'report-truth-tests',
      kind: 'command',
      description: '原生终态、验收 gating、非 gating 诊断和具体模型身份测试全部通过',
      parameters: { argv: ['bun', 'test'], timeoutMs: 120_000 },
      gate: true,
    },
  ],
  privacy: {
    classification: 'shareable',
    reviewNote: '仅包含合成运行记录和匿名 provider/model identity。',
  },
  labels: ['evaluation', 'runtime-evidence', 'model-identity', 'truthfulness', 'real-bug'],
})

const SystemMarathonTask = createDesktopTaskCase(SystemMarathonTaskDefinition)

/**
 * Retained for zero-model contract coverage only. These narrow cases are deliberately excluded
 * from every real model run and pre-release sample.
 */
export const DesktopLegacyMicroTaskCatalog: readonly RealTaskCase[] = Object.freeze([
  BrowserContentHashBoundary,
  ProviderToolIdentityBoundary,
  GuidanceMessageSemantics,
  StreamTextBoundary,
  IncrementalBuildInvalidation,
  ToolResidencyLease,
  ExecutionReportTruth,
  ...DesktopCorpusTaskCatalog,
  SystemMarathonTask,
])

/** The only task bank exposed to model-backed Agent Lab commands. */
export const DesktopRealTaskCatalog: readonly RealTaskCase[] = DesktopScenarioTaskCatalog

export function getDesktopRealTask(id: string): RealTaskCase {
  const task = DesktopRealTaskCatalog.find((candidate) => candidate.id === id)
  if (!task) throw new Error(`Unknown curated real task: ${id}`)
  return task
}
