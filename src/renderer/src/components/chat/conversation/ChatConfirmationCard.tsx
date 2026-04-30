import { useMemo, useState, type ReactElement } from 'react'
import { ShieldCheckIcon, WrenchIcon } from '@phosphor-icons/react'
import { Button, Inline, Textarea } from '@/components/ui'
import { useI18n } from '@/i18n'
import styles from '@/styles/ChatConfirmationCard.module.css'

interface ChatConfirmationCardProps {
  message: string | null
  onApprove: () => void
  onReject: (rejectionMessage?: string | null) => void
}

interface InstallConfirmationDetail {
  tool: string | null
  command: string | null
  reason: string | null
  installCommand: string | null
  notes: string[]
}

function parseInstallConfirmationMessage(message: string | null): InstallConfirmationDetail | null {
  const lines = (message ?? '')
    .split('\n')
    .map((line) => line.trim())
  const title = lines.find((line) => !line.isBlank)

  if (title !== '系统工具安装申请') {
    return null
  }

  const readPrefixedLine = (prefix: string): string | null => {
    const line = lines.find((candidate) => candidate.startsWith(prefix))
    const value = line?.slice(prefix.length).trim()
    return value && !value.isBlank ? value : null
  }

  const installLabelIndex = lines.findIndex((line) => line === '安装命令：')
  const installCommand =
    installLabelIndex >= 0
      ? (lines.slice(installLabelIndex + 1).find((line) => !line.isBlank) ?? null)
      : null

  return {
    tool: readPrefixedLine('工具：'),
    command: readPrefixedLine('缺失命令：'),
    reason: readPrefixedLine('用途：'),
    installCommand,
    notes: lines
      .slice(installLabelIndex >= 0 ? installLabelIndex + 2 : 1)
      .filter((line) => !line.isBlank),
  }
}

export function ChatConfirmationCard({
  message,
  onApprove,
  onReject,
}: ChatConfirmationCardProps): ReactElement {
  const { t, locale } = useI18n()
  const [isRejecting, setIsRejecting] = useState(false)
  const [rejectionMessage, setRejectionMessage] = useState('')
  const detail = message?.trim() || t('status.awaitingConfirmationDescription')
  const installDetail = useMemo(() => parseInstallConfirmationMessage(message), [message])
  const isInstallRequest = !!installDetail
  const isChinese = locale === 'zh-CN'

  if (isInstallRequest && installDetail) {
    return (
      <div
        className={`${styles.root} ${styles.installRoot}`.trim()}
        role="group"
        aria-label={isChinese ? '系统工具安装申请' : 'System tool install request'}
      >
        <div className={`${styles.icon} ${styles.installIcon}`.trim()}>
          <WrenchIcon size={18} weight="duotone" />
        </div>
        <div className={styles.body}>
          <div className={styles.headerRow}>
            <div>
              <div className={styles.title}>
                {isChinese ? '系统工具安装申请' : 'System tool install request'}
              </div>
              <div className={styles.installSubtitle}>
                {isChinese
                  ? '同意后会立即执行下面的安装命令，并把结果回给模型。'
                  : 'Approving runs the command below and returns the result to the model.'}
              </div>
            </div>
          </div>

          <div className={styles.installMetaGrid}>
            {installDetail.tool ? (
              <div className={styles.installMetaItem}>
                <span>{isChinese ? '工具' : 'Tool'}</span>
                <strong>{installDetail.tool}</strong>
              </div>
            ) : null}
            {installDetail.command ? (
              <div className={styles.installMetaItem}>
                <span>{isChinese ? '缺失命令' : 'Missing command'}</span>
                <strong>{installDetail.command}</strong>
              </div>
            ) : null}
          </div>

          {installDetail.reason ? (
            <p className={styles.installReason}>{installDetail.reason}</p>
          ) : null}

          {installDetail.installCommand ? (
            <code className={styles.installCommand}>{installDetail.installCommand}</code>
          ) : null}

          {installDetail.notes.length ? (
            <div className={styles.installNotes}>
              {installDetail.notes.map((note) => (
                <p key={note}>{note}</p>
              ))}
            </div>
          ) : null}

          {isRejecting ? (
            <div className={styles.rejectPanel}>
              <label className={styles.rejectLabel} htmlFor="install-rejection-message">
                {isChinese ? '可选说明' : 'Optional note'}
              </label>
              <Textarea
                id="install-rejection-message"
                size="sm"
                className={styles.rejectTextarea}
                value={rejectionMessage}
                placeholder={
                  isChinese
                    ? '可以告诉模型你已有的替代工具、系统环境，或不想安装的原因。留空也可以。'
                    : 'Tell the model about an alternative tool, your environment, or why you prefer not to install. You can also leave this blank.'
                }
                onChange={(event) => setRejectionMessage(event.currentTarget.value)}
                autoFocus
              />
              <Inline className={styles.actions} gap="sm" justify="end">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setIsRejecting(false)
                    setRejectionMessage('')
                  }}
                >
                  {isChinese ? '返回' : 'Back'}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className={styles.reject}
                  onClick={() => onReject(rejectionMessage)}
                >
                  {isChinese ? '确认拒绝' : 'Confirm rejection'}
                </Button>
              </Inline>
            </div>
          ) : (
            <Inline className={styles.actions} gap="sm" justify="end">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className={styles.reject}
                onClick={() => setIsRejecting(true)}
              >
                {t('common.reject')}
              </Button>
              <Button type="button" size="sm" className={styles.approve} onClick={onApprove}>
                {isChinese ? '同意并安装' : 'Approve and install'}
              </Button>
            </Inline>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className={styles.root} role="group" aria-label={t('status.awaitingConfirmation')}>
      <div className={styles.icon}>
        <ShieldCheckIcon size={18} weight="fill" />
      </div>
      <div className={styles.body}>
        <div className={styles.title}>{t('status.awaitingConfirmation')}</div>
        <div className={styles.description}>{detail}</div>
        <Inline className={styles.actions} gap="sm" justify="end">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={styles.reject}
            onClick={() => onReject(null)}
          >
            {t('common.reject')}
          </Button>
          <Button type="button" size="sm" className={styles.approve} onClick={onApprove}>
            {t('common.approve')}
          </Button>
        </Inline>
      </div>
    </div>
  )
}
