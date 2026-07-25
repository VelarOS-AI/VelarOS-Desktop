/**
 * office 预览的纯判定逻辑（考古自旧 @velaros-ai/workbench lightEditorModel,片2 撤销修正5 改嫁回来）。
 * 拆独立文件是为了让 registration / lazy 视图 / 构造级探针三方共享,且不拖 React 与重依赖。
 */
export type OfficePreviewKind = 'docx' | 'pptx' | 'xlsx'

export const OFFICE_PREVIEW_EXTENSIONS: Readonly<Record<string, OfficePreviewKind>> = {
  docx: 'docx',
  pptx: 'pptx',
  xlsx: 'xlsx',
}

/** 扩展名首选、OOXML mediaType 兜底（与旧 workbench 判定语义一致）。 */
export function resolveOfficePreviewKind(
  path: string,
  mediaType = ''
): Nullable<OfficePreviewKind> {
  const name = path.replace(/\\/g, '/').split('/').pop() ?? ''
  const extension = name.includes('.') ? (name.split('.').at(-1)?.toLowerCase() ?? '') : ''
  const extensionKind = OFFICE_PREVIEW_EXTENSIONS[extension]
  if (extensionKind) return extensionKind

  const normalizedMediaType = mediaType.toLowerCase()
  if (normalizedMediaType.includes('wordprocessingml')) return 'docx'
  if (normalizedMediaType.includes('spreadsheetml')) return 'xlsx'
  if (normalizedMediaType.includes('presentationml')) return 'pptx'

  return null
}

export function matchesOfficeMediaType(mediaType: string): boolean {
  return (
    mediaType.includes('wordprocessingml') ||
    mediaType.includes('spreadsheetml') ||
    mediaType.includes('presentationml')
  )
}
