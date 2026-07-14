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
    hasAnyRuntimeTool(snapshot, [
      'ws_list_files',
      'ws_search',
      'ws_file_stat',
      'ws_read',
    ])
  )
}

function hasWorkspaceEditCapability(snapshot: RuntimePromptSnapshot): boolean {
  return (
    hasRuntimeToolCategory(snapshot, 'workspace-edit') ||
    hasAnyRuntimeTool(snapshot, [
      'ws_edit',
      'ws_diff',
      'ws_rollback',
    ])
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
    // 并列空间宣言与跨区路由句的 canonical 在 runtime.file-placement(簇2 单源),此处只留本段增量。
    lines.push(
      '- 当前工作重心在项目时，文件读写、diff、编辑和项目内验证都留在 Workspace。'
    )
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
	                .map((instance) =>
	                  `${instance.instanceId} -> ${instance.root ?? instance.spaceKind}`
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
      when: () =>
        !!snapshot.projectAiRulesPrompt && hasActiveProject(snapshot),
      text: snapshot.projectAiRulesPrompt,
    }),
    createTextPromptSegment({
      id: 'runtime.file-placement',
      label: 'File Placement Policy',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 20,
      when: () => hasActionCapabilities(snapshot),
      // 互斥教义 canonical(簇2 单源):其余段/角色 blob 的并列宣言与跨区路由句已剥除。
      // "派子 Agent"句按 dispatch_agent 是否暴露两态——子 agent 剖面(嵌套硬禁)读旧句是误导。
      text:
        snapshot.agentSurfaceId === 'workbench-ai'
          ? [
              '文件放置：临时文件、导出稿、一次性脚本和测试产物放系统工作区；项目代码、配置和仓库资产放项目工作区。',
              'workspace_roots 只读确认 Workbench 当前项目、已登记 roots 和 Workspace proxies。',
              hasRuntimeTool(snapshot, 'dispatch_agent')
                ? '另一项目：Workbench 项目列表会预先登记为非 active roots；用 dispatch_agent target.kind=project + workspace_id 跨项目工作。用户另外给出了项目目录时，可用 workspace_add_root 只登记，不改变 Workbench 当前项目。'
                : '当前是 System 或 Browser 身份，不允许派发子 Agent；需要跨项目时先用 workbench_switch_workspace 切回 Project。',
            ].join('\n')
          : [
              '文件放置：临时文件、导出稿、一次性脚本和测试产物放系统工作区；项目代码、配置和仓库资产放项目工作区。',
              '工作空间分为项目工作区、浏览器工作区、系统工作区三套并列空间，三者互斥：当前工具空间只暴露所在空间的工具，其他空间工具不可见、也不能 tool_replace 换入；隐藏共享空间只承载会话载荷、日志和内部工具文件，不作为前端可选工作区呈现。',
              hasRuntimeTool(snapshot, 'dispatch_agent')
                ? '子 Agent 只在 Project 身份中用于当前项目或跨项目工作；不派往 System/Browser。'
                : '当前 System 或 Browser 身份不允许派发子 Agent；其他空间工具不可用，需要跨空间时由用户或 Workbench 切换到对应空间。',
              hasRuntimeTool(snapshot, 'dispatch_agent')
                ? '另一个项目：先 workspace_roots 只读确认当前 roots/activeRoot；用户明确给出目标目录时用 workspace_add_root 登记（只登记、不激活、不切换），再派子 Agent 到该项目执行；跨项目改动按项目分开交给对应子 Agent，各自重新读取目标文件与状态再改，不复用其他项目的文件证据。'
                : '另一个项目：先 workspace_roots 只读确认当前 roots/activeRoot；用户明确给出目标目录时用 workspace_add_root 登记（只登记、不激活、不切换）；不复用其他项目的文件证据。',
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
