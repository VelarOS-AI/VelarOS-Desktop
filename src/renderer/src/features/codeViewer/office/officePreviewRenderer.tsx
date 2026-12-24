/**
 * Office 文档（Word / Excel / PowerPoint）的内嵌预览。
 * 组件 lazy 加载：@file-viewer 重依赖留在独立 chunk，这份声明本身零重量。
 */
import { lazy } from 'react'

import { DesktopFeatureIds } from '@/features/features/featureAvailability'
import type { CodeViewerPreviewRenderer } from '../codeViewerPreviewRegistry'

import { matchesOfficeMediaType, OFFICE_PREVIEW_EXTENSIONS } from './officePreviewShared'

/** 与读取通道上限对齐（attachments AttachmentMaxBytes = 100MB）；超过走降级外开。 */
const OFFICE_PREVIEW_MAX_BYTES = 100 * 1024 * 1024

export const officePreviewRenderer: CodeViewerPreviewRenderer = {
  id: 'office',
  labelKey: 'codeViewer.officePreview',
  featureId: DesktopFeatureIds.office,
  extensions: Object.keys(OFFICE_PREVIEW_EXTENSIONS),
  matchesMediaType: matchesOfficeMediaType,
  maxBytes: OFFICE_PREVIEW_MAX_BYTES,
  component: lazy(async () => import('./OfficeFileViewer')),
}
