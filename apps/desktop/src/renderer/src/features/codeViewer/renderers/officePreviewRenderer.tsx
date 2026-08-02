/**
 * office 预览注册器——查看器预览拓展面的第一个注册渲染器（desktop 装配点注册,见 ./index.ts）。
 * 组件 lazy 加载:@file-viewer 重依赖留在独立 chunk,注册器本体零重量。
 */
import { lazy } from 'react'

import { defineCodeViewerPreviewRenderer } from '../codeViewerPreviewRegistry'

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
