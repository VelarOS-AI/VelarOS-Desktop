/** 按扩展名推导文件图标/语义分类，供列表与预览使用。 */
export type FilePresentationKind =
  | 'archive'
  | 'audio'
  | 'code'
  | 'csv'
  | 'document'
  | 'html'
  | 'image'
  | 'markdown'
  | 'pdf'
  | 'presentation'
  | 'spreadsheet'
  | 'text'
  | 'video'
  | 'generic'

const ArchiveExtensions = new Set(['7z', 'bz2', 'gz', 'rar', 'tar', 'tgz', 'xz', 'zip'])
const AudioExtensions = new Set(['aac', 'aiff', 'flac', 'm4a', 'mp3', 'ogg', 'opus', 'wav'])
const CodeExtensions = new Set([
  'c',
  'cc',
  'cpp',
  'cs',
  'go',
  'java',
  'json',
  'jsx',
  'lua',
  'mjs',
  'php',
  'py',
  'rs',
  'scss',
  'sh',
  'sql',
  'swift',
  'toml',
  'ts',
  'tsx',
  'vue',
  'xml',
  'yaml',
  'yml',
])
const DocumentExtensions = new Set(['doc', 'docx', 'odt', 'rtf'])
const HtmlExtensions = new Set(['htm', 'html'])
const ImageExtensions = new Set(['avif', 'bmp', 'gif', 'jpeg', 'jpg', 'png', 'svg', 'webp'])
const MarkdownExtensions = new Set(['markdown', 'md', 'mdx'])
const PresentationExtensions = new Set(['key', 'odp', 'ppt', 'pptx'])
const SpreadsheetExtensions = new Set(['numbers', 'ods', 'xls', 'xlsx'])
const TextExtensions = new Set(['env', 'ini', 'log', 'text', 'txt'])
const VideoExtensions = new Set(['avi', 'm4v', 'mkv', 'mov', 'mp4', 'mpeg', 'mpg', 'webm', 'wmv'])

function splitPathSegments(pathText: string): string[] {
  return pathText.split(/[/\\]/u)
}

export function getFileExtension(fileName: string): string {
  const pathSegments = splitPathSegments(fileName)
  const normalizedName = pathSegments[pathSegments.length - 1] ?? ''
  const dotIndex = normalizedName.lastIndexOf('.')

  if (dotIndex <= 0 || dotIndex === normalizedName.length - 1) {
    return ''
  }

  return normalizedName.slice(dotIndex + 1).toLowerCase()
}

export function getFilePresentationKind(input: {
  fileName?: LooseOptional<string>
  mediaType?: LooseOptional<string>
}): FilePresentationKind {
  const mediaType = input.mediaType?.trim().toLowerCase() ?? ''
  const extension = getFileExtension(input.fileName ?? '')

  if (mediaType.startsWith('image/')) return 'image'
  if (mediaType.startsWith('video/')) return 'video'
  if (mediaType.startsWith('audio/')) return 'audio'
  if (mediaType === 'application/pdf') return 'pdf'
  if (mediaType.includes('spreadsheet') || mediaType.includes('excel')) return 'spreadsheet'
  if (mediaType.includes('presentation') || mediaType.includes('powerpoint')) return 'presentation'
  if (mediaType.includes('wordprocessing') || mediaType.includes('msword')) return 'document'

  if (!extension) return 'generic'
  if (ImageExtensions.has(extension)) return 'image'
  if (VideoExtensions.has(extension)) return 'video'
  if (AudioExtensions.has(extension)) return 'audio'
  if (ArchiveExtensions.has(extension)) return 'archive'
  if (extension === 'pdf') return 'pdf'
  if (SpreadsheetExtensions.has(extension) || extension === 'csv') {
    return extension === 'csv' ? 'csv' : 'spreadsheet'
  }
  if (PresentationExtensions.has(extension)) return 'presentation'
  if (DocumentExtensions.has(extension)) return 'document'
  if (MarkdownExtensions.has(extension)) return 'markdown'
  if (HtmlExtensions.has(extension)) return 'html'
  if (TextExtensions.has(extension)) return 'text'
  if (CodeExtensions.has(extension) || mediaType.includes('json') || mediaType.includes('xml')) {
    return 'code'
  }

  return 'generic'
}

export function getFilePresentationColor(input: {
  fileName?: LooseOptional<string>
  mediaType?: LooseOptional<string>
}): string {
  switch (getFilePresentationKind(input)) {
    case 'archive':
      return '#a16207'
    case 'audio':
      return '#c2410c'
    case 'code':
    case 'html':
    case 'markdown':
      return '#7c3aed'
    case 'csv':
    case 'spreadsheet':
      return '#15803d'
    case 'document':
      return '#2563eb'
    case 'image':
      return '#0f766e'
    case 'pdf':
      return '#dc2626'
    case 'presentation':
      return '#d97706'
    case 'video':
      return '#c026d3'
    case 'text':
      return '#3f5f97'
    case 'generic':
    default:
      return '#3f5f97'
  }
}
