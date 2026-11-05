import { useCallback, useMemo, useState } from 'react'

import type { FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'
import { Log } from '@velaros-ai/velaros/core'

import {
  type ConversationRunChanges,
  isReviewableRunFileChange,
} from '@shared/conversation/ConversationRunChanges'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { rendererIpc } from '@/ipc'
import {
  buildMessageFileChangeSummaryModel,
  buildRunChangePreview,
  type MessageFileChangeSummaryModel,
} from '@/utils/chat/messageFileChangeSummary.utils'

const log = Log.tag('message-file-change-summary')

/** 审核时读当前文件的字符上限，与项目舞台打开文件一致；读不全的文件不倒推。 */
const ReviewFileMaxChars = 1_500_000
/** 审核时同时读的文件数。 */
const ReviewReadConcurrency = 4

interface UseMessageFileChangeSummaryViewModelOptions {
  changes: Nullable<ConversationRunChanges>
  sessionId: string
  onReviewEntries?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
}

interface UseMessageFileChangeSummaryViewModelReturn extends MessageFileChangeSummaryModel {
  expandedKeys: ReadonlySet<string>
  toggleEntryExpanded: (key: string) => void
  isReviewing: boolean
  reviewEntries: () => Promise<void>
}

/**
 * 改动卡的视图模型：清单、展开哪些文件的差异，以及「审核」——给每个文件备好前后全文，交给项目舞台逐个开成对比
 * 页签。改过的文件要读此刻的内容按补丁倒推，读不到或对不上的只在舞台里打开它现在的样子。
 */
export function useMessageFileChangeSummaryViewModel({
  changes,
  sessionId,
  onReviewEntries,
}: UseMessageFileChangeSummaryViewModelOptions): UseMessageFileChangeSummaryViewModelReturn {
  const { t, locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const patchOmittedLabel = t('chat.fileChangeSummaryPatchOmitted')
  const model = useMemo(
    () =>
      buildMessageFileChangeSummaryModel(changes, {
        patchOmitted: patchOmittedLabel,
      }),
    [changes, patchOmittedLabel]
  )
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(() => new Set())
  const [isReviewing, setIsReviewing] = useState(false)

  const toggleEntryExpanded = useCallback((key: string): void => {
    setExpandedKeys((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])

  const reviewEntries = useCallback(async (): Promise<void> => {
    if (!changes) return
    // 受控补丁是写入时的事实：直接展开保存的差异，不读当前磁盘倒推，也不拼成虚假的全文。
    if (changes.source === 'controlled') {
      setExpandedKeys(new Set(model.entries.map((entry) => entry.key)))
      return
    }
    if (!onReviewEntries) return
    setIsReviewing(true)
    try {
      const entries = [...model.entries]
      const files = changes.files.filter(isReviewableRunFileChange)
      for (let start = 0; start < files.length; start += ReviewReadConcurrency) {
        const batch = files.slice(start, start + ReviewReadConcurrency)
        await Promise.all(
          batch.map(async (file, offset) => {
            const current =
              file.status === 'modified' && file.patch
                ? await readCurrentText(sessionId, file.root ?? changes.root, file.path)
                : null
            const preview = buildRunChangePreview(file, current)
            const index = start + offset
            if (preview) entries[index] = { ...entries[index]!, previews: [preview] }
          })
        )
      }
      await onReviewEntries(entries)
    } catch (error) {
      log.debug('审核本轮改动失败', { error })
      messageLatest.current.open({
        title: tLatest.current('chat.fileChangeOpenErrorTitle'),
        description: translateAppErrorMessage(locale, error),
        tone: 'error',
      })
    } finally {
      setIsReviewing(false)
    }
  }, [changes, locale, messageLatest, model.entries, onReviewEntries, sessionId, tLatest])

  return { ...model, expandedKeys, toggleEntryExpanded, isReviewing, reviewEntries }
}

/** 项目里这个文件此刻的全文；读不到或没读全为 null，这个文件就不开对比页签。 */
async function readCurrentText(
  sessionId: string,
  projectRoot: string,
  path: string
): Promise<Nullable<string>> {
  try {
    const result = await rendererIpc.project.readProjectFile({
      sessionId,
      projectRoot,
      path,
      maxChars: ReviewFileMaxChars,
    })
    if (!result.ok) {
      log.debug('审核时读不到文件，只打开它现在的样子', { path, error: result.error })
      return null
    }
    return result.data.truncated ? null : result.data.content
  } catch (error) {
    log.caught('审核时读文件失败，只打开它现在的样子', error, { path })
    return null
  }
}
