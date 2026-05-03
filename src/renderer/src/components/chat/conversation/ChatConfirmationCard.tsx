import { useMemo, useState, type ReactElement } from 'react'
import { WrenchIcon } from '@phosphor-icons/react'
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

function getMessageLines(message: string | null): string[] {
  return (message ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

function readPrefixedLine(lines: string[], prefix: string): string | null {
  const line = lines.find((candidate) => candidate.startsWith(prefix))
  const value = line?.slice(prefix.length).trim()
  return value && !value.isBlank ? value : null
}

function parseInstallConfirmationMessage(message: string | null): InstallConfirmationDetail | null {
  const lines = getMessageLines(message)
  const title = lines.find((line) => !line.isBlank)

  if (title !== '系统工具安装申请') {
    return null
  }

  const installLabelIndex = lines.findIndex((line) => line === '安装命令：')
  const installCommand =
    installLabelIndex >= 0
      ? (lines.slice(installLabelIndex + 1).find((line) => !line.isBlank) ?? null)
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
  isChinese,
}: {
  message: string | null
  fallback: string
  isChinese: boolean
}): string {
  const lines = getMessageLines(message)

  if (!lines.length) {
    return fallback
  }

  if (lines[0] === '模型请求加载按需能力。') {
    const plugin = readPrefixedLine(lines, '插件：')
    const category = readPrefixedLine(lines, '工具分类：')
    const reason = readPrefixedLine(lines, '原因：')
    const capability = plugin && category ? `${plugin} (${category})` : (plugin ?? category)

    if (isChinese) {
      return [
        `模型请求加载按需能力${capability ? `：${capability}` : ''}`,
        reason ? `原因：${reason}` : null,
      ]
        .filter((part): part is string => !!part)
        .join('，')
    }

    return [
      `Capability request${capability ? `: ${capability}` : ''}`,
      reason ? `Reason: ${reason}` : null,
    ]
      .filter((part): part is string => !!part)
      .join(', ')
  }

  if (lines[0] === '工作区授权请求') {
    const type = readPrefixedLine(lines, '类型：')
    const root = readPrefixedLine(lines, '目标工作区：')
    const operation = readPrefixedLine(lines, '操作：')

    if (isChinese) {
      return [
        type ? `模型请求${type}` : '模型请求工作区授权',
        root ? `目标：${root}` : null,
        operation ? `操作：${operation}` : null,
      ]
        .filter((part): part is string => !!part)
        .join('，')
    }

    return [
      type ? `Workspace request: ${type}` : 'Workspace authorization request',
      root ? `Target: ${root}` : null,
      operation ? `Operation: ${operation}` : null,
    ]
      .filter((part): part is string => !!part)
      .join(', ')
  }

  return lines.join(' ')
}

export function ChatConfirmationCard({
  message,
  onApprove,
  onReject,
}: ChatConfirmationCardProps): ReactElement {
  const { t, locale } = useI18n()
  const [isRejecting, setIsRejecting] = useState(false)
  const [rejectionMessage, setRejectionMessage] = useState('')
  const installDetail = useMemo(() => parseInstallConfirmationMessage(message), [message])
  const isInstallRequest = !!installDetail
  const isChinese = locale === 'zh-CN'
  const confirmationDescription = useMemo(
    () =>
      formatConfirmationDescription({
        message,
        fallback: t('status.awaitingConfirmationDescription'),
        isChinese,
      }),
    [isChinese, message, t]
  )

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
      <div className={styles.body}>
        <div className={styles.title}>{t('status.awaitingConfirmation')}</div>
        <div className={styles.description} title={confirmationDescription}>
          {confirmationDescription}
        </div>
        {isRejecting ? (
          <div className={styles.rejectPanel}>
            <label className={styles.rejectLabel} htmlFor="confirmation-rejection-message">
              {isChinese ? '可选说明' : 'Optional note'}
            </label>
            <Textarea
              id="confirmation-rejection-message"
              size="sm"
              className={styles.rejectTextarea}
              value={rejectionMessage}
              placeholder={
                isChinese
                  ? '可以告诉模型拒绝原因、替代路径或你希望它跳过的部分。留空也可以。'
                  : 'Tell the model why, suggest an alternative path, or say what to skip. You can also leave this blank.'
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
        ) : null}
      </div>
      {isRejecting ? null : (
        <Inline className={styles.actions} gap="xs" justify="end">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className={styles.reject}
            onClick={() => setIsRejecting(true)}
          >
            {t('common.reject')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className={styles.approve}
            onClick={onApprove}
          >
            {t('common.approve')}
          </Button>
        </Inline>
      )}
    </div>
  )
}
