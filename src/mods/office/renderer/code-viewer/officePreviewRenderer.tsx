/**
 * Office Mod 的预览注册器；Host 查看器只消费 renderer contribution，不识别具体格式。
 * 组件 lazy 加载:@file-viewer 重依赖留在独立 chunk,注册器本体零重量。
 */
import { lazy } from 'react'

import { defineCodeViewerPreviewRenderer } from '@/features/codeViewer/codeViewerPreviewRegistry'

import { matchesOfficeMediaType, OFFICE_PREVIEW_EXTENSIONS } from './officePreviewShared'

/** 与读取通道上限对齐(DesktopSpaceService MaxLocalAttachmentRestoreBytes = 100MB);超过走降级外开。 */
const OFFICE_PREVIEW_MAX_BYTES = 100 * 1024 * 1024

export const officePreviewRenderer = defineCodeViewerPreviewRenderer({
  id: 'office',
  extensions: Object.keys(OFFICE_PREVIEW_EXTENSIONS),
  matchesMediaType: matchesOfficeMediaType,
  maxBytes: OFFICE_PREVIEW_MAX_BYTES,
  component: lazy(async () => import('./OfficeFileViewer')),
})
