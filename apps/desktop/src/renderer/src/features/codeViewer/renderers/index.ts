/**
 * desktop 装配点：把内置预览拓展渲染器注册进查看器注册表。
 *
 * 查看器内核（registry / pane / types）不 import 本目录——注册发生在宿主 stage
 * 模块装配时（两个 workspace stage 模块顶层各调一次,注册表按 id 幂等）。
 * 未来 pdf / notebook 等预览器在此追加注册;其他宿主可不装或另装。
 */
import { CodeViewerPreviewRendererRegistry } from '../codeViewerPreviewRegistry'

import { officePreviewRenderer } from './officePreviewRenderer'

export function registerDesktopCodeViewerPreviewRenderers(): void {
  CodeViewerPreviewRendererRegistry.register(officePreviewRenderer)
}
