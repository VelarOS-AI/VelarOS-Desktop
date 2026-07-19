import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import type { PromptSegmentDefinition } from '../registry'

import {
  createTextPromptSegment,
  hasActionCapabilities,
  hasAnyRuntimeTool,
  hasRuntimeTool,
  hasRuntimeToolCategory,
  PromptSegmentPriority,
  type RuntimePromptSnapshot,
} from './shared'

function hasWorkspaceInspectCapability(snapshot: RuntimePromptSnapshot): boolean {
  return (
    hasRuntimeToolCategory(snapshot, 'workspace-inspect') ||
    hasAnyRuntimeTool(snapshot, ['ws_list_files', 'ws_search', 'ws_file_stat', 'ws_read'])
  )
}

function hasWorkspaceEditCapability(snapshot: RuntimePromptSnapshot): boolean {
  return (
    hasRuntimeToolCategory(snapshot, 'workspace-edit') ||
    hasAnyRuntimeTool(snapshot, ['ws_edit', 'ws_diff', 'ws_rollback'])
  )
}

function hasWorkspaceExecuteCapability(snapshot: RuntimePromptSnapshot): boolean {
  return (
    hasRuntimeToolCategory(snapshot, 'workspace-execute') ||
    hasAnyRuntimeTool(snapshot, ['ws_run_command', 'run_verification_plan'])
  )
}

export function hasWorkspaceToolProtocol(snapshot: RuntimePromptSnapshot): boolean {
  return (
    hasWorkspaceInspectCapability(snapshot) ||
    hasWorkspaceEditCapability(snapshot) ||
    hasWorkspaceExecuteCapability(snapshot)
  )
}

function buildWorkspaceToolProtocol(snapshot: RuntimePromptSnapshot): string {
  const lines = ['Workspace 工具协议：']

  if (hasRuntimeTool(snapshot, 'bash') && hasWorkspaceToolProtocol(snapshot)) {
    // 工作区职责由 runtime.active-workspace-contract 负责；这里只保留项目工具本身的协议。
    lines.push('- 当前工作重心在项目时，文件读写、diff、编辑和项目内验证都留在 Workspace。')
  }

  if (hasRuntimeTool(snapshot, 'ask_user')) {
    lines.push(
      '- 决策分叉：遇到真正的岔路口——≥2 个都成立的实现方案、关键需求/约束不明、破坏性或不可逆取舍——用 ask_user 发一张提问卡让用户在选项间拍板（每题 2~5 个互斥选项、每项一句 trade-off），不要在正文里埋选项、也不要按未确认的假设继续改。仅在真分叉处触发；能自行判断的琐碎细节不要问，避免频繁打断。'
    )
  }

  if (hasWorkspaceInspectCapability(snapshot)) {
    lines.push(
      '- workspace inspect：遵循 ws_list_files/ws_search -> ws_file_stat/ws_read；目录树、glob 与深度发现用 ws_list_files（深度字段是 maxDepth）；ws_read 只读文件正文窗口，字段是 path/range:{startLine,endLine}/maxChars，path 可传字符串或数组。limit/maxDepth/读取上限省略时系统按安全默认执行，不会报错。先定位候选，再窗口读取；禁止整文件盲读；读结果 stale:true 必须重读。'
    )
  }

  if (hasWorkspaceEditCapability(snapshot)) {
    const workbenchEditorControlActive = hasRuntimeTool(snapshot, 'workbench_editor_files')
    lines.push(
      workbenchEditorControlActive
        ? '- Workbench 可视化写改已开启：修改现有文件时优先用 workbench_editor_files action=replace，让用户在只读接管层下看到旧代码被删除、新代码实时写入并完成冲突检查；只有确需整文件替换才用 action=write。创建新文件、跨文件原子事务或自动改引用继续用 ws_edit。不要在同一处先 ws_edit 再播放一次可视化写入。'
        : '- 工作区写改：创建或修改文件一律用 ws_edit（改动走事务/校验/diff，并在界面显示改动卡）。',
      '- 禁止用 ws_run_command 的 cat/sed/echo/> 重定向/heredoc 来写或改文件——那样绕过事务、校验和 diff，界面也看不到改动，属于错误做法。修改已有文件前先 bounded read（ws_read）拿到当前内容与 revision 再改；needs_model_review/error 时先看 diagnostics，局部问题再发一次 ws_edit 定点修补，BASE_REVISION_MISMATCH 则重读。ws_edit 默认不跑 Prettier/ESLint（收尾 finalizer，显式 checks 才运行）。',
      '- 大文件分批写：单次 ws_edit 的 content/operations 不要过大——一次性把整个大文件塞进一个工具调用参数，容易在传输中被截断导致本轮中断、白白重来。超过约 200 行或很长的文件，先用一次 ws_edit 建出骨架（模块结构、导出签名、关键函数占位），再用后续 ws_edit（append_text/insert_text_at_anchor 等）分几次把各部分补全，每次只改一块。宁可多几次小改动，也不要一次超大写入。',
      '- 信任写盘结果，别反复回读：文件是你自己刚写的，内容你清楚；ws_edit 返回 validation.ok=true + changedLines 就是“已完整写入且通过语法校验”的权威结论。**写完不要再 ws_read 去“确认完整性/末尾写全没”——那是浪费轮次的偏执行为。** 尤其禁止对同一个文件反复缩小范围重读（读了尾部又读更小的尾部）：真要查某处，一次读到位就够，绝不重读第二次。只有当你要基于最新内容做下一次编辑、需要新 revision 时才重新 ws_read 一次；validation 失败(ok=false)时看 diagnostics 定点修，也不是靠回读。'
    )
  }

  if (hasWorkspaceExecuteCapability(snapshot)) {
    lines.push(
      '- workspace execute：ws_run_command 是工作区环境，run_verification_plan 是工作区验证计划；先确认 active root/cwd，设置 timeout、maxOutputChars 等预算；退出码、stderr 和验证目标要写入证据，再决定重试或修复。'
    )
  }

  return lines.join('\n')
}

