import { basename, extname } from 'node:path'

import type { CloudFeedbackSubmission } from '@velaros/ipc'
import JSZip, { type JSZipObject } from 'jszip'

import { isEmpty, isNumber, isObject, isString, stringifyPretty } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type {
  FeedbackEvidencePackageReport,
  FeedbackEvidenceTextEntry,
  RedactionResult,
  SanitizedFeedbackEvidencePackage,
} from '../types/FeedbackTypes'

const FeedbackEvidencePackageLimits = Object.freeze({
  maximumArchiveBytes: 60 * 1_024 * 1_024,
  maximumEntries: 100,
  maximumEntryBytes: 5 * 1_024 * 1_024,
  maximumExpandedBytes: 25 * 1_024 * 1_024,
})

const AllowedTextExtensions = new Set([
  '.csv',
  '.json',
  '.jsonl',
  '.log',
  '.md',
  '.toml',
  '.tsv',
  '.txt',
  '.xml',
  '.yaml',
  '.yml',
])
const ReservedReportPath = 'redaction-report.json'
const TextDecoderUtf8 = new TextDecoder('utf-8', { fatal: false })

function redactPattern(value: string, pattern: RegExp, replacement: string): RedactionResult {
  let count = 0
  const text = value.replace(pattern, () => {
    count += 1
    return replacement
  })
  return { text, count }
}

/**
 * 对用户描述和文本证据使用同一套本机脱敏规则。
 *
 * 规则刻意偏保守：反馈证据允许少一些定位信息，也不能把凭据、账号标识或用户主目录上传。
 */
