import { type ChangeEvent, type ReactElement, useEffect, useRef, useState } from 'react'
import { FileZipIcon } from '@phosphor-icons/react/dist/csr/FileZip'
import { SpinnerGapIcon } from '@phosphor-icons/react/dist/csr/SpinnerGap'
import { XIcon } from '@phosphor-icons/react/dist/csr/X'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import { Log } from '@velaros-ai/velaros/core'

import { useDesktopUpdateState } from '@/hooks/app/useDesktopUpdate'
import { useI18n } from '@/i18n/core/I18nContext'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import styles from '@/styles/components/FeedbackDialog.module.css'

const MaximumPackageBytes = 60 * 1_024 * 1_024

function hasZipSignature(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08))
  )
}

export function FeedbackDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}): ReactElement {
  const { t } = useI18n()
  const { submitFeedback } = useCloudAccount()
  const desktopUpdate = useDesktopUpdateState()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const selectionTicket = useRef<Nullable<object>>(null)
  const [message, setMessage] = useState('')
  const [evidencePackage, setEvidencePackage] = useState<Nullable<File>>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)

  // 弹窗收起不结束草稿的读取归属；组件卸载时撤销，避免迟到结果回写。
  useEffect(
    () => () => {
      selectionTicket.current = null
    },
    []
  )

  const removePackage = (): void => {
    selectionTicket.current = null
    setEvidencePackage(null)
  }
  const reset = (): void => {
    setMessage('')
    removePackage()
    setSubmitting(false)
    setSubmitted(false)
    setError(null)
  }
  const handleOpenChange = (nextOpen: boolean): void => {
    if (submitting) return
    if (!nextOpen) {
      setError(null)
      if (submitted) reset()
    }
    onOpenChange(nextOpen)
  }
  const selectPackage = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const ticket = {}
    selectionTicket.current = ticket
    setEvidencePackage(null)
    setError(null)
    if (
      !file.name.toLowerCase().endsWith('.zip') ||
      file.size === 0 ||
      file.size > MaximumPackageBytes
    ) {
      selectionTicket.current = null
      setError(t('account.feedbackInvalidPackage'))
      return
    }
    let prefix: Uint8Array
    try {
      prefix = new Uint8Array(await file.slice(0, 4).arrayBuffer())
    } catch (reason) {
      if (selectionTicket.current !== ticket) return
      selectionTicket.current = null
      Log.tag('feedback').caught('Failed to read feedback evidence package', reason)
      setError(t('account.feedbackPackageReadFailed'))
      return
    }
    if (selectionTicket.current !== ticket) return
    selectionTicket.current = null
    if (!hasZipSignature(prefix)) {
      setError(t('account.feedbackInvalidPackage'))
      return
    }
    setEvidencePackage(file)
  }
  const submit = async (): Promise<void> => {
    const normalizedMessage = message.trim()
    if (!normalizedMessage) {
      setError(t('account.feedbackMessageRequired'))
      return
    }
    if (!evidencePackage) {
      setError(t('account.feedbackPackageRequired'))
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      await submitFeedback({
        message: normalizedMessage,
        evidencePackage: {
          name: evidencePackage.name,
          mediaType: 'application/zip',
          bytes: new Uint8Array(await evidencePackage.arrayBuffer()),
        },
        appVersion: desktopUpdate.currentVersion || 'development',
        platform: navigator.userAgent,
      })
      setSubmitted(true)
    } catch (reason) {
      Log.tag('feedback').warn('Failed to submit user feedback', reason)
      setError(t('account.feedbackSubmitFailed'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <SettingsPanelDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={t('account.feedbackTitle')}
      size="lg"
      chroming="soft"
      bodyClassName={styles.body}
    >
      {submitted ? (
        <div className={styles.success}>
          <h3>{t('account.feedbackSuccessTitle')}</h3>
          <p>{t('account.feedbackSuccessDescription')}</p>
          <Button onClick={() => handleOpenChange(false)}>{t('common.close')}</Button>
        </div>
      ) : (
        <div className={styles.form}>
          <p className={styles.description}>{t('account.feedbackDescription')}</p>
          <Textarea
            rows={8}
            maxLength={10_000}
            value={message}
            placeholder={t('account.feedbackPlaceholder')}
            disabled={submitting}
            onChange={(event) => setMessage(event.target.value)}
          />
          <div className={styles.packageToolbar}>
            <div>
              <strong>{t('account.feedbackEvidencePackage')}</strong>
              <span>{t('account.feedbackPackageHint')}</span>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={() => fileInputRef.current?.click()}
            >
              <FileZipIcon size={16} />
              {evidencePackage
                ? t('account.feedbackReplacePackage')
                : t('account.feedbackSelectPackage')}
            </Button>
            <input
              ref={fileInputRef}
              hidden
              type="file"
              accept=".zip,application/zip,application/x-zip-compressed"
              onChange={(event) => void selectPackage(event)}
            />
          </div>
          {!!evidencePackage && (
            <div className={styles.packageFile}>
              <FileZipIcon size={20} />
              <div>
                <strong>{evidencePackage.name}</strong>
                <span>{Math.max(1, Math.ceil(evidencePackage.size / 1_024))} KB</span>
              </div>
              <button
                type="button"
                aria-label={t('account.feedbackRemovePackage')}
                disabled={submitting}
                onClick={removePackage}
              >
                <XIcon size={14} />
              </button>
            </div>
          )}
          {!!error && <p className={styles.error}>{error}</p>}
          <footer>
            <Button variant="outline" disabled={submitting} onClick={() => handleOpenChange(false)}>
              {t('common.close')}
            </Button>
            <Button
              disabled={submitting || !message.trim() || !evidencePackage}
              onClick={() => void submit()}
            >
              {submitting && <SpinnerGapIcon className={styles.spinner} size={16} />}
              {submitting ? t('account.feedbackSubmitting') : t('account.feedbackSubmit')}
            </Button>
          </footer>
        </div>
      )}
    </SettingsPanelDialog>
  )
}
