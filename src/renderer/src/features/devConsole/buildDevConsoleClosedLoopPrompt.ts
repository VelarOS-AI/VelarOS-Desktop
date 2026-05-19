import type {
  AppLocale,
  SelfIterationRunRecord,
  SelfIterationTargetChatResult,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetRuntimeSnapshot,
} from '@shared/types'
import {
  buildSelfIterationProjectGuidancePrompt,
  SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND,
} from '@utils/selfIteration/selfIterationProjectGuidance.utils'
import {
  type ClosedLoopStageSnapshot,
  formatTargetChatResultForPrompt,
  type RunClosedLoopPassOptions,
} from '@/features/devConsole/devConsoleClosedLoopStage.utils'
import { SELF_ITERATION_PROMOTION_INTENT_INSTRUCTION } from '@/features/devConsole/selfIteration/selfIterationPromotionIntent'
import { formatTargetRuntimeSnapshotForPrompt } from '@/features/devConsole/selfIteration/selfIterationRuntimeSnapshot'

export interface BuildDevConsoleClosedLoopPromptInput {
  objective: string
  run: SelfIterationRunRecord
  diagnostic: Nullable<SelfIterationTargetDiagnostic>
  runtimeSnapshot: Nullable<SelfIterationTargetRuntimeSnapshot>
  supervisorLoop?: RunClosedLoopPassOptions['supervisorLoop']
  resumeBrief?: LooseOptional<string>
  targetChatResult?: LooseOptional<SelfIterationTargetChatResult>
  lockedWorkspaceRoot: Nullable<string>
  latestClosedLoopStage: Nullable<ClosedLoopStageSnapshot>
  locale: AppLocale
}

export function buildDevConsoleClosedLoopPrompt(input: BuildDevConsoleClosedLoopPromptInput): string {
  const {
    objective,
    run,
    diagnostic,
    runtimeSnapshot,
    supervisorLoop,
    resumeBrief = run.continuationBrief,
    targetChatResult = null,
    lockedWorkspaceRoot,
    latestClosedLoopStage,
    locale,
  } = input

  return [
    '[Self Lab / 受监督闭环任务]',
    `运行账本：${run.id}`,
    `源工作区：${lockedWorkspaceRoot ?? '不可用'}`,
    `当前分身工作区：${diagnostic?.target.workspace?.targetRoot ?? '尚未启动'}`,
    `当前分身分支：${diagnostic?.target.workspace?.branchName ?? '尚未启动'}`,
    latestClosedLoopStage
      ? `最近持久化闭环阶段：${latestClosedLoopStage.stage} at ${new Date(
          latestClosedLoopStage.createdAt
        ).toISOString()}`
      : '最近持久化闭环阶段：不可用',
    `最新用户指令（最高优先级）：${objective}`,
    `目标：${objective}`,
    run.objective !== objective ? `原始运行目标：${run.objective}` : null,
    supervisorLoop ? `监督循环轮次：${supervisorLoop.round}/${supervisorLoop.maxRounds}` : null,
    supervisorLoop?.reason ? `监督循环原因：${supervisorLoop.reason}` : null,
    '',
    buildSelfIterationProjectGuidancePrompt(locale),
    '',
    '监督契约：',
    '1. 编辑前先检查当前 git diff 和相关文件。',
    '2. 不要触碰模型路由、OpenRouter 或模型选择代码，除非用户本轮明确要求。',
    '3. 一个 dev session 只维护当前 run 的隔离 worktree 分支；修改、验证和分身运行都留在该分支，不能直接写稳定源工作区。',
    '4. 分身运行目标按需调度：不要在任务开始时默认启动；只有需要隔离复现、冷启动检查或让分身验证时，才调用 start_self_iteration_target，默认 useWorktree=true。',
    '5. 需要分身验证时：先说明计划；如果分身工具尚未开放，先用 enable_tool_categories 申请 system-control 和 workspace-execute；再调用 start_self_iteration_target；随后用 chat_with_self_iteration_target。这个工具会生成开发者批准卡片，必须等我点击批准后才会发送给分身。',
    `6. 改动后必须运行 ${SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND} 完整架构测试；如果失败，保留失败证据并继续修复后重跑。`,
    '7. 代码改动影响冷启动、页面布局或运行时状态时，再 inspect_self_iteration_target 收集截图、DOM、console 和日志证据。',
    '8. 轮次数是上限，不是目标；目标完成且验证通过后，用 promotion intent 行请求收尾。若 main/preload/shared/启动配置或冷启动行为改动需要宿主重启，在 intent 中设置 requiresHostRestart=true。',
    '9. 改动影响行为、架构、提示词、验证策略或长期约束时，同步更新对应文档。',
    '10. 非项目草稿、临时报告和生成文档写到 session 工区。',
    '11. 破坏性命令或不可逆 Git 操作前必须请求确认。',
    SELF_ITERATION_PROMOTION_INTENT_INSTRUCTION,
    '',
    resumeBrief ? `账本续接摘要：\n${resumeBrief}` : '账本续接摘要：不可用',
    '',
    diagnostic
      ? `分身运行诊断：\n${diagnostic.resumePrompt}`
      : '分身运行诊断：尚未启动。需要时由你按需调用 start_self_iteration_target。',
    '',
    formatTargetRuntimeSnapshotForPrompt(runtimeSnapshot),
    '',
    formatTargetChatResultForPrompt(targetChatResult),
  ]
    .filter((line): line is string => isPresent(line))
    .join('\n')
}
