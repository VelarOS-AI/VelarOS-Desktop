import type {
  SelfIterationTargetDiagnostic,
  SelfIterationTargetRuntimeSnapshot,
} from '@shared/types'
import {
  buildSelfIterationProjectGuidancePrompt,
  SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND,
} from '@utils/selfIteration/selfIterationProjectGuidance.utils'
import { formatTargetRuntimeSnapshotForPrompt } from '@/features/devConsole/selfIteration/selfIterationRuntimeSnapshot'

export function draftResumeBrief(brief: string): string {
  return [
    '[Self Lab / 开发自迭代续接命令]',
    `从下面的持久化账本续接本轮自迭代。先检查当前 diff，并按项目文档路线恢复上下文，再继续最小有用下一步；收尾前运行 ${SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND}，必要时同步对应文档。`,
    '',
    brief,
  ].join('\n')
}

export function draftTargetDiagnostic(resumePrompt: string): string {
  return [
    '[Self Lab / 分身运行诊断]',
    '把这份分身运行诊断作为当前调试上下文。编辑前先检查相关代码和 diff，然后运行最小有用验证。',
    '',
    resumePrompt,
  ].join('\n')
}

export function draftFullLabContext(params: {
  locale: string
  resumeBrief: LooseOptional<string>
  diagnostic: LooseOptional<SelfIterationTargetDiagnostic>
  targetRuntimeSnapshot: Nullable<SelfIterationTargetRuntimeSnapshot>
}): string {
  const { locale, resumeBrief, diagnostic, targetRuntimeSnapshot } = params
  const sections = [
    '[Self Lab / 完整恢复上下文]',
    `使用这份持久化自迭代账本和分身运行诊断继续闭环调试。先检查当前 diff，并按项目文档路线恢复上下文，保持改动聚焦；结束前运行 ${SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND}，必要时同步对应文档。`,
    '',
    buildSelfIterationProjectGuidancePrompt(locale),
    '',
    resumeBrief ? `账本续接摘要：\n${resumeBrief}` : '账本续接摘要：不可用',
    '',
    diagnostic ? `分身运行诊断：\n${diagnostic.resumePrompt}` : '分身运行诊断：不可用',
    '',
    formatTargetRuntimeSnapshotForPrompt(targetRuntimeSnapshot),
  ]

  return sections.join('\n')
}

export function draftRuntimeSnapshot(params: {
  locale: string
  targetRuntimeSnapshot: SelfIterationTargetRuntimeSnapshot
}): string {
  const { locale, targetRuntimeSnapshot } = params
  return [
    '[Self Lab / 分身运行快照]',
    `把这份已检查的分身运行快照作为当前 UI 调试上下文。把截图、DOM、控制台证据和当前代码对应起来，按项目文档路线恢复上下文，保持改动聚焦；收尾前运行 ${SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND}，必要时同步对应文档。`,
    '',
    buildSelfIterationProjectGuidancePrompt(locale),
    '',
    formatTargetRuntimeSnapshotForPrompt(targetRuntimeSnapshot),
  ].join('\n')
}
