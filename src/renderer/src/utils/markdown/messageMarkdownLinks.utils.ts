export type MessageMarkdownHrefTarget =
  | { kind: 'web'; url: string }
  | { kind: 'external-protocol'; url: string }
  | { kind: 'workspace-file'; path: string }
  | { kind: 'passthrough'; href: string }

const WebLinkPattern = /^https?:\/\//i
const ExternalNonWebLinkPattern = /^(mailto:|tel:)/i
const FileUrlPattern = /^file:\/\//i
const VersionLikePattern = /^v?\d+(?:\.\d+)+(?:[-+][0-9A-Za-z.-]+)?$/u
const FileReferencePattern =
  /^(?!.*\s)(?!.*(?:&&|\|\||[;<>`]))(?:~[\\/]|\.{1,2}[\\/]|[A-Za-z]:[\\/]|[\\/])?[\w@.+~-]+(?:[\\/][\w@.+~-]+)*\.[A-Za-z0-9][A-Za-z0-9.-]{0,15}(?::\d+(?::\d+)?)?$/u

function stripFileReferenceLocation(value: string): string {
  return value.replace(/:\d+(?::\d+)?$/u, '')
}

function normalizeFileUrlPath(href: string): Nullable<string> {
  if (!FileUrlPattern.test(href)) return null

  return URL.canParse(href) ? new URL(href).pathname : href.replace(FileUrlPattern, '')
}

export function isMessageMarkdownFileReference(value: string): boolean {
  const trimmed = value.trim()
  if (
    trimmed.isBlank ||
    WebLinkPattern.test(trimmed) ||
    ExternalNonWebLinkPattern.test(trimmed) ||
    VersionLikePattern.test(stripFileReferenceLocation(trimmed)) ||
    /[(){}[\]]/u.test(trimmed) ||
    /(?:^|\s)(?:cd|node|npm|npx|pnpm|yarn|bun|python|python3|sh|bash|zsh|git)\s/u.test(trimmed)
  ) return false

  return FileReferencePattern.test(trimmed)
}

export function normalizeMessageMarkdownFileReference(value: string): Nullable<string> {
  const trimmed = value.trim()
  const fileUrlPath = normalizeFileUrlPath(trimmed)
  if (fileUrlPath) return stripFileReferenceLocation(fileUrlPath)

  if (!isMessageMarkdownFileReference(trimmed)) return null

  return stripFileReferenceLocation(trimmed)
}

export function resolveMessageMarkdownHrefTarget(href: string): MessageMarkdownHrefTarget {
  const link = href.trim()
  if (WebLinkPattern.test(link)) return { kind: 'web', url: link }

  if (ExternalNonWebLinkPattern.test(link)) return { kind: 'external-protocol', url: link }

  const filePath = normalizeMessageMarkdownFileReference(link)
  if (filePath) return { kind: 'workspace-file', path: filePath }

  return { kind: 'passthrough', href }
}
