/**
 * FlaggedTaskSuggestionCard — 对话内「agent 顺手发现」的只读记录卡。
 *
 * 发现已由 flag_task 登记进项目问题库（SQLite）；这张卡只做告知与溯源，
 * 不承载决策——采纳/忽略/批量修复都在 workbench「问题」面板完成，卡上仅
 * 提供跳转。状态 chip 经 {@link useFlaggedTaskRecord} 订阅主进程账本实时翻转。
 *
 * 卡片形态全部由 CardKit 零件组合（ActionCard.stack + StatusPill/Meta/
 * Disclosure/Footer/ResultBlock），本文件不再持有自定义 module.css。
 */
import { memo, type ReactElement } from 'react'
import {
  CaretRightIcon,
  CheckCircleIcon,
  CircleNotchIcon,
  FileTextIcon,
  FlagPennantIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'

import type { ContentBlock, FlaggedTaskStatus } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { ActionCard } from '@velaros/ui/product/layout/ActionCard'
import {
  CardDisclosure,
  CardFooter,
  CardMeta,
  type CardPillTone,
  CardResultBlock,
  CardStatusPill,
} from '@velaros/ui/product/layout/CardKit'

import { useFlaggedTaskRecord } from '@utils/chat/flaggedTaskStore'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/components/chat/conversation/tools/FlaggedTaskSuggestionCard.module.css'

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
  block: Extract<ContentBlock, { type: 'flagged-task' }>
  sessionId: string
}): ReactElement {
  const { t } = useI18n()
  const { suggestion } = block
  const record = useFlaggedTaskRecord(sessionId, suggestion.id)
  const status: FlaggedTaskStatus = record?.status ?? 'pending'
  const summary = record?.summary ?? null
  const tone = ToneByStatus[status]
  const fileCount = suggestion.files.length

  const statusLabel: Record<FlaggedTaskStatus, string> = {
    pending: t('chat.flaggedTaskStatusPending'),
    queued: t('chat.flaggedTaskStatusQueued'),
    running: t('chat.flaggedTaskStatusRunning'),
    completed: t('chat.flaggedTaskStatusCompleted'),
    failed: t('chat.flaggedTaskStatusFailed'),
    dismissed: t('chat.flaggedTaskStatusDismissed'),
  }

  const openWorkbench = (): void => {
    void rendererIpc.app.openWorkbenchWindow(
      suggestion.workspaceRoot ? { projectRootPath: suggestion.workspaceRoot } : undefined
    )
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

      <CardFooter align={fileCount > 0 ? 'between' : 'right'}>
        {fileCount > 0 && (
          <CardMeta icon={<FileTextIcon size={12} weight="regular" />}>
            {t('chat.flaggedTaskFileCount', { count: String(fileCount) })}
          </CardMeta>
        )}
        <Button size="sm" variant="ghost" className={styles.openButton} onClick={openWorkbench}>
          {t('chat.flaggedTaskOpenWorkbench')}
          <CaretRightIcon size={12} weight="bold" />
        </Button>
      </CardFooter>
    </ActionCard>
  )
}

export const FlaggedTaskSuggestionCard = memo(FlaggedTaskSuggestionCardInner)
FlaggedTaskSuggestionCard.displayName = 'FlaggedTaskSuggestionCard'
