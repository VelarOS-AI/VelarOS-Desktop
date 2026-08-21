/**
 * FlaggedTaskSuggestionCard — 对话内「agent 顺手发现」的记录卡 + 最小决策闭环。
 *
 * 发现已由 flag_task 登记进项目问题库（SQLite）；状态 chip 经
 * {@link useFlaggedTaskRecord} 订阅主进程账本实时翻转。
 *
 * **决策就在这张卡上**：`pending` 时给「采纳 / 忽略」两个按钮，直接打
 * `Chat_FlaggedTaskAccept` / `Chat_FlaggedTaskDismiss`（早已注册、此前零消费者）。
 * 上一版把决策指给 workbench「问题」面板，而该面板并不存在——模型每次 flag_task 都往
 * 一个没有出口的库里写。出口在这里补齐，问题面板将来上线也只是同一对 IPC 的第二个入口。
 *
 * 卡片形态全部由 CardKit 零件组合（ActionCard.stack + StatusPill/Meta/
 * Disclosure/Footer/ResultBlock），本文件不再持有自定义 module.css。
 */
import { memo, type ReactElement, useState } from 'react'
import {
  CheckCircleIcon, CircleNotchIcon, FileTextIcon, FlagPennantIcon, ProhibitIcon, WarningCircleIcon, } from '@phosphor-icons/react'
import { AppError } from '@velaros-ai/core/error'
import { ActionCard } from '@velaros-ai/ui/product/layout/ActionCard'
import {
  CardDisclosure,
  CardFooter,
  CardMeta,
  type CardPillTone,
  CardResultBlock,
  CardStatusPill,
  CardTextButton,
} from '@velaros-ai/ui/product/layout/CardKit'

import { type FlaggedTaskStatus } from '@velaros/ipc'

import type { ProductConversationFlaggedTaskBlock } from '@shared/conversation/ProductConversation'
import { useFlaggedTaskRecord } from '@utils/chat/flaggedTaskStore'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from './FlaggedTaskSuggestionCard.module.css'

const ToneByStatus: Record<FlaggedTaskStatus, CardPillTone> = {
  pending: 'info',
  queued: 'info',
  running: 'info',
  completed: 'success',
  failed: 'error',
  dismissed: 'neutral',
}

function statusIcon(status: FlaggedTaskStatus): ReactElement {
  switch (status) {
    case 'queued':
    case 'running':
      return <CircleNotchIcon size={16} weight="bold" className={styles.spin} />
    case 'completed':
      return <CheckCircleIcon size={16} weight="fill" />
    case 'failed':
      return <WarningCircleIcon size={16} weight="fill" />
    default:
      return <FlagPennantIcon size={16} weight="fill" />
  }
}

function FlaggedTaskSuggestionCardInner({
  block,
  sessionId,
}: {
  block: ProductConversationFlaggedTaskBlock
  sessionId: string
}): ReactElement {
  const { t } = useI18n()
  const { suggestion } = block
  const record = useFlaggedTaskRecord(sessionId, suggestion.id)
  const status: FlaggedTaskStatus = record?.status ?? 'pending'
  const summary = record?.summary ?? null
  const tone = ToneByStatus[status]
  const fileCount = suggestion.files.length
  const [pendingDecision, setPendingDecision] = useState<Nullable<'accept' | 'dismiss'>>(null)
  const [decisionError, setDecisionError] = useState<Nullable<string>>(null)

  // 决策只在 pending 时可发；账本翻转由 Chat_FlaggedTaskChanged 推回来，这里不写本地乐观态，
  // 避免与权威账本形成第二个状态源（C4 同一条判决：卡片状态只有一个权威）。
  const decide = async (decision: 'accept' | 'dismiss'): Promise<void> => {
    if (pendingDecision) return
    setPendingDecision(decision)
    setDecisionError(null)
    try {
      const result =
        decision === 'accept'
          ? await rendererIpc.chat.acceptFlaggedTask(suggestion.id)
          : await rendererIpc.chat.dismissFlaggedTask(suggestion.id)
      if (!result.ok) setDecisionError(AppError.getMessage(result.error))
    } catch (error) {
      setDecisionError(AppError.getMessage(error))
    } finally {
      setPendingDecision(null)
    }
  }

  const statusLabel: Record<FlaggedTaskStatus, string> = {
    pending: t('chat.flaggedTaskStatusPending'),
    queued: t('chat.flaggedTaskStatusQueued'),
    running: t('chat.flaggedTaskStatusRunning'),
    completed: t('chat.flaggedTaskStatusCompleted'),
    failed: t('chat.flaggedTaskStatusFailed'),
    dismissed: t('chat.flaggedTaskStatusDismissed'),
  }

  return (
    <ActionCard
      layout="stack"
      tone={tone}
      className={styles.card}
      icon={statusIcon(status)}
      title={
        <span className={styles.titleRow}>
          <span className={styles.titleText}>{suggestion.title}</span>
          <CardStatusPill tone={tone}>{statusLabel[status]}</CardStatusPill>
        </span>
      }
    >
      <p className={styles.tldr}>{suggestion.tldr}</p>

      {(status === 'completed' || status === 'failed') && !!summary && (
        <CardResultBlock tone={tone} role="status">
          {summary}
        </CardResultBlock>
      )}

      <CardDisclosure summary={t('chat.flaggedTaskShowPrompt')}>
        <pre className={styles.prompt}>{suggestion.prompt}</pre>
        {fileCount > 0 && (
          <ul className={styles.fileList}>
            {suggestion.files.map((file) => (
              <li key={file} className={styles.fileItem}>
                <FileTextIcon size={12} weight="regular" className={styles.fileIcon} />
                <span className={styles.filePath}>{file}</span>
              </li>
            ))}
          </ul>
        )}
      </CardDisclosure>

      {!!decisionError && (
        <CardResultBlock tone="error" role="alert">
          {decisionError}
        </CardResultBlock>
      )}

      {(fileCount > 0 || status === 'pending') && (
        <CardFooter align="between">
          {fileCount > 0 ? (
            <CardMeta icon={<FileTextIcon size={12} weight="regular" />}>
              {t('chat.flaggedTaskFileCount', { count: String(fileCount) })}
            </CardMeta>
          ) : (
            <span />
          )}
          {status === 'pending' && (
            <span className={styles.decisionActions}>
              <CardTextButton
                tone="neutral"
                icon={<ProhibitIcon size={13} weight="bold" />}
                disabled={!!pendingDecision}
                onClick={() => void decide('dismiss')}
              >
                {t('chat.flaggedTaskDismiss')}
              </CardTextButton>
              <CardTextButton
                tone="approve"
                icon={<CheckCircleIcon size={13} weight="bold" />}
                disabled={!!pendingDecision}
                onClick={() => void decide('accept')}
              >
                {t('chat.flaggedTaskAccept')}
              </CardTextButton>
            </span>
          )}
        </CardFooter>
      )}
    </ActionCard>
  )
}

export const FlaggedTaskSuggestionCard = memo(FlaggedTaskSuggestionCardInner)
FlaggedTaskSuggestionCard.displayName = 'FlaggedTaskSuggestionCard'
