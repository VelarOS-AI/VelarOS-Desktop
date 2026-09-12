import type { AppLocale } from '@velaros-ai/agent/protocol'
import { isEmpty } from '@velaros-ai/core'

import { translateMessage } from '@/i18n'

import type {
  RewindFidelity,
  RewindFileOutcome,
  RewindRemovalSurvey,
} from './chatHistoryRewind.utils'

/**
 * 回溯说明的文本层。
 *
 * 非幂等回溯必须在对话里留下一条模型看得见的说明，否则模型会拿着一段已经不存在的历史，去操作
 * 一个已经不是那个样子的工作区——它不知道自己刚才编辑过 src/a.ts，但 src/a.ts 已经被编辑过了。
 *
 * 两条写作纪律：
 * ① **只陈述本条消息写下时的事实**，不写「现在文件是最新的」「无需再确认」这类会过期成假话的断言
 *    （BrowserCurrentPageSource 踩过这个坑：过期断言强到让模型跳过核实）。
 * ② **带上文件路径**。上下文驻留治理按锚点密度决定要不要把一条消息摘要掉，纯自然语言的说明
 *    锚点密度低、最容易被判 SUMMARIZED 整条消失；路径本身就是锚点，顺带也是模型最需要的信息。
 *
 * 文件那一段按实际结果写：还原成功就说还原了（只撤回 Agent 的改动时写明 AI 之外的改动原样保留），
 * 两边都改过而没回退的文件逐个列出——它们可能还带着被移除轮次里 AI 的改动。
 */

/** 说明里最多列几条路径 / 几个工具名，超出部分折成「等 N 个」。 */
const NoticeListCap = 12

function formatList(locale: AppLocale, values: readonly string[]): string {
  if (values.length <= NoticeListCap) return values.join('、')
  return translateMessage(locale, 'chat.rewindNoticeListOverflow', {
    items: values.slice(0, NoticeListCap).join('、'),
    rest: values.length - NoticeListCap,
  })
}

interface RewindNoticeText {
  summary: string
  detail: string
}

/**
 * 生成回溯说明；`clean`（被移除区间零工具调用）返回 null——干净的回溯不留痕。
 */
export function buildRewindNoticeText(input: {
  locale: AppLocale
  fidelity: RewindFidelity
  survey: RewindRemovalSurvey
  fileOutcome: RewindFileOutcome
}): Nullable<RewindNoticeText> {
  const { locale, fidelity, survey, fileOutcome } = input
  if (fidelity === 'clean') return null

  const counts = { turns: survey.removedTurnCount, messages: survey.removedMessageCount }
  const keptPaths = isFilesRestored(fileOutcome) ? fileOutcome.keptPaths : []
  const summary = !isFilesRestored(fileOutcome)
    ? translateMessage(locale, 'chat.rewindNoticeSummaryDiverged', counts)
    : !isEmpty(keptPaths)
      ? translateMessage(locale, 'chat.rewindNoticeSummaryRestoredWithKept', {
          ...counts,
          kept: keptPaths.length,
        })
      : translateMessage(locale, 'chat.rewindNoticeSummaryRestored', counts)

  const paragraphs: string[] = [
    survey.toolCallCount > 0
      ? translateMessage(locale, 'chat.rewindNoticeRemoved', {
          turns: survey.removedTurnCount,
          messages: survey.removedMessageCount,
          tools: survey.toolCallCount,
          toolNames: formatList(locale, survey.toolNames),
        })
      : translateMessage(locale, 'chat.rewindNoticeRemovedNoTools', {
          turns: survey.removedTurnCount,
          messages: survey.removedMessageCount,
        }),
    // 被移除的区间里带着上一次的回退说明——那次错位的原始记录随本次回退没了，必须在这里接上，
    // 否则「回退两次」等于把错位痕迹洗干净。
    survey.removedNoticeCount > 0
      ? translateMessage(locale, 'chat.rewindNoticeCarriedDivergence', {
          notices: survey.removedNoticeCount,
        })
      : '',
    buildFileParagraph({ locale, survey, fileOutcome }),
    !isEmpty(keptPaths)
      ? translateMessage(locale, 'chat.rewindNoticeFilesKeptOutsideEdits', {
          files: formatList(locale, keptPaths),
        })
      : '',
    translateMessage(locale, 'chat.rewindNoticeGuidance'),
  ]

  return { summary, detail: paragraphs.filter((paragraph) => !!paragraph).join('\n') }
}

/** 文件确实跟着回了（试了、且没有哪个根失败）；上一次回退留下的错位跟着一起移除时也照实说。 */
function isFilesRestored(fileOutcome: RewindFileOutcome): boolean {
  return fileOutcome.attempted && isEmpty(fileOutcome.failedRoots)
}

function buildFileParagraph(input: {
  locale: AppLocale
  survey: RewindRemovalSurvey
  fileOutcome: RewindFileOutcome
}): string {
  const { locale, survey, fileOutcome } = input

  if (!isEmpty(fileOutcome.failedRoots))
    return translateMessage(locale, 'chat.rewindNoticeFilesPartiallyFailed', {
      restored: fileOutcome.restoredRootCount,
      failed: formatList(locale, fileOutcome.failedRoots),
    })

  if (isFilesRestored(fileOutcome))
    return fileOutcome.scope === 'agent-changes'
      ? translateMessage(locale, 'chat.rewindNoticeFilesRestoredAgentChanges')
      : translateMessage(locale, 'chat.rewindNoticeFilesRestored', {
          roots: fileOutcome.restoredRootCount,
        })

  if (isEmpty(survey.changedFilePaths))
    return translateMessage(locale, 'chat.rewindNoticeFilesUntouched')

  return translateMessage(locale, 'chat.rewindNoticeFilesKept', {
    files: formatList(locale, survey.changedFilePaths),
  })
}
