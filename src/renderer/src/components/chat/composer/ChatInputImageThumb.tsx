import React, { useEffect, useState } from 'react'
import { ImageIcon, XIcon } from '@phosphor-icons/react'
import { IconButton } from '@/components/ui'
import styles from '@/styles/components/chat/composer/ChatInput.module.css'

// ─── ChatInputImageThumb ──────────────────────────────────────────────────────

function ChatInputImageThumb({
  file,
  previewLabel,
  onPreview,
  onRemove,
  disabled,
  removeLabel,
}: {
  file: File
  previewLabel: string
  onPreview: () => void
  onRemove: () => void
  disabled?: boolean
  removeLabel: string
}): React.ReactElement {
  const [previewUrl, setPreviewUrl] = useState<string>()

  useEffect(() => {
    const nextPreviewUrl = URL.createObjectURL(file)
    setPreviewUrl(nextPreviewUrl)

    return () => {
      URL.revokeObjectURL(nextPreviewUrl)
    }
  }, [file])

  if (!previewUrl) {
    return (
      <div className={styles.imageThumbPlaceholder}>
        <ImageIcon size={16} className={styles.fileChipName} />
        <IconButton
          label={removeLabel}
          size="icon-sm"
          onClick={onRemove}
          disabled={disabled}
          className={styles.fileRemoveBtn}
        >
          <XIcon size={10} />
        </IconButton>
      </div>
    )
  }

  return (
    <div className={styles.imageThumb}>
      <button
        type="button"
        className={styles.imageThumbPreview}
        onClick={onPreview}
        aria-label={previewLabel}
      >
        <img src={previewUrl} alt="" className={styles.imageThumbImg} />
      </button>
      <IconButton
        label={removeLabel}
        size="icon-sm"
        onClick={onRemove}
        disabled={disabled}
        className={styles.fileRemoveBtn}
      >
        <XIcon size={10} />
      </IconButton>
    </div>
  )
}

export { ChatInputImageThumb }
