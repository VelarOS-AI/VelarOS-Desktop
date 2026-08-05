import { isExecutionModeActive, resolveExecutionModes } from '@velaros-ai/agent'
import type { ChatPromptFeatureId } from '@velaros-ai/agent/protocol'
import { normalizePromptFeatures } from '@velaros-ai/agent/protocol'
import type { BrowserActionPolicyConfig } from '@velaros-ai/browser/core'
import { isEmpty } from '@velaros-ai/core'

import { type ScheduledTask } from '@velaros/ipc'

import {
  getSpaceDescriptor,
  type SpaceToolScope,
} from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

/**
 * **无人值守任务运行**的正向工具白名单——这是一个跨产品概念的策略，不是「定时任务的策略」。
 *
 * 谁在用它（都跑 `never-ask` + `unattended:true` 的无头 agent）：
 *  - 定时任务（`scheduler/AgentTaskRunner`）；
 *  - 问题库修复（`agent/FlaggedTaskService`）；
 *  - 桌宠管家（`pet/PetButlerService`，同一个 surface 档）。
 *
 * 它曾经叫 `scheduler/ScheduledTaskToolPolicy`（2026-08-06 正名并搬家）：往
 * `ScheduledTaskProjectToolNames` 加一行的人同时静默改变了问题库修复 agent 的能力面，而他读到
 * 的每一处注释都只谈定时任务；反过来，想给问题库修复放开权限的人得去改一个叫「ScheduledTask」
 * 的文件。名字说 X 代码做 Y —— 现在名字与住址都按真语义收在 `main/agent/unattended/`。
 * **改这张表前先想清楚上面三个消费者都会跟着变。**
 *
 * 这里没有工具发现、用户交互、窗口控制、任务管理和子 Agent；
 * 后续新增工具不会因为落进某个大类别就自动获得无人值守权限。
 *
 * `system:run` / `project:run` 在表内，但它们是能跑任意命令的万能逃逸口——白名单里躺一个
 * 通配符等于没有白名单。所以命令层面另有一道门：无人值守时 shell 只放行只读命令
 * （`assertUnattendedShellCommandAllowed`，`agent/context/UnattendedToolPolicy.ts`），
 * 非只读一律 PERMISSION 拒绝并把命令回给模型报告阻塞。工具名白名单管「能不能拿这把工具」，
 * 那道门管「这把工具这次能干什么」，两者缺一不可。
 */
const UnattendedRunSharedToolNames = ['web:search', 'web:read'] as const

const UnattendedRunSystemToolNames = [
  'system:read',
  'system:write',
  'system:edit',
  'system:list',
  'system:search',
  'system:run',
  'system:processes',
  'system:list-tasks',
] as const

const UnattendedRunProjectToolNames = [
  'project:read',
  'project:list',
  'project:search',
  'project:write',
  'project:edit',
  'project:rollback',
  'project:run',
] as const

const UnattendedRunBrowserToolNames = [
  'browser:get_page_state',
  'browser:inspect_page',
  'browser:capture_screenshot',
  'browser:act',
  'browser:query_elements',
  'browser:get_page_diagnostics',
  'browser:list_console_events',
  'browser:list_network_events',
  'browser:get_network_request',
  'browser:get_network_response_body',
  'browser:list_page_errors',
  'browser:get_element_bounds',
  'browser:list_pending_events',
  'browser:list_page_targets',
  'browser:switch_page_target',
  'browser:handle_dialog',
  'browser:handle_download',
  'browser:fetch_resource',
  'browser:list_page_resources',
  'browser:read_page_storage',
  'browser:evaluate_script',
  'browser:extract',
  'browser:export_page',
  'browser:capture_region',
] as const

// 空间可组装（宪章 §2）：定时任务的空间基础工具集按空间的工具 scope 归集，读 descriptor.toolScope
// 而非按枚举硬分派。既有能力组装——沿用某 scope 的新空间自动继承该 scope 的白名单。
const UnattendedRunToolNamesByScope = {
  system: UnattendedRunSystemToolNames,
  project: UnattendedRunProjectToolNames,
  browser: UnattendedRunBrowserToolNames,
  // engine 空间零 Velar 工具（执行体是外部 agent 进程）。这里给空表而不是删掉这一档：
  // `satisfies Record<SpaceToolScope, …>` 是全集门，缺档会红，正好逼新空间在此表态。
  engine: [],
  // Game tools require a live, user-approved runtime and are not granted to unattended tasks.
  game: [],
} as const satisfies Record<SpaceToolScope, readonly string[]>

const UnattendedRunPlanToolNames = ['plan:update', 'plan:get'] as const
const UnattendedRunGoalToolNames = ['goal:get', 'goal:create', 'goal:update'] as const
const UnattendedRunOfficeToolNames = [
  'office:create_word_document',
  'office:create_spreadsheet',
  'office:create_presentation',
  'office:convert_document_to_markdown',
  'office:convert_word_to_pdf',
  'office:convert_pdf_to_word',
  'office:create_latex_pdf',
  'office:edit_pdf_document',
] as const
const UnattendedRunOfficeToolNamesByFeature: Partial<
  Record<ChatPromptFeatureId, readonly string[]>