/**
 * 判断当前是否在实际项目工作区中。
 * 编码流程、单轮吸吐策略等内容在用户打开项目时就应该可用，而不是等文件修改后才提示。
 * source === 'project' 是用户主动添加项目的明确信号；系统工作区是隐藏共享空间，不进入 roots。
 */
export function hasActiveProject(snapshot: RuntimePromptSnapshot): boolean {
  return snapshot.activeWorkspaceRootSource === 'project'
}

/**
 * 当前工作区是唯一职责来源。这里不介绍另外两个空间，也不承担跨空间路由说明。
 * 共享工具协议、Workbench 导航和具体能力说明由各自独立段负责。
 */
export function buildActiveWorkspaceContract(snapshot: RuntimePromptSnapshot): string {
  switch (snapshot.activeWorkspaceSpace) {
    case WorkspaceSpaceKind.Project:
      return [
        '当前工作区：项目。',
        `- 当前项目根：${snapshot.activeWorkspaceRoot ?? '以本轮项目工具返回为准'}。`,
        '- 职责：理解和维护当前项目的源码、配置、仓库资产与工程产物。',
        '- 工作方式：先定位真实 owning seam，再检查、修改并验证；保留工作树中与当前任务无关的已有改动。',
        '- 文件归属：项目代码、配置、测试、文档和仓库资产都留在当前项目根内。',
        hasRuntimeTool(snapshot, 'dispatch_agent')
          ? '- 项目协作：只有可独立推进的项目子任务才派发；跨项目时先按 Workspace proxies 确认目标实例，每个项目使用自己的文件证据和写入边界。'
          : null,
      ]
        .filter(Boolean)
        .join('\n')
    case WorkspaceSpaceKind.Browser:
      return [
        '当前工作区：浏览器。',
        '- 职责：处理当前站点会话、页面状态、网页交互、截图、下载和站点私有产物。',
        '- 状态纪律：先观察当前页面再执行动作，动作后重新检查；导航后的事实以最新页面状态和工具结果为准。',
        '- 用户接管：登录、验证码、支付、授权和敏感提交交给用户处理或确认。',
        '- 文件归属：页面快照、下载和站点流程保存在当前网站工区。',
      ].join('\n')
    case WorkspaceSpaceKind.System:
    default:
      return [
        '当前工作区：系统。',
        '- 职责：处理本机环境、日常事务、临时或导出产物、后台与定时任务，以及当前已启用的系统扩展能力。',
        '- 文件归属：临时文件、导出稿和一次性脚本留在系统工作区。',
        '- 能力边界：只使用本轮真实暴露的系统与共享工具；当前工作区未提供的能力不能通过 tool_replace 越界换入。',
      ].join('\n')
  }
}

