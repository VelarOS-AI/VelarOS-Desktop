import React, { memo, useEffect, useRef, useState } from 'react'
import {
  ArrowCounterClockwiseIcon,
  CaretLeftIcon,
  CaretRightIcon,
  MinusIcon,
  PlusIcon,
  XIcon,
} from '@phosphor-icons/react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style/style.utils'
import { Dialog, DialogClose, DialogOverlay, DialogPortal, DialogTitle } from '@/components/ui/overlays/Dialog'
import { IconButton } from '@/components/ui/buttons/IconButton'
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
const DEFAULT_SCALE = 1
const MIN_SCALE = 0.25
const MAX_SCALE = 3
const SCALE_STEP = 0.25
const DEFAULT_POSITION = { x: 0, y: 0 }

interface PreviewPosition {
  x: number
  y: number
}

interface DragState {
  pointerId: number
  lastX: number
  lastY: number
}

function getClampedIndex(index: number, length: number): number {
  return Math.min(Math.max(index, 0), Math.max(length - 1, 0))
}

function getClampedScale(scale: number): number {
  return Math.min(Math.max(scale, MIN_SCALE), MAX_SCALE)
}

export const ImagePreviewDialog = memo(
  ({ items, openIndex, onOpenIndexChange }: ImagePreviewDialogProps): React.ReactElement | null => {
    const { t } = useI18n()
    const [scale, setScale] = useState(DEFAULT_SCALE)
    const [position, setPosition] = useState<PreviewPosition>(DEFAULT_POSITION)
    const [isDragging, setIsDragging] = useState(false)
    const dragStateRef = useRef<DragState | null>(null)
    const isOpen = openIndex !== null && items.length > 0
    const currentIndex = getClampedIndex(openIndex ?? 0, items.length)
    const currentItem = items[currentIndex]
    const currentItemId = currentItem?.id ?? null
    const hasMultipleItems = items.length > 1
    const zoomLabel = `${Math.round(scale * 100)}%`

    function updateScale(delta: number): void {
      setScale((currentScale) => getClampedScale(currentScale + delta))
    }

    function handleImageWheel(event: React.WheelEvent<HTMLDivElement>): void {
      event.preventDefault()
      updateScale(event.deltaY < 0 ? SCALE_STEP : -SCALE_STEP)
    }

    function resetTransform(): void {
      setScale(DEFAULT_SCALE)
      setPosition(DEFAULT_POSITION)
    }

    function handleImagePointerDown(event: React.PointerEvent<HTMLDivElement>): void {
      if (event.button !== 0) {
        return
      }

      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      dragStateRef.current = {
        pointerId: event.pointerId,
        lastX: event.clientX,
        lastY: event.clientY,
      }
      setIsDragging(true)
    }

    function handleImagePointerMove(event: React.PointerEvent<HTMLDivElement>): void {
      const dragState = dragStateRef.current
      if (!dragState || dragState.pointerId !== event.pointerId) {
        return
      }

      event.preventDefault()
      const deltaX = event.clientX - dragState.lastX
      const deltaY = event.clientY - dragState.lastY

      dragStateRef.current = {
        ...dragState,
        lastX: event.clientX,
        lastY: event.clientY,
      }
      setPosition((currentPosition) => ({
        x: currentPosition.x + deltaX,
        y: currentPosition.y + deltaY,
      }))
    }

    function endImageDrag(event?: React.PointerEvent<HTMLDivElement>): void {
      const dragState = dragStateRef.current
      if (
        event &&
        dragState?.pointerId === event.pointerId &&
        event.currentTarget.hasPointerCapture(event.pointerId)
      ) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }

      dragStateRef.current = null
      setIsDragging(false)
    }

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
      if (!isOpen) {
        return
      }

      const handleKeyDown = (event: KeyboardEvent): void => {
        if (hasMultipleItems && event.key === 'ArrowLeft') {
          event.preventDefault()
          onOpenIndexChange((currentIndex - 1 + items.length) % items.length)
        }

        if (hasMultipleItems && event.key === 'ArrowRight') {
          event.preventDefault()
          onOpenIndexChange((currentIndex + 1) % items.length)
        }

        if (event.key === '+' || event.key === '=') {
          event.preventDefault()
          updateScale(SCALE_STEP)
        }

        if (event.key === '-') {
          event.preventDefault()
          updateScale(-SCALE_STEP)
        }

        if (event.key === '0') {
          event.preventDefault()
          resetTransform()
        }
      }

      window.addEventListener('keydown', handleKeyDown)
      return () => {
        window.removeEventListener('keydown', handleKeyDown)
      }
    }, [currentIndex, hasMultipleItems, isOpen, items.length, onOpenIndexChange])

    useEffect(() => {
      if (isOpen) {
        resetTransform()
      }
    }, [currentItemId, isOpen])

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
                <div
                  className={cx('imageStage', isDragging && 'imageStageDragging')}
                  style={{
                    transform: `translate3d(${position.x}px, ${position.y}px, 0)`,
                  }}
                  onPointerDown={handleImagePointerDown}
                  onPointerMove={handleImagePointerMove}
                  onPointerUp={endImageDrag}
                  onPointerCancel={endImageDrag}
                  onLostPointerCapture={() => endImageDrag()}
                  onWheel={handleImageWheel}
                >
                  <img
                    src={currentItem.src}
                    alt={currentItem.alt}
                    className={styles.image}
                    draggable={false}
                    style={{ transform: `scale(${scale})` }}
                  />
                </div>
              </div>
            </div>

            <div className={styles.toolbar}>
              <IconButton
                label={t('chat.imagePreviewZoomOut')}
                size="icon-sm"
                className={cx('toolbarButton', 'toolbarButtonFirst')}
                disabled={scale <= MIN_SCALE}
                onClick={() => updateScale(-SCALE_STEP)}
              >
                <MinusIcon size={16} weight="bold" />
              </IconButton>
              <span className={styles.zoomValue} aria-label={t('chat.imagePreviewZoomLevel')}>
                {zoomLabel}
              </span>
              <IconButton
                label={t('chat.imagePreviewZoomIn')}
                size="icon-sm"
                className={styles.toolbarButton}
                disabled={scale >= MAX_SCALE}
                onClick={() => updateScale(SCALE_STEP)}
              >
                <PlusIcon size={16} weight="bold" />
              </IconButton>
              <span className={styles.toolbarDivider} aria-hidden="true" />
              <IconButton
                label={t('chat.imagePreviewResetZoom')}
                size="icon-sm"
                className={cx('toolbarButton', 'toolbarButtonLast')}
                disabled={scale === DEFAULT_SCALE && position.x === 0 && position.y === 0}
                onClick={resetTransform}
              >
                <ArrowCounterClockwiseIcon size={16} />
              </IconButton>
            </div>
          </DialogPrimitive.Content>
        </DialogPortal>
      </Dialog>
    )
  }
)

ImagePreviewDialog.displayName = 'ImagePreviewDialog'
