import {
  buildSelfIterationProjectGuidancePrompt,
  SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND,
} from '@utils/selfIteration/selfIterationProjectGuidance.utils'

export function draftResumeBrief(brief: string): string {
  return [
    '[Self Lab / 开发自迭代续接命令]',
    `从下面的持久化账本续接本轮自迭代。先检查当前 diff，并按项目文档路线恢复上下文，再继续最小有用下一步；收尾前运行 ${SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND}，必要时同步对应文档。`,
    '',
    brief,
  ].join('\n')
}

export function draftFullLabContext(params: {
  locale: string
  resumeBrief: LooseOptional<string>
}): string {
  const { locale, resumeBrief } = params
  const sections = [
    '[Self Lab / 完整恢复上下文]',
    `使用这份持久化自迭代账本继续闭环调试。先检查当前 diff，并按项目文档路线恢复上下文，保持改动聚焦；结束前运行 ${SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND}，必要时同步对应文档。`,
    '',
    buildSelfIterationProjectGuidancePrompt(locale),
    '',
    resumeBrief ? `账本续接摘要：\n${resumeBrief}` : '账本续接摘要：不可用',
  ]

  return sections.join('\n')
}
