import { useCallback, useMemo, useState } from 'react'

import type { ConversationRunChanges } from '@shared/conversation/ConversationRunChanges'
import { useI18n } from '@/i18n/core/I18nContext'
import {
  buildMessageFileChangeSummaryModel,
  type MessageFileChangeSummaryModel,
} from '@/utils/chat/messageFileChangeSummary.utils'
interface MessageFileChangeSummaryViewModel extends MessageFileChangeSummaryModel {
  expandedKeys: ReadonlySet<string>
  toggleEntryExpanded(key: string): void
  expandAll(): void
}
/** 本轮受控写入只展开归档的逐次差异，不读取磁盘倒推历史。 */
export function useMessageFileChangeSummaryViewModel(
  changes: Nullable<ConversationRunChanges>
): MessageFileChangeSummaryViewModel {
  const { t } = useI18n()
  const omittedLabel = t('chat.fileChangeSummaryPatchOmitted')
  const model = useMemo(
    () => buildMessageFileChangeSummaryModel(changes, { patchOmitted: omittedLabel }),
    [changes, omittedLabel]
  )
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(() => new Set())
  const toggleEntryExpanded = useCallback((key: string): void => {
    setExpandedKeys((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }, [])
  const expandAll = useCallback((): void => {
    setExpandedKeys(new Set(model.entries.map((entry) => entry.key)))
  }, [model.entries])
  return { ...model, expandedKeys, toggleEntryExpanded, expandAll }
}
