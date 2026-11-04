import { memo } from 'react'

import type { ChatMessage } from '@velaros-ai/ui/conversation/contracts'

import { useI18n } from '@/i18n/core/I18nContext'
import { conversationMessageTransactionChanges } from '@/runtime/conversation/projectProductConversationForUi'

import styles from '@/styles/components/chat/conversation/MessageTransactionChanges.module.css'

/** 事务回执独立展示；没有补丁时不推算差量。 */
export const MessageTransactionChanges = memo(({ message }: { message: ChatMessage }) => {
  const { t } = useI18n()
  return (
    <>
      {conversationMessageTransactionChanges(message).map((change) => (
        <details
          className={styles.root}
          key={JSON.stringify([change.root, change.transactionId, change.lifecycle])}
        >
          <summary>
            {t(
              change.lifecycle === 'rolled_back'
                ? 'chat.transactionRolledBack'
                : 'chat.transactionApplied',
              { count: change.changedFiles.length + change.omittedFiles }
            )}
          </summary>
          <div>
            {change.root} · {change.transactionId}
          </div>
          <ul>
            {change.changedFiles.map((path) => (
              <li key={path}>{path}</li>
            ))}
          </ul>
          {change.omittedFiles > 0 && (
            <div>{t('chat.transactionOmittedFiles', { count: change.omittedFiles })}</div>
          )}
          {change.patchOmitted ? (
            <div>{t('chat.transactionPatchOmitted')}</div>
          ) : (
            <pre className={styles.patch}>{change.diff}</pre>
          )}
        </details>
      ))}
    </>
  )
})
MessageTransactionChanges.displayName = 'MessageTransactionChanges'