export function createWorkspaceRuntimePromptSegments(
  snapshot: RuntimePromptSnapshot
): PromptSegmentDefinition[] {
  return [
    {
      id: 'runtime.workspace-roots',
      label: 'Workspace Roots',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 1,
      // 只有用户选择了实际项目时才展示工作区信息；系统工作区是隐藏共享空间。
      when: () => hasActionCapabilities(snapshot) && hasActiveProject(snapshot),
      render: () =>
        [
          `- 激活工作区：${snapshot.activeWorkspaceRoot} (${snapshot.activeWorkspaceRootSource ?? 'unknown'})`,
          snapshot.visibleRoots.length > 1
            ? `- 已登记工作区：${snapshot.visibleRoots.join(' | ')}`
            : null,
          snapshot.hiddenRootCount > 0 ? `- 其余工作区数量：${snapshot.hiddenRootCount}` : null,
          snapshot.workspaceCrewInstances.length > 1
            ? `- Workspace proxies：${snapshot.workspaceCrewInstances
                .map(
                  (instance) => `${instance.instanceId} -> ${instance.root ?? instance.spaceKind}`
                )
                .join(' | ')}`
            : null,
        ]
          .filter(Boolean)
          .join('\n'),
    },
    createTextPromptSegment({
      id: 'runtime.workspace-tool-protocol',
      label: 'Workspace Tool Protocol',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 2,
      when: () => hasWorkspaceToolProtocol(snapshot),
      text: buildWorkspaceToolProtocol(snapshot),
    }),
    createTextPromptSegment({
      id: 'runtime.workspace-collaboration-hint',
      label: 'Workspace Collaboration Hint',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 8,
      when: () => !!snapshot.workspaceCollaborationHint && hasActiveProject(snapshot),
      text: snapshot.workspaceCollaborationHint,
    }),
    createTextPromptSegment({
      id: 'runtime.project-ai-rules',
      label: 'Project AI Rules',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 9,
      when: () => !!snapshot.projectAiRulesPrompt && hasActiveProject(snapshot),
      text: snapshot.projectAiRulesPrompt,
    }),
    createTextPromptSegment({
      id: 'runtime.active-workspace-contract',
      label: 'Active Workspace Contract',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 20,
      when: () => hasActionCapabilities(snapshot),
      text: buildActiveWorkspaceContract(snapshot),
    }),
    createTextPromptSegment({
      id: 'runtime.workbench-workspace-navigation',
      label: 'Workbench Workspace Navigation',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 21,
      when: () =>
        snapshot.agentSurfaceId === 'workbench-ai' &&
        hasRuntimeTool(snapshot, 'workbench_switch_workspace'),
      text: [
        'Workbench 工作区导航：',
        `- 当前唯一身份：${snapshot.activeWorkspaceSpace}。`,
        '- 目标超出当前工作区职责时，用 workbench_switch_workspace 切换；切换后只按新工作区上下文和新工具面继续。',
        '- 不在一次身份中混用不同工作区工具，也不假设切换前的工具在切换后仍可用。',
      ].join('\n'),
    }),
    {
      id: 'runtime.project-execution-workflow',
      label: 'Project Execution Workflow',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 26,
      when: () => !!snapshot.projectExecutionWorkflow,
      render: () => snapshot.projectExecutionWorkflow,
    },
  ]
}
