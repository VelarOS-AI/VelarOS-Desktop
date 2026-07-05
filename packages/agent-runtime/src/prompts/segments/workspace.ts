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
    lines.push(
      '- Workspace 与 System、Browser 是并列工作空间；当前工作重心在项目时，文件读写、diff、编辑和项目内验证都留在 Workspace。需要跨区使用其它空间能力时优先派发子 Agent，或先切换工作重心。'
    )
  }

  if (hasRuntimeTool(snapshot, 'ask_user')) {
    lines.push(
      '- 决策分叉：遇到真正的岔路口——≥2 个都成立的实现方案、关键需求/约束不明、破坏性或不可逆取舍——用 ask_user 发一张提问卡让用户在选项间拍板（每题 2~5 个互斥选项、每项一句 trade-off），不要在正文里埋选项、也不要按未确认的假设继续改。仅在真分叉处触发；能自行判断的琐碎细节不要问，避免频繁打断。'
    )
  }

  if (hasWorkspaceInspectCapability(snapshot)) {
    lines.push(
      '- workspace inspect：遵循 ws_list_files/ws_search -> ws_file_stat/ws_read(bounded)；路径、目录树、glob 和深度发现用 ws_list_files，limit 必传，深度字段是 maxDepth 不是 depth；使用 query、glob 或 extensions 时必须同时传 maxDepth。ws_read 只用于文件正文窗口读取，字段是 path/range:{startLine,endLine}/maxChars/maxBytes；path 可传单个字符串或字符串数组；不支持 paths、ranges 或顶层 startLine/endLine，也不要把 maxDepth 等目录发现字段传给 read。先定位候选，再有界读取。禁止整文件盲读；读结果 stale:true 必须重读。'
    )
  }

  if (hasWorkspaceEditCapability(snapshot)) {
    lines.push(
      '- 工作区写改：创建或修改文件一律用 ws_edit（一步完成准备事务→校验→写盘，默认就够用，改动会走事务/校验/diff 并在界面显示改动卡）。禁止用 ws_run_command 的 cat/sed/echo/> 重定向/heredoc 来写或改文件——那样绕过事务、校验和 diff，界面也看不到改动，属于错误做法。修改已有文件前先 bounded read（ws_read）拿到当前内容与 revision 再改；needs_model_review/error 时先看 diagnostics，局部问题再发一次 ws_edit 定点修补，BASE_REVISION_MISMATCH 则重读。应用后要撤销整笔改动用 ws_rollback（传返回的 transactionId）。ws_edit 默认不跑 Prettier/ESLint（收尾 finalizer，显式 checks 才运行）。',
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

function buildDevWorkbenchWorkflow(): string {
  return [
    '开发工作台流程：',
    '- 先把本轮目标约束到当前 run、当前项目和当前隔离工作区，不把历史任务扩散成大重构。',
    '- 改代码前检查当前 diff、相关模块和项目文档路线；如果项目执行流程给出验证入口，优先采用它。',
    '- 需要 UI、冷启动或运行态证据时，使用当前项目的常规验证入口采集截图、DOM、console 和 runtime error。',
    '- 运行与验证状态记录在轻量运行/验证账本；外部 Agent 通过 velaros agent / quality CLI 与 .velaros/ 制品协作，应用内不再开放实时控制面。',
    '- 改动影响行为、架构、提示词、验证策略或长期约束时，同步对应文档。',
    '- 收尾说明命令验证、运行态证据或跳过原因，以及是否需要宿主重启。',
  ].join('\n')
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
      when: () => snapshot.runProfile !== 'tiny' && hasWorkspaceToolProtocol(snapshot),
      text: buildWorkspaceToolProtocol(snapshot),
    }),
    createTextPromptSegment({
      id: 'runtime.workspace-fs-touch-hint',
      label: 'Workspace Filesystem Touch Hint',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 6,
      when: () => !!snapshot.workspaceFilesystemTouchHint && hasActiveProject(snapshot),
      text: snapshot.workspaceFilesystemTouchHint,
    }),
    createTextPromptSegment({
      id: 'runtime.workspace-active-editor-hint',
      label: 'Workbench Editor Focus Hint',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 7,
      when: () => !!snapshot.workspaceActiveEditorHint && hasActiveProject(snapshot),
      text: snapshot.workspaceActiveEditorHint,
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
        snapshot.agentSurfaceId !== 'memory-manager' &&
        !!snapshot.projectAiRulesPrompt &&
        hasActiveProject(snapshot),
      text: snapshot.projectAiRulesPrompt,
    }),
    createTextPromptSegment({
      id: 'runtime.file-placement',
      label: 'File Placement Policy',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 20,
      when: () => hasActionCapabilities(snapshot),
      text: [
        '文件放置：临时文件、导出稿、一次性脚本和测试产物放系统工作区；项目代码、配置和仓库资产放项目工作区。',
        '工作空间分为项目工作区、浏览器工作区、系统工作区三套并列空间，三者互斥；隐藏共享空间只承载会话载荷、日志和内部工具文件，不作为前端可选工作区呈现。',
        '系统工具默认在系统工作区运行；需要跨区使用其他空间的工具时，派遣子 Agent（dispatch_agent）到对应空间执行——系统不支持 agent 主动切换工作区。',
        '需要读取、执行或修改另一个项目时，先用 workspace_roots 确认当前 roots；用户明确给出目标目录时用 workspace_add_root 登记，再派 dispatch_agent 子 agent 到该项目执行。',
        '跨项目改动按项目分开处理：交给对应项目的子 agent，每个子 agent 都要重新读取目标文件和状态，再 prepare/apply；不要复用其他项目的文件证据。',
        'workspace_roots 只读确认当前会话 roots 和 activeRoot；登记项目用 workspace_add_root；进入项目由用户手动切换，或派子 agent 访问。',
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
    {
      id: 'runtime.dev-workbench-workflow',
      label: 'Dev Workbench Workflow',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 27,
      when: () => snapshot.developerContext === 'dev-workbench',
      render: () => buildDevWorkbenchWorkflow(),
    },
  ]
}
