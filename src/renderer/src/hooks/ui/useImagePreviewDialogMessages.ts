import { useMemo } from 'react'

import type { ImagePreviewDialogMessages } from '@velaros/ui-foundation'

import { readMessage } from '@/i18n/core/i18n.shared'
import { useI18n } from '@/i18n/core/I18nProvider'

export function useImagePreviewDialogMessages(): ImagePreviewDialogMessages {
  const { t, locale } = useI18n()

  return useMemo(
    () => ({
      closeImagePreview: t('chat.closeImagePreview'),
      previousImage: t('chat.previousImage'),
      nextImage: t('chat.nextImage'),
      imagePreviewCounter: readMessage(locale, 'chat.imagePreviewCounter'),
      imagePreviewZoomOut: t('chat.imagePreviewZoomOut'),
      imagePreviewZoomIn: t('chat.imagePreviewZoomIn'),
      imagePreviewZoomLevel: t('chat.imagePreviewZoomLevel'),
      imagePreviewResetZoom: t('chat.imagePreviewResetZoom'),
    }),
    [locale, t]
  )
}
