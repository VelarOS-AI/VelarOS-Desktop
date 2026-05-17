import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

export type MarkdownBlockPresentation = 'code' | 'path' | 'plain'

const PlainTextLanguages = new Set([
  'text',
  'txt',
  'plain',
  'plaintext',
  'output',
  'console',
  'terminal',
  'shellsession',
])

const CodeLikeLinePatterns = [
  /^\s*(import|export|from|const|let|var|function|class|interface|type|enum)\b/,
  /^\s*(if|for|while|switch|case|return|try|catch|async|await)\b/,
  /^\s*(def|class|module|package|func|public|private|protected)\b/,
  /^\s*(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP)\b/i,
  /^\s*[{[\]}),;]/,
  /[{}();]$/,
  /=>|===|!==|==|!=|&&|\|\||::|:=/,
]

function normalizeLanguage(language?: LooseOptional<string>): Nullable<string> {
  const normalized = language?.trim().toLowerCase()
  return normalized || null
}

export function isPlainTextMarkdownLanguage(language?: LooseOptional<string>): boolean {
  const normalized = normalizeLanguage(language)
  return !!normalized && PlainTextLanguages.has(normalized)
}

export function isSinglePathLikeMarkdownBlock(code: string): boolean {
  const value = code.trim()

  if (!value || value.includes('\n') || /[\r\t]/.test(value)) {
    return false
  }

  if (/^(https?:|mailto:|tel:)/i.test(value)) {
    return false
  }

  const normalized = platformCompatibility.toPortablePathText(value)
  const hasPathPrefix = /^(~\/|\/|\.{1,2}\/|[A-Za-z]:\/)/.test(normalized)
  const hasPathSeparator = normalized.includes('/')
  const hasWhitespace = /\s/.test(value)
  const pathSegments = normalized.split('/').filter((value) => !!value)
  const fileName = pathSegments[pathSegments.length - 1] ?? normalized
  const hasFileExtension = /\.[A-Za-z0-9][A-Za-z0-9_-]{0,12}$/.test(fileName)

  return (hasPathPrefix || (hasPathSeparator && !hasWhitespace)) && hasFileExtension
}

function looksLikeUnlabeledCode(code: string): boolean {
  const lines = code
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)

  if (lines.length === 0) {
    return false
  }

  const codeLikeLineCount = lines.filter((line) =>
    CodeLikeLinePatterns.some((pattern) => pattern.test(line))
  ).length

  if (codeLikeLineCount >= 2) {
    return true
  }

  return lines.length === 1 && codeLikeLineCount === 1 && /[{}();=]/.test(lines[0])
}

export function getMarkdownBlockPresentation(input: {
  code: string
  language?: LooseOptional<string>
}): MarkdownBlockPresentation {
  if (isSinglePathLikeMarkdownBlock(input.code)) {
    return 'path'
  }

  const language = normalizeLanguage(input.language)

  if (language) {
    return isPlainTextMarkdownLanguage(language) ? 'plain' : 'code'
  }

  return looksLikeUnlabeledCode(input.code) ? 'code' : 'plain'
}