export function sanitizeFeedbackSensitiveText(input: string): RedactionResult {
  const rules: ReadonlyArray<readonly [RegExp, string]> = [
    [
      /-----BEGIN(?: [A-Z0-9]+)? PRIVATE KEY-----[\s\S]*?-----END(?: [A-Z0-9]+)? PRIVATE KEY-----/giu,
      '[REDACTED_PRIVATE_KEY]',
    ],
    [/\bBearer\s+[A-Za-z0-9._~+/-]+=*/giu, 'Bearer [REDACTED_TOKEN]'],
    [
      /\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|cookie|password|passwd|secret|session[_-]?token)\b\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/giu,
      '[REDACTED_CREDENTIAL]',
    ],
    [/\b(?:sk|pk|ghp|github_pat|xox[baprs]|ya29)[-_][A-Za-z0-9._-]{12,}\b/giu, '[REDACTED_TOKEN]'],
    [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu, '[REDACTED_EMAIL]'],
    [/\/Users\/[^/\s]+/gu, '/Users/[REDACTED_USER]'],
    [/\/(?:home|Users)\/[^/\s]+/gu, '/home/[REDACTED_USER]'],
    [/[A-Za-z]:\\Users\\[^\\\s]+/gu, 'C:\\Users\\[REDACTED_USER]'],
    [/(?<=:\/\/)[^\s/@:]+:[^\s/@]+@/gu, '[REDACTED_CREDENTIAL]@'],
    [
      /([?&](?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|token)=)[^&#\s]+/giu,
      '$1[REDACTED_SECRET]',
    ],
    [/\b(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\b/gu, '[REDACTED_IP]'],
    [/\b[A-Za-z0-9_+/-]{40,}={0,2}\b/gu, '[REDACTED_LONG_TOKEN]'],
  ]

  let text = input
  let count = 0
  for (const [pattern, replacement] of rules) {
    const redacted = redactPattern(text, pattern, replacement)
    text = redacted.text
    count += redacted.count
  }
  return { text, count }
}

function normalizeEntryPath(path: string): string {
  const normalized = path.normalize('NFC').replaceAll('\\', '/').replace(/^\.\//u, '')
  if (
    !normalized ||
    normalized.startsWith('/') ||
    normalized.includes('\0') ||
    normalized.split('/').includes('..')
  )
    throw new AppError('VALIDATION', 'ZIP 包含不安全的文件路径。')
  return normalized
}

function isSymbolicLink(entry: JSZipObject): boolean {
  const permissions = entry.unixPermissions
  const numericPermissions = isNumber(permissions)
    ? permissions
    : isString(permissions)
      ? Number.parseInt(permissions, 8)
      : 0
  return (numericPermissions & 0o170000) === 0o120000
}

function hasUnsafeOriginalPath(entry: JSZipObject): boolean {
  const unsafeOriginalName = (entry as JSZipObject & { readonly unsafeOriginalName?: string })
    .unsafeOriginalName
  return !!unsafeOriginalName && unsafeOriginalName !== entry.name
}

function readDeclaredEntryBytes(entry: JSZipObject): number {
  const data = Reflect.get(entry, '_data')
  const size = isObject(data) ? Reflect.get(data, 'uncompressedSize') : undefined
  if (!isNumber(size) || !Number.isSafeInteger(size) || size < 0)
    throw new AppError('VALIDATION', '无法确认 ZIP 文件的解压大小。')
  return size
}

function sanitizeOutputBaseName(path: string, index: number): string {
  const extension = extname(path).toLowerCase()
  const rawStem = basename(path, extname(path))
  const redactedStem = sanitizeFeedbackSensitiveText(rawStem)
    .text.replaceAll(/[^\p{L}\p{N}._-]+/gu, '-')
    .replaceAll(/^-+|-+$/gu, '')
    .slice(0, 80)
  const stem = redactedStem || 'evidence'
  return `${String(index).padStart(3, '0')}-${stem}${extension}`
}

function encodeRedactionReport(report: FeedbackEvidencePackageReport): string {
  return `${stringifyPretty({
    schemaVersion: 1,
    policy:
      'VelarOS keeps supported text evidence only and removes common credentials, account identifiers, IP addresses, and user-home path segments before upload.',
    ...report,
  })}\n`
}

async function generatePackage(
  entries: readonly FeedbackEvidenceTextEntry[],
  excludedFileCount: number
): Promise<SanitizedFeedbackEvidencePackage> {
  if (isEmpty(entries)) throw new AppError('VALIDATION', '证据包中没有可上传的文本文件。')
  if (entries.length > FeedbackEvidencePackageLimits.maximumEntries)
    throw new AppError(
      'VALIDATION',
      `证据包最多包含 ${FeedbackEvidencePackageLimits.maximumEntries} 个文件。`
    )

  const zip = new JSZip()
  const files: Array<{ path: string; sizeBytes: number }> = []
  let redactionCount = 0
  let expandedBytes = 0
  for (const entry of entries) {
    const path = normalizeEntryPath(entry.path)
    if (path === ReservedReportPath) continue
    const sanitized = sanitizeFeedbackSensitiveText(entry.content)
    const bytes = new TextEncoder().encode(sanitized.text)
    if (bytes.byteLength > FeedbackEvidencePackageLimits.maximumEntryBytes)
      throw new AppError('VALIDATION', `证据文件 ${path} 超过 5 MB。`)
    expandedBytes += bytes.byteLength
    if (expandedBytes > FeedbackEvidencePackageLimits.maximumExpandedBytes)
      throw new AppError('VALIDATION', '证据文件解压后的总大小不能超过 25 MB。')
    redactionCount += sanitized.count
    zip.file(path, bytes, { binary: true })
    files.push({ path, sizeBytes: bytes.byteLength })
  }

  const report: FeedbackEvidencePackageReport = {
    files,
    redactionCount,
    excludedFileCount,
  }
  zip.file(ReservedReportPath, encodeRedactionReport(report))
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
  if (bytes.byteLength > FeedbackEvidencePackageLimits.maximumArchiveBytes)
    throw new AppError('VALIDATION', '脱敏后的证据包不能超过 60 MB。')
  return {
    name: 'velaros-feedback-evidence.zip',
    mediaType: 'application/zip',
    bytes,
    report,
  }
}

export async function createFeedbackEvidencePackage(
  entries: readonly FeedbackEvidenceTextEntry[]
): Promise<SanitizedFeedbackEvidencePackage> {
  return generatePackage(entries, 0)
}

/** 读取用户选择的 ZIP、丢弃不可安全脱敏的二进制内容，并重新打包为上传包。 */
export async function sanitizeFeedbackEvidencePackage(input: {
  readonly bytes: Uint8Array
}): Promise<SanitizedFeedbackEvidencePackage> {
  if (
    input.bytes.byteLength === 0 ||
    input.bytes.byteLength > FeedbackEvidencePackageLimits.maximumArchiveBytes
  )
    throw new AppError('VALIDATION', 'ZIP 证据包需要在 1 字节到 60 MB 之间。')

  let archive: JSZip
  try {
    archive = await JSZip.loadAsync(input.bytes, { checkCRC32: true, createFolders: false })
  } catch (error) {
    throw new AppError('VALIDATION', 'ZIP 证据包损坏或无法读取。', error)
  }

  const archiveEntries = Object.values(archive.files)
  if (archiveEntries.length > FeedbackEvidencePackageLimits.maximumEntries)
    throw new AppError(
      'VALIDATION',
      `ZIP 证据包最多包含 ${FeedbackEvidencePackageLimits.maximumEntries} 个条目。`
    )

  const entries: FeedbackEvidenceTextEntry[] = []
  let excludedFileCount = 0
  let declaredExpandedBytes = 0
  for (const archiveEntry of archiveEntries) {
    const path = normalizeEntryPath(archiveEntry.name)
    if (hasUnsafeOriginalPath(archiveEntry))
      throw new AppError('VALIDATION', 'ZIP 证据包包含目录穿越路径。')
    if (isSymbolicLink(archiveEntry))
      throw new AppError('VALIDATION', 'ZIP 证据包不能包含符号链接。')
    if (archiveEntry.dir) continue
    const declaredBytes = readDeclaredEntryBytes(archiveEntry)
    if (declaredBytes > FeedbackEvidencePackageLimits.maximumEntryBytes)
      throw new AppError('VALIDATION', `ZIP 内文件 ${path} 解压后超过 5 MB。`)
    declaredExpandedBytes += declaredBytes
    if (declaredExpandedBytes > FeedbackEvidencePackageLimits.maximumExpandedBytes)
      throw new AppError('VALIDATION', 'ZIP 内文件解压后的总大小不能超过 25 MB。')

    const extension = extname(path).toLowerCase()
    if (!AllowedTextExtensions.has(extension) || path === ReservedReportPath) {
      excludedFileCount += 1
      continue
    }
    const bytes = await archiveEntry.async('uint8array')
    const content = TextDecoderUtf8.decode(bytes)
    if (content.includes('\0')) {
      excludedFileCount += 1
      continue
    }
    entries.push({
      path: `evidence/${sanitizeOutputBaseName(path, entries.length + 1)}`,
      content,
    })
  }
  return generatePackage(entries, excludedFileCount)
}

/** 在上传前统一清洗用户描述与附件，生成 Cloud 接受的表单。 */
export async function prepareFeedbackSubmission(input: CloudFeedbackSubmission): Promise<FormData> {
  const message = sanitizeFeedbackSensitiveText(input.message).text.trim()
  if (!message) throw new AppError('VALIDATION', '反馈内容不能为空。')
  const evidencePackage = await sanitizeFeedbackEvidencePackage(input.evidencePackage)
  const form = new FormData()
  form.set('message', message)
  form.set('appVersion', input.appVersion)
  form.set('platform', input.platform)
  const evidenceBytes = new Uint8Array(evidencePackage.bytes.byteLength)
  evidenceBytes.set(evidencePackage.bytes)
  form.set(
    'evidencePackage',
    new Blob([evidenceBytes], { type: evidencePackage.mediaType }),
    evidencePackage.name
  )

  return form
}
