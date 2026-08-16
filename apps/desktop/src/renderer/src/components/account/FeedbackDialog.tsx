import { type ChangeEvent, type ReactElement, useRef, useState } from 'react'
import { ImageSquareIcon, SpinnerGapIcon, XIcon } from '@phosphor-icons/react'
import { Log } from '@velaros-ai/core'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'

import { useDesktopUpdateState } from '@hooks/app/useDesktopUpdate'
import { useI18n } from '@/i18n'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'
import type { FeedbackImageMediaType } from '@/runtime/account/cloudAccountModel'

import styles from '@/styles/components/account/FeedbackDialog.module.css'

const MaximumImages = 4
const MaximumImageBytes = 5 * 1_024 * 1_024
const MaximumTotalImageBytes = 15 * 1_024 * 1_024
const AcceptedImageTypes = new Set<FeedbackImageMediaType>([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
])

interface SelectedImage {
  readonly id: string
  readonly file: File
  readonly previewUrl: string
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
  const [message, setMessage] = useState('')
  const [images, setImages] = useState<SelectedImage[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)

  const releaseImages = (items: readonly SelectedImage[]): void => {
    items.forEach((image) => URL.revokeObjectURL(image.previewUrl))
  }
  const reset = (): void => {
    releaseImages(images)
    setMessage('')
    setImages([])
    setSubmitting(false)
    setSubmitted(false)
    setError(null)
  }
  const handleOpenChange = (nextOpen: boolean): void => {
    if (submitting) return
    onOpenChange(nextOpen)
    if (!nextOpen) reset()
  }
  const addImages = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (images.length + files.length > MaximumImages) {
      setError(t('account.feedbackTooManyImages', { count: MaximumImages }))
      return
    }
    if (
      files.some(
        (file) =>
          !AcceptedImageTypes.has(file.type as FeedbackImageMediaType) ||
          file.size === 0 ||
          file.size > MaximumImageBytes
      )
    ) {
      setError(t('account.feedbackInvalidImage'))
      return
    }
    if (
      images.reduce((sum, image) => sum + image.file.size, 0) +
        files.reduce((sum, file) => sum + file.size, 0) >
      MaximumTotalImageBytes
    ) {
      setError(t('account.feedbackImagesTooLarge'))
      return
    }
    setError(null)
    setImages((current) => [
      ...current,
      ...files.map((file) => ({
        id: crypto.randomUUID(),
        file,
        previewUrl: URL.createObjectURL(file),
      })),
    ])
  }
  const removeImage = (id: string): void => {
    setImages((current) => {
      const removed = current.find((image) => image.id === id)
      if (removed) URL.revokeObjectURL(removed.previewUrl)
      return current.filter((image) => image.id !== id)
    })
  }
  const submit = async (): Promise<void> => {
    const normalizedMessage = message.trim()
    if (!normalizedMessage) {
      setError(t('account.feedbackMessageRequired'))
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      await submitFeedback({
        message: normalizedMessage,
        images: await Promise.all(
          images.map(async ({ file }) => ({
            name: file.name,
            mediaType: file.type as FeedbackImageMediaType,
            bytes: new Uint8Array(await file.arrayBuffer()),
          }))
        ),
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
          <div className={styles.imageToolbar}>
            <div>
              <strong>
                {t('account.feedbackAddImages', { count: MaximumImages - images.length })}
              </strong>
              <span>{t('account.feedbackImageHint')}</span>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={submitting || images.length >= MaximumImages}
              onClick={() => fileInputRef.current?.click()}
            >
              <ImageSquareIcon size={16} />
              {t('account.feedbackAddImages', { count: MaximumImages - images.length })}
            </Button>
            <input
              ref={fileInputRef}
              hidden
              multiple
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={addImages}
            />
          </div>
          {images.length > 0 && (
            <div className={styles.imageGrid}>
              {images.map((image) => (
                <figure key={image.id}>
                  <img src={image.previewUrl} alt={image.file.name} />
                  <figcaption>{image.file.name}</figcaption>
                  <button
                    type="button"
                    aria-label={t('account.feedbackRemoveImage', { name: image.file.name })}
                    onClick={() => removeImage(image.id)}
                  >
                    <XIcon size={14} />
                  </button>
                </figure>
              ))}
            </div>
          )}
          {!!error && <p className={styles.error}>{error}</p>}
          <footer>
            <Button variant="outline" disabled={submitting} onClick={() => handleOpenChange(false)}>
              {t('common.close')}
            </Button>
            <Button disabled={submitting || !message.trim()} onClick={() => void submit()}>
              {!!submitting && <SpinnerGapIcon className={styles.spinner} size={16} />}
              {submitting ? t('account.feedbackSubmitting') : t('account.feedbackSubmit')}
            </Button>
          </footer>
        </div>
      )}
    </SettingsPanelDialog>
  )
}
