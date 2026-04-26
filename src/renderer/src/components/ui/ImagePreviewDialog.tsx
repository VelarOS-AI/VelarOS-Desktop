import React, { memo, useEffect } from 'react'
import { CaretLeftIcon, CaretRightIcon, XIcon } from '@phosphor-icons/react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style.utils'
import { Dialog, DialogClose, DialogOverlay, DialogPortal, DialogTitle } from './Dialog'
import { IconButton } from './IconButton'
import styles from '@/styles/ui/ImagePreviewDialog.module.css'

export interface ImagePreviewItem {
  id: string
  src: string
  alt: string
  title?: string
  description?: string
}

interface ImagePreviewDialogProps {
  items: ImagePreviewItem[]
  openIndex: number | null
  onOpenIndexChange: (index: number | null) => void
}

const cx = StyleUtils.bindCx(styles)

function getClampedIndex(index: number, length: number): number {
  return Math.min(Math.max(index, 0), Math.max(length - 1, 0))
}

export const ImagePreviewDialog = memo(
  ({ items, openIndex, onOpenIndexChange }: ImagePreviewDialogProps): React.ReactElement | null => {
    const { t } = useI18n()
    const isOpen = openIndex !== null && items.length > 0
    const currentIndex = getClampedIndex(openIndex ?? 0, items.length)
    const currentItem = items[currentIndex]
    const hasMultipleItems = items.length > 1

    useEffect(() => {
      if (openIndex === null) {
        return
      }

      if (!items.length) {
        onOpenIndexChange(null)
        return
      }

      const clampedIndex = getClampedIndex(openIndex, items.length)
      if (clampedIndex !== openIndex) {
        onOpenIndexChange(clampedIndex)
      }
    }, [items.length, onOpenIndexChange, openIndex])

    useEffect(() => {
      if (!isOpen || !hasMultipleItems) {
        return
      }

      const handleKeyDown = (event: KeyboardEvent): void => {
        if (event.key === 'ArrowLeft') {
          event.preventDefault()
          onOpenIndexChange((currentIndex - 1 + items.length) % items.length)
        }

        if (event.key === 'ArrowRight') {
          event.preventDefault()
          onOpenIndexChange((currentIndex + 1) % items.length)
        }
      }

      window.addEventListener('keydown', handleKeyDown)
      return () => {
        window.removeEventListener('keydown', handleKeyDown)
      }
    }, [currentIndex, hasMultipleItems, isOpen, items.length, onOpenIndexChange])

    if (!currentItem) {
      return null
    }

    const subtitle = [
      currentItem.description,
      hasMultipleItems
        ? t('chat.imagePreviewCounter', {
            current: currentIndex + 1,
            total: items.length,
          })
        : null,
    ]
      .filter(Boolean)
      .join(' · ')

    return (
      <Dialog
        open={isOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            onOpenIndexChange(null)
          }
        }}
      >
        <DialogPortal>
          <DialogOverlay className={styles.overlay} />
          <DialogPrimitive.Content
            className={styles.content}
            onOpenAutoFocus={(event) => event.preventDefault()}
          >
            <div className={styles.topBar}>
              <div className={styles.meta}>
                <DialogTitle className={styles.title}>
                  {currentItem.title || currentItem.alt}
                </DialogTitle>
                {!subtitle.isBlank && <p className={styles.subtitle}>{subtitle}</p>}
              </div>

              <DialogClose asChild>
                <IconButton
                  label={t('chat.closeImagePreview')}
                  size="icon-sm"
                  className={styles.closeButton}
                >
                  <XIcon size={18} weight="bold" />
                </IconButton>
              </DialogClose>
            </div>

            <div className={styles.viewport}>
              {hasMultipleItems && (
                <>
                  <IconButton
                    label={t('chat.previousImage')}
                    size="icon"
                    className={cx('navButton', 'navButtonLeft')}
                    onClick={() => {
                      onOpenIndexChange((currentIndex - 1 + items.length) % items.length)
                    }}
                  >
                    <CaretLeftIcon size={18} weight="bold" />
                  </IconButton>

                  <IconButton
                    label={t('chat.nextImage')}
                    size="icon"
                    className={cx('navButton', 'navButtonRight')}
                    onClick={() => {
                      onOpenIndexChange((currentIndex + 1) % items.length)
                    }}
                  >
                    <CaretRightIcon size={18} weight="bold" />
                  </IconButton>
                </>
              )}

              <div className={styles.imageFrame}>
                <img src={currentItem.src} alt={currentItem.alt} className={styles.image} />
              </div>
            </div>
          </DialogPrimitive.Content>
        </DialogPortal>
      </Dialog>
    )
  }
)

ImagePreviewDialog.displayName = 'ImagePreviewDialog'