> = {
  office: UnattendedRunOfficeToolNames,
  'office-document': ['office:create_word_document'],
  'office-spreadsheet': ['office:create_spreadsheet'],
  'office-presentation': ['office:create_presentation'],
  'office-pdf-convert': [
    'office:convert_document_to_markdown',
    'office:convert_word_to_pdf',
    'office:convert_pdf_to_word',
  ],
  'office-pdf-edit': ['office:edit_pdf_document'],
  'office-latex-pdf': ['office:create_latex_pdf'],
}
const UnattendedRunArtifactToolNames = ['artifact:produce'] as const

/**
 * 无人值守可用的**能力**集合。
 *
 * 2026-08-06 拆轴后这里不再列 `plan`——它是执行模式不是能力，走 `executionModes` 轴；
 * 计划工具的曝光由下面 `isExecutionModeActive('plan', …)` 决定。
 */
const UnattendedRunSupportedPromptFeatureSet = new Set<ChatPromptFeatureId>([
  'office',
  'office-document',
  'office-spreadsheet',
  'office-presentation',
  'office-pdf-convert',
  'office-pdf-edit',
  'office-latex-pdf',
  'html-artifact',
])

/**
 * Browser 聚合器仍能转发很多动作，因此工具名白名单之外再加动作白名单。
 * 页面 show/hide、上传、权限授权、录屏、性能采集和网络模拟默认拒绝。
 */
const UnattendedRunBrowserActionPolicy: BrowserActionPolicyConfig = {
  default: 'deny',
  allow: [
    'state',
    'inspect',
    'screenshot',
    'target_action',
    'navigate',
    'scroll',
    'query',
    'diagnostics',
    'type',
    'key',
    'mouse',
    'drag',
    'wait',
    'viewport',
    'zoom',
    'network.request',
    'network.read_body',
    'pending_events',
    'targets',
    'dialog',
    'download',
    'fetch_resource',
    'resources',
    'export_pdf',
    'storage.read',
    'evaluate',
  ],
  deny: [
    'show',
    'hide',
    'upload',
    'permission',
    'network.configure',
    'emulation.configure',
    'performance',
    'screencast',
    'media',
  ],
}

/**
 * 这个空间**结构性支持**无人值守定时任务吗。
 *
 * 判据 = 该空间的工具 scope 在上表里有没有空间基础工具。空表不是"暂时没配"，是产品判决：
 * - `engine`：执行体是外部 agent 进程，而 `ScheduledTask` 契约里根本没有 engineId 这一栏，
 *   触发时跑的是 SoloExecution——不是"少几个工具"，是**执行体接不上**；
 * - `game`：game 工具需要一个用户已授权的活运行时，无人值守拿不到。
 *
 * 空表的空间跑起来只剩 `web:search`/`web:read` 两个共享工具，**与门开没开无关**：任务照建、
 * 到点照跑、提示词照写"你在 game 空间"，然后什么也做不成。所以判据是拒绝创建（§2.4 失败方向：
 * 宁可在边界喊红，不要静默产出一条永远做不成事的任务）。
 *
 * 刻意**不**在这里判运行期门（mod 开没开 / 开关关没关）：定时任务是未来才触发的，创建时刻的
 * 运行态不能代表触发时刻的运行态，拿它当创建条件既会误拦也会漏放。
 */
export function isUnattendedRunSupportedSpace(space: WorkspaceSpaceKind): boolean {
  return !isEmpty(UnattendedRunToolNamesByScope[getSpaceDescriptor(space).toolScope])
}

// check:dead-export-ok 导出函数 resolveUnattendedRunToolPolicy 的返回类型，调用方需要能具名它
export interface UnattendedRunResolvedToolPolicy {
  tools: string[]
  promptFeatures: ChatPromptFeatureId[]
  browserActionPolicy?: BrowserActionPolicyConfig
}

export function resolveUnattendedRunToolPolicy(input: {
  space: WorkspaceSpaceKind
  promptFeatures: ScheduledTask['promptFeatures']
  goalMode: boolean
}): UnattendedRunResolvedToolPolicy {
  const promptFeatures = normalizePromptFeatures(input.promptFeatures ?? []).filter((feature) =>
    UnattendedRunSupportedPromptFeatureSet.has(feature)
  )
  // 任务表仍是「promptFeatures + goalMode」两格；模式在读取侧折算，不需要给任务表加列。
  const executionModes = resolveExecutionModes(input)
  const tools = new Set<string>(UnattendedRunSharedToolNames)

  const spaceToolScope = getSpaceDescriptor(input.space).toolScope
  UnattendedRunToolNamesByScope[spaceToolScope].forEach((toolName) => tools.add(toolName))

  if (isExecutionModeActive('plan', executionModes)) {
    UnattendedRunPlanToolNames.forEach((toolName) => tools.add(toolName))
  }
  if (isExecutionModeActive('goal', executionModes)) {
    UnattendedRunGoalToolNames.forEach((toolName) => tools.add(toolName))
  }
  for (const feature of promptFeatures) {
    UnattendedRunOfficeToolNamesByFeature[feature]?.forEach((toolName) => tools.add(toolName))
  }
  if (promptFeatures.includes('html-artifact')) {
    UnattendedRunArtifactToolNames.forEach((toolName) => tools.add(toolName))
  }

  return {
    tools: [...tools],
    promptFeatures,
    ...(spaceToolScope === 'browser'
      ? { browserActionPolicy: UnattendedRunBrowserActionPolicy }
      : {}),
  }
}

// 这里曾有一个把五张工具名表整体 re-export 的块（2026-08-06 随正名删）：全仓没有第二个消费者，
// 它们只是本文件内部的分档数据。要给某个消费者开放某一张表时再单独 export 那一张。
