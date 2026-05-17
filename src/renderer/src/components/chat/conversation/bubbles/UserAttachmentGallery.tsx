import type { ReactElement } from 'react'

import { Button, FileTypeIcon, Text } from '@velaros/ui-foundation'

import type { ChatAttachmentMeta, SerializedImageAttachment } from '@shared/types'
import {
  buildImageAttachmentSrc,
  formatAttachmentSize,
} from '@components/chat/conversation/models/messageBubbleRenderModel'

import styles from '@/styles/components/chat/conversation/bubbles/MessageBubble.module.css'

export function UserAttachmentGallery({
  attachments,
  imageAttachments,
  previewLabel,
  onPreviewImage,
}: {
  attachments: ChatAttachmentMeta[]
  imageAttachments: SerializedImageAttachment[]
  previewLabel: string
  onPreviewImage: (index: number) => void
}): Nullable<ReactElement> {
  if (!attachments.length) {
    return null
  }

  const imageAttachmentMap = new Map(
    imageAttachments.map((attachment) => [attachment.id, attachment])
  )
  const previewImages = attachments.flatMap((attachment) => {
    if (attachment.kind !== 'image') {
      return []
    }

    const imageAttachment = imageAttachmentMap.get(attachment.id)
    return imageAttachment ? [{ attachment, imageAttachment }] : []
  })
  const fileLikeAttachments = attachments.filter(
    (attachment) => attachment.kind === 'file' || !imageAttachmentMap.has(attachment.id)
  )

  return (
    <div className={styles.userAttachmentStack}>
      {!!previewImages.length && (
        <div className={styles.userAttachmentGrid}>
          {previewImages.map(({ attachment, imageAttachment }, imageIndex) => {
            const src = buildImageAttachmentSrc(imageAttachment)

            return (
                <Button
                variant="ghost"
                size="block"
                key={attachment.id}
                className={styles.userImageCard}
                onClick={() => onPreviewImage(imageIndex)}
                aria-label={previewLabel}
              >
                <img
                  src={src}
                  alt={attachment.name}
                  className={styles.userImagePreview}
                  loading="lazy"
                />
                <div className={styles.userImageMeta}>
                  <Text className={styles.userImageName} title={attachment.name}>
                    {attachment.name}
                  </Text>
                  <Text className={styles.userImageSize}>{formatAttachmentSize(attachment.size)}</Text>
                </div>
              </Button>
            )
          })}
        </div>
      )}

      {!!fileLikeAttachments.length && (
        <div className={styles.userFileList}>
          {fileLikeAttachments.map((attachment) => (
            <div key={attachment.id} className={styles.userFileChip}>
              <FileTypeIcon
                fileName={attachment.name}
                mediaType={attachment.mediaType}
                size={14}
                className={styles.userFileIcon}
              />
              <div className={styles.userFileMeta}>
                <div className={styles.userFileName} title={attachment.name}>
                  {attachment.name}
                </div>
                <div className={styles.userFileSize}>{formatAttachmentSize(attachment.size)}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
