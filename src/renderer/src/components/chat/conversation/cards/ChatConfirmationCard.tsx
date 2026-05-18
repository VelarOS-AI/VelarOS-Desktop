import { type ReactElement, useMemo, useState } from 'react'
import { WrenchIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils'

import { Button, Inline, Label, Paragraph, Text, Textarea } from '@velaros/ui-foundation'

import type { MessageKey } from '@/i18n'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/conversation/cards/ChatConfirmationCard.module.css'

const cx = StyleUtils.bindCx(styles)

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

interface ChatConfirmationCardProps {
  message: Nullable<string>
  onApprove: () => void
  onReject: (rejectionMessage?: LooseOptional<string>) => void
}

interface InstallConfirmationDetail {
  tool: Nullable<string>
  command: Nullable<string>
  reason: Nullable<string>
  installCommand: Nullable<string>
  notes: string[]
}

function getMessageLines(message: Nullable<string>): string[] {
  return (message ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

function readPrefixedLine(lines: string[], prefix: string): Nullable<string> {
  const line = lines.find((candidate) => candidate.startsWith(prefix))
  const value = line?.slice(prefix.length).trim()
  return value && !value.isBlank ? value : null
}

function parseInstallConfirmationMessage(message: Nullable<string>): Nullable<InstallConfirmationDetail> {
  const lines = getMessageLines(message)
  const title = lines.find((line) => !line.isBlank)

  if (title !== '系统工具安装申请') {
    return null
  }

  const installLabelIndex = lines.findIndex((line) => line === '安装命令：')
  const installCommand =
    installLabelIndex >= 0
      ? ((<T,>(value: T) => (isPresent(value) ? value : null))(lines.slice(installLabelIndex + 1).find((line) => !line.isBlank)))
      : null

  return {
    tool: readPrefixedLine(lines, '工具：'),
    command: readPrefixedLine(lines, '缺失命令：'),
    reason: readPrefixedLine(lines, '用途：'),
    installCommand,
    notes: lines
      .slice(installLabelIndex >= 0 ? installLabelIndex + 2 : 1)
      .filter((line) => !line.isBlank),
  }
}

function formatConfirmationDescription({
  message,
  fallback,
  t,
}: {
  message: Nullable<string>
  fallback: string
  t: Translate
}): string {
  const lines = getMessageLines(message)

  if (lines.isEmpty) {
    return fallback
  }

  if (lines[0] === '自我迭代开发确认') {
    const type = readPrefixedLine(lines, '类型：')
    const purpose = readPrefixedLine(lines, '目的：')

    return [
      type
        ? t('confirmation.selfIterationRequestWithType', { type })
        : t('confirmation.selfIterationRequest'),
      purpose ? t('confirmation.selfIterationPurpose', { purpose }) : null,
    ]
      .filter((part): part is string => !!part)
      .join(t('confirmation.descriptionSeparator'))
  }

  if (lines[0] === '模型请求加载按需能力。') {
    const plugin = readPrefixedLine(lines, '插件：')
    const category = readPrefixedLine(lines, '工具分类：')
    const reason = readPrefixedLine(lines, '原因：')
    const capability = plugin && category ? `${plugin} (${category})` : (plugin ?? category)
    const request = capability
      ? t('confirmation.capabilityRequestWithCapability', { capability })
      : t('confirmation.capabilityRequest')

    return [request, reason ? t('confirmation.capabilityReason', { reason }) : null]
      .filter((part): part is string => !!part)
      .join(t('confirmation.descriptionSeparator'))
  }

  if (lines[0] === '工作区授权请求') {
    const type = readPrefixedLine(lines, '类型：')
    const root = readPrefixedLine(lines, '目标工作区：')
    const operation = readPrefixedLine(lines, '操作：')
    const request = type
      ? t('confirmation.workspaceRequestWithType', { type })
      : t('confirmation.workspaceRequest')

    return [
      request,
      root ? t('confirmation.workspaceTarget', { root }) : null,
      operation ? t('confirmation.workspaceOperation', { operation }) : null,
    ]
      .filter((part): part is string => !!part)
      .join(t('confirmation.descriptionSeparator'))
  }

  return lines.join(' ')
}

export function ChatConfirmationCard({
  message,
  onApprove,
  onReject,
}: ChatConfirmationCardProps): ReactElement {
  const { t } = useI18n()
  const [isRejecting, setIsRejecting] = useState(false)
  const [rejectionMessage, setRejectionMessage] = useState('')
  const installDetail = useMemo(() => parseInstallConfirmationMessage(message), [message])
  const isInstallRequest = !!installDetail
  const confirmationDescription = useMemo(
    () =>
      formatConfirmationDescription({
        message,
        fallback: t('status.awaitingConfirmationDescription'),
        t,
      }),
    [message, t]
  )

  if (isInstallRequest && installDetail) {
    return (
      <div
        className={cx("root", "installRoot")}
        role="group"
        aria-label={t('systemToolInstall.requestTitle')}
      >
        <div className={cx("icon", "installIcon")}>
          <WrenchIcon size={18} weight="duotone" />
        </div>
        <div className={styles.body}>
          <div className={styles.headerRow}>
            <div>
              <div className={styles.title}>{t('systemToolInstall.requestTitle')}</div>
              <div className={styles.installSubtitle}>{t('systemToolInstall.requestSubtitle')}</div>
            </div>
          </div>

          <div className={styles.installMetaGrid}>
            {installDetail.tool ? (
              <div className={styles.installMetaItem}>
                <Text>{t('systemToolInstall.tool')}</Text>
                <strong>{installDetail.tool}</strong>
              </div>
            ) : null}
            {installDetail.command ? (
              <div className={styles.installMetaItem}>
                <Text>{t('systemToolInstall.missingCommand')}</Text>
                <strong>{installDetail.command}</strong>
              </div>
            ) : null}
          </div>

          {installDetail.reason ? (
            <Paragraph spacing="none" className={styles.installReason}>
              {installDetail.reason}
            </Paragraph>
          ) : null}

          {installDetail.installCommand ? (
            <code className={styles.installCommand}>{installDetail.installCommand}</code>
          ) : null}

          {!installDetail.notes.isEmpty ? (
            <div className={styles.installNotes}>
              {installDetail.notes.map((note) => (
                <Paragraph key={note} spacing="none">
                  {note}
                </Paragraph>
              ))}
            </div>
          ) : null}

          {isRejecting ? (
            <div className={styles.rejectPanel}>
              <Label className={styles.rejectLabel} htmlFor="install-rejection-message">
                {t('confirmation.optionalNote')}
              </Label>
              <Textarea
                id="install-rejection-message"
                size="sm"
                className={styles.rejectTextarea}
                value={rejectionMessage}
                placeholder={t('systemToolInstall.installRejectionPlaceholder')}
                onChange={(event) => setRejectionMessage(event.currentTarget.value)}
                autoFocus
              />
              <Inline className={styles.actions} gap="sm" justify="end">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setIsRejecting(false)
                    setRejectionMessage('')
                  }}
                >
                  {t('confirmation.back')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className={styles.reject}
                  onClick={() => onReject(rejectionMessage)}
                >
                  {t('confirmation.confirmRejection')}
                </Button>
              </Inline>
            </div>
          ) : (
            <Inline className={styles.actions} gap="sm" justify="end">
              <Button
                size="sm"
                variant="outline"
                className={styles.reject}
                onClick={() => setIsRejecting(true)}
              >
                {t('common.reject')}
              </Button>
              <Button size="sm" className={styles.approve} onClick={onApprove}>
                {t('systemToolInstall.approveAndInstall')}
              </Button>
            </Inline>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className={styles.root} role="group" aria-label={t('status.awaitingConfirmation')}>
      <div className={styles.body}>
        <div className={styles.title}>{t('status.awaitingConfirmation')}</div>
        <div className={styles.description} title={confirmationDescription}>
          {confirmationDescription}
        </div>
        {isRejecting ? (
          <div className={styles.rejectPanel}>
            <Label className={styles.rejectLabel} htmlFor="confirmation-rejection-message">
              {t('confirmation.optionalNote')}
            </Label>
            <Textarea
              id="confirmation-rejection-message"
              size="sm"
              className={styles.rejectTextarea}
              value={rejectionMessage}
              placeholder={t('confirmation.genericRejectionPlaceholder')}
              onChange={(event) => setRejectionMessage(event.currentTarget.value)}
              autoFocus
            />
            <Inline className={styles.actions} gap="sm" justify="end">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setIsRejecting(false)
                  setRejectionMessage('')
                }}
              >
                {t('confirmation.back')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className={styles.reject}
                onClick={() => onReject(rejectionMessage)}
              >
                {t('confirmation.confirmRejection')}
              </Button>
            </Inline>
          </div>
        ) : null}
      </div>
      {isRejecting ? null : (
        <Inline className={styles.actions} gap="xs" justify="end">
          <Button
            size="sm"
            variant="ghost"
            className={styles.reject}
            onClick={() => setIsRejecting(true)}
          >
            {t('common.reject')}
          </Button>
          <Button size="sm" variant="ghost" className={styles.approve} onClick={onApprove}>
            {t('common.approve')}
          </Button>
        </Inline>
      )}
    </div>
  )
}
