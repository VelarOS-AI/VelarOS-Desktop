import { useEffect, useRef, useState, type ChangeEvent, type ReactElement } from 'react'
import { CheckCircleIcon, ImageIcon, TrashIcon } from '@phosphor-icons/react'

import { useI18n } from '@/i18n'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'
import type { FeedbackImageMediaType } from '@/runtime/account/cloudAccountModel'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Textarea } from '@velaros/ui/primitives/forms/Textarea'
import { SettingsPanelDialog } from '@velaros/ui/primitives/overlays/SettingsPanelDialog'

import styles from '@/styles/components/shell/FeedbackDialog.module.css'

const MaxImages = 4
const MaxImageBytes = 5 * 1024 * 1024
const MaxTotalImageBytes = 15 * 1024 * 1024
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
  const inputRef = useRef<HTMLInputElement>(null)
  const imagesRef = useRef<SelectedImage[]>([])
  const [message, setMessage] = useState('')
  const [images, setImages] = useState<SelectedImage[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)

  useEffect(() => {
    imagesRef.current = images
  }, [images])

  useEffect(
    () => () => {
      imagesRef.current.forEach((image) => URL.revokeObjectURL(image.previewUrl))
    },
    []
  )

  const reset = (): void => {
    images.forEach((image) => URL.revokeObjectURL(image.previewUrl))
    setMessage('')
    setImages([])
    setSubmitted(false)
    setError(null)
  }

  const handleOpenChange = (nextOpen: boolean): void => {
    if (submitting) return
    onOpenChange(nextOpen)
    if (!nextOpen) reset()
  }

  const handleFiles = (event: ChangeEvent<HTMLInputElement>): void => {
    const selected = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (selected.isEmpty) return

    const available = MaxImages - images.length
    if (selected.length > available) {
      setError(t('account.feedbackTooManyImages', { count: MaxImages }))
      return
    }

    if (
      selected.some(
        (file) =>
          !AcceptedImageTypes.has(file.type as FeedbackImageMediaType) || file.size > MaxImageBytes
      )
    ) {
      setError(t('account.feedbackInvalidImage'))
      return
    }

    const totalBytes = [...images.map((image) => image.file), ...selected].reduce(
      (sum, file) => sum + file.size,
      0
    )
    if (totalBytes > MaxTotalImageBytes) {
      setError(t('account.feedbackImagesTooLarge'))
      return
    }

    setError(null)
    setImages((current) => [
      ...current,
      ...selected.map((file) => ({
        id: `${file.name}-${file.size}-${file.lastModified}-${crypto.randomUUID()}`,
        file,
        previewUrl: URL.createObjectURL(file),
      })),
    ])
  }

  const removeImage = (id: string): void => {
    setImages((current) => {
      const target = current.find((image) => image.id === id)
      if (target) URL.revokeObjectURL(target.previewUrl)
      return current.filter((image) => image.id !== id)
    })
  }

  const send = async (): Promise<void> => {
    const trimmed = message.trim()
    if (!trimmed) {
      setError(t('account.feedbackMessageRequired'))
      return
    }

    setSubmitting(true)
    setError(null)
    try {
      await submitFeedback({
        message: trimmed,
        images: await Promise.all(
          images.map(async ({ file }) => ({
            name: file.name,
            mediaType: file.type as FeedbackImageMediaType,
            bytes: new Uint8Array(await file.arrayBuffer()),
          }))
        ),
        platform: navigator.platform || navigator.userAgent,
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
      description={submitted ? undefined : t('account.feedbackDescription')}
      size="lg"
      chroming="soft"
      bodyClassName={styles.body}
      footer={
        submitted ? (
          <Button size="sm" onClick={() => handleOpenChange(false)}>
            {t('common.close')}
          </Button>
        ) : (
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={() => handleOpenChange(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button size="sm" disabled={submitting || !message.trim()} onClick={() => void send()}>
              {submitting ? t('account.feedbackSubmitting') : t('account.feedbackSubmit')}
            </Button>
          </>
        )
      }
    >
      {submitted ? (
        <div className={styles.success}>
          <CheckCircleIcon size={34} weight="duotone" />
          <strong>{t('account.feedbackSuccessTitle')}</strong>
          <span>{t('account.feedbackSuccessDescription')}</span>
        </div>
      ) : (
        <div className={styles.form}>
          <Textarea
            rows={7}
            maxLength={10_000}
            value={message}
            placeholder={t('account.feedbackPlaceholder')}
            aria-label={t('account.feedbackTitle')}
            disabled={submitting}
            onChange={(event) => setMessage(event.target.value)}
          />
          <div className={styles.formMeta}>
            <span>{t('account.feedbackImageHint')}</span>
            <span>{message.length.toLocaleString()} / 10,000</span>
          </div>

          {!!images.length && (
            <div className={styles.imageGrid}>
              {images.map((image) => (
                <figure key={image.id} className={styles.imageCard}>
                  <img src={image.previewUrl} alt={image.file.name} />
                  <button
                    type="button"
                    aria-label={t('account.feedbackRemoveImage', { name: image.file.name })}
                    disabled={submitting}
                    onClick={() => removeImage(image.id)}
                  >
                    <TrashIcon size={15} />
                  </button>
                </figure>
              ))}
            </div>
          )}

          <input
            ref={inputRef}
            className={styles.fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            onChange={handleFiles}
          />
          <Button
            variant="outline"
            size="sm"
            className={styles.addImage}
            disabled={submitting || images.length >= MaxImages}
            onClick={() => inputRef.current?.click()}
          >
            <ImageIcon size={16} />
            {t('account.feedbackAddImages', { count: MaxImages - images.length })}
          </Button>

          {!!error && <p className={styles.error}>{error}</p>}
        </div>
      )}
    </SettingsPanelDialog>
  )
}
