import type { BrowserActionPolicyConfig } from '@velaros-ai/browser/core'
import { isEmpty } from '@velaros-ai/core'
import { normalizePromptFeatures } from '@velaros-ai/core/constants/promptFeatures'
import type { ChatPromptFeatureId } from '@velaros-ai/core/types'

import { type ScheduledTask } from '@velaros/ipc'

import {
  getSpaceDescriptor,
  type SpaceToolScope,
} from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

/**
 * 定时任务使用正向工具白名单。这里没有工具发现、用户交互、窗口控制、任务管理和子 Agent；
 * 后续新增工具不会因为落进某个大类别就自动获得无人值守权限。
 */
const ScheduledTaskSharedToolNames = ['web_search', 'web_read'] as const

const ScheduledTaskSystemToolNames = [
  'read',
  'write',
  'edit',
  'list',
  'grep',
  'bash',
  'ps',
  'get_system_overview',
  'list_background_tasks',
] as const

const ScheduledTaskProjectToolNames = [
  'get_project_info',
  'get_session_edit_log',
  'git_status',
  'git_diff',
  'ws_read',
  'ws_file_stat',
  'ws_search',
  'ws_list_files',
  'ws_symbols',
  'ws_diff',
  'ws_edit',
  'ws_rollback',
  'ws_run_command',
  'run_verification_plan',
] as const

const ScheduledTaskBrowserToolNames = [
  'browser_get_page_state',
  'browser_inspect_page',
  'browser_capture_screenshot',
  'browser_act',
  'browser_query_elements',
  'browser_get_page_diagnostics',
  'browser_list_console_events',
  'browser_list_network_events',
  'browser_get_network_request',
  'browser_get_network_response_body',
  'browser_list_page_errors',
  'browser_get_element_bounds',
  'browser_list_pending_events',
  'browser_list_page_targets',
  'browser_switch_page_target',
  'browser_handle_dialog',
  'browser_handle_download',
  'browser_fetch_resource',
  'browser_list_page_resources',
  'browser_read_page_storage',
  'browser_evaluate_script',
  'browser_extract',
  'browser_export_page',
  'browser_capture_region',
] as const

// 空间可组装（宪章 §2）：定时任务的空间基础工具集按空间的工具 scope 归集，读 descriptor.toolScope
// 而非按枚举硬分派。既有能力组装——沿用某 scope 的新空间自动继承该 scope 的白名单。
const ScheduledTaskToolNamesByScope = {
  system: ScheduledTaskSystemToolNames,
  project: ScheduledTaskProjectToolNames,
  browser: ScheduledTaskBrowserToolNames,
  // engine 空间零 Velar 工具（执行体是外部 agent 进程）。这里给空表而不是删掉这一档：
  // `satisfies Record<SpaceToolScope, …>` 是全集门，缺档会红，正好逼新空间在此表态。
  engine: [],
  // Game tools require a live, user-approved runtime and are not granted to unattended tasks.
  game: [],
} as const satisfies Record<SpaceToolScope, readonly string[]>

const ScheduledTaskPlanToolNames = ['update_plan', 'get_plan'] as const
const ScheduledTaskGoalToolNames = ['get_goal', 'create_goal', 'update_goal'] as const
const ScheduledTaskOfficeToolNames = [
  'create_word_document',
  'create_spreadsheet',
  'create_presentation',
  'convert_document_to_markdown',
  'convert_word_to_pdf',
  'convert_pdf_to_word',
  'create_latex_pdf',
  'edit_pdf_document',
] as const
const ScheduledTaskOfficeToolNamesByFeature: Partial<
  Record<ChatPromptFeatureId, readonly string[]>
> = {
  office: ScheduledTaskOfficeToolNames,
  'office-document': ['create_word_document'],
  'office-spreadsheet': ['create_spreadsheet'],
  'office-presentation': ['create_presentation'],
  'office-pdf-convert': [
    'convert_document_to_markdown',
    'convert_word_to_pdf',
    'convert_pdf_to_word',
  ],
  'office-pdf-edit': ['edit_pdf_document'],
  'office-latex-pdf': ['create_latex_pdf'],
}
const ScheduledTaskArtifactToolNames = ['produce_artifact'] as const

const ScheduledTaskSupportedPromptFeatureSet = new Set<ChatPromptFeatureId>([
  'plan',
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
const ScheduledTaskBrowserActionPolicy: BrowserActionPolicyConfig = {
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
 * 空表的空间跑起来只剩 `web_search`/`web_read` 两个共享工具，**与门开没开无关**：任务照建、
 * 到点照跑、提示词照写"你在 game 空间"，然后什么也做不成。所以判据是拒绝创建（§2.4 失败方向：
 * 宁可在边界喊红，不要静默产出一条永远做不成事的任务）。
 *
 * 刻意**不**在这里判运行期门（mod 开没开 / 开关关没关）：定时任务是未来才触发的，创建时刻的
 * 运行态不能代表触发时刻的运行态，拿它当创建条件既会误拦也会漏放。
 */
export function isScheduledTaskSupportedSpace(space: WorkspaceSpaceKind): boolean {
  return !isEmpty(ScheduledTaskToolNamesByScope[getSpaceDescriptor(space).toolScope])
}

export interface ScheduledTaskResolvedToolPolicy {
  tools: string[]
  promptFeatures: ChatPromptFeatureId[]
  browserActionPolicy?: BrowserActionPolicyConfig
}

export function resolveScheduledTaskToolPolicy(input: {
  space: WorkspaceSpaceKind
  promptFeatures: ScheduledTask['promptFeatures']
  goalMode: boolean
}): ScheduledTaskResolvedToolPolicy {
  const promptFeatures = normalizePromptFeatures(input.promptFeatures ?? []).filter((feature) =>
    ScheduledTaskSupportedPromptFeatureSet.has(feature)
  )
  const tools = new Set<string>(ScheduledTaskSharedToolNames)

  const spaceToolScope = getSpaceDescriptor(input.space).toolScope
  ScheduledTaskToolNamesByScope[spaceToolScope].forEach((toolName) => tools.add(toolName))

  if (promptFeatures.includes('plan')) {
    ScheduledTaskPlanToolNames.forEach((toolName) => tools.add(toolName))
  }
  if (input.goalMode) {
    ScheduledTaskGoalToolNames.forEach((toolName) => tools.add(toolName))
  }
  for (const feature of promptFeatures) {
    ScheduledTaskOfficeToolNamesByFeature[feature]?.forEach((toolName) => tools.add(toolName))
  }
  if (promptFeatures.includes('html-artifact')) {
    ScheduledTaskArtifactToolNames.forEach((toolName) => tools.add(toolName))
  }

  return {
    tools: [...tools],
    promptFeatures,
    ...(spaceToolScope === 'browser'
      ? { browserActionPolicy: ScheduledTaskBrowserActionPolicy }
      : {}),
  }
}

export {
  ScheduledTaskBrowserActionPolicy,
  ScheduledTaskBrowserToolNames,
  ScheduledTaskProjectToolNames,
  ScheduledTaskSharedToolNames,
  ScheduledTaskSystemToolNames,
}
