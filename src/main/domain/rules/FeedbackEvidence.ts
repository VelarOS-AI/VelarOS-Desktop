import { basename, extname } from 'node:path'
import { crc32 } from 'node:zlib'

import type { CloudFeedbackSubmission } from '@velaros/ipc'
import JSZip from 'jszip'
import type { Entry, ZipFile } from 'yauzl'
import { fromBufferPromise } from 'yauzl'

import { isEmpty, stringifyPretty } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { userFacingError } from '@shared/UserFacingError'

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
// 脱敏报告占一个条目；输出只写文件路径，不为父目录增加条目。
const MaximumEvidenceFiles = FeedbackEvidencePackageLimits.maximumEntries - 1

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

/** 输入、脱敏正文和生成报告共用同一份展开预算。 */
function assertEvidenceExpansionBudget(expandedBytes: number): void {
  if (expandedBytes <= FeedbackEvidencePackageLimits.maximumExpandedBytes) return
  const maximumMB = FeedbackEvidencePackageLimits.maximumExpandedBytes / (1_024 * 1_024)
  throw userFacingError('VALIDATION', `证据包展开后的总大小不能超过 ${maximumMB} MB。`, {
    key: 'errors.feedback.expansionLimit',
    params: { maximumMB },
  })
}

function redactPattern(value: string, pattern: RegExp, replacement: string): RedactionResult {
  let count = 0
  const text = value.replace(pattern, () => {
    count += 1
    return replacement
  })
  return { text, count }
}

/** 保留字段名与引用格式，只替换凭据值；URL 查询参数由专属规则处理。 */
function redactCredentialValues(value: string): RedactionResult {
  let count = 0
  const text = value.replace(
    /((?<![\w?&])\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|cookie|password|passwd|secret|session[_-]?token)\b["']?\s*[:=]\s*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;{}[\]"']+)/giu,
    (_match, field: string, credential: string) => {
      count += 1
      const quote =
        credential.startsWith('"') || field.includes('"')
          ? '"'
          : credential.startsWith("'")
            ? "'"
            : ''
      return `${field}${quote}[REDACTED_CREDENTIAL]${quote}`
    }
  )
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
    [/\b(?:sk|pk|ghp|github_pat|xox[baprs]|ya29)[-_][A-Za-z0-9._-]{12,}\b/giu, '[REDACTED_TOKEN]'],
    [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu, '[REDACTED_EMAIL]'],
    [/\/Users\/[^/\s]+/gu, '/Users/[REDACTED_USER]'],
    [/\/(?:home|Users)\/[^/\s]+/gu, '/home/[REDACTED_USER]'],
    [/[A-Za-z]:\\Users\\[^\\\s]+/gu, 'C:\\Users\\[REDACTED_USER]'],
    [/(?<=:\/\/)[^\s/@:]+:[^\s/@]+@/gu, '[REDACTED_CREDENTIAL]@'],
    [
      /(?<=[?&](?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|token)=)[^&#\s]+/giu,
      '[REDACTED_SECRET]',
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
  const credentials = redactCredentialValues(text)
  return { text: credentials.text, count: count + credentials.count }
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

export async function createFeedbackEvidencePackage(
  entries: readonly FeedbackEvidenceTextEntry[],
  excludedFileCount = 0
): Promise<SanitizedFeedbackEvidencePackage> {
  const zip = new JSZip()
  const files: Array<{ path: string; sizeBytes: number }> = []
  let redactionCount = 0
  let expandedBytes = 0
  for (const entry of entries) {
    const path = normalizeEntryPath(entry.path)
    if (path === ReservedReportPath) continue
    if (files.length >= MaximumEvidenceFiles)
      throw userFacingError('VALIDATION', `证据包最多包含 ${MaximumEvidenceFiles} 个证据文件。`, {
        key: 'errors.feedback.fileLimit',
        params: { maximumFiles: MaximumEvidenceFiles },
      })
    const sanitized = sanitizeFeedbackSensitiveText(entry.content)
    const bytes = new TextEncoder().encode(sanitized.text)
    if (bytes.byteLength > FeedbackEvidencePackageLimits.maximumEntryBytes)
      throw new AppError('VALIDATION', `证据文件 ${path} 超过 5 MB。`)
    expandedBytes += bytes.byteLength
    assertEvidenceExpansionBudget(expandedBytes)
    redactionCount += sanitized.count
    zip.file(path, bytes, { binary: true, createFolders: false })
    files.push({ path, sizeBytes: bytes.byteLength })
  }

  if (isEmpty(files)) throw new AppError('VALIDATION', '证据包中没有可上传的文本文件。')
  const report: FeedbackEvidencePackageReport = {
    files,
    redactionCount,
    excludedFileCount,
  }
  const reportText = encodeRedactionReport(report)
  // 报告随证据一起经过读取入口，也必须计入相同的展开预算。
  assertEvidenceExpansionBudget(expandedBytes + Buffer.byteLength(reportText))
  zip.file(ReservedReportPath, reportText)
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

/** 仅打开已通过限额的文本；流的大小校验保证实际字节数与声明相符。 */
async function readArchiveText(archive: ZipFile, entry: Entry): Promise<string> {
  const stream = await archive.openReadStreamPromise(entry)
  const chunks: Uint8Array[] = []
  let checksum = 0
  for await (const chunk of stream) {
    checksum = crc32(chunk, checksum)
    chunks.push(chunk)
  }
  if (checksum !== entry.crc32)
    throw userFacingError('VALIDATION', `ZIP 内文件 ${entry.fileName} CRC 校验失败。`, {
      key: 'errors.feedback.checksumMismatch',
      params: { path: entry.fileName },
    })
  return TextDecoderUtf8.decode(Buffer.concat(chunks, entry.uncompressedSize))
}

/** 先核对全部条目的路径和限额，再解压支持的文本并重新打包。 */
export async function sanitizeFeedbackEvidencePackage(input: {
  readonly bytes: Uint8Array
}): Promise<SanitizedFeedbackEvidencePackage> {
  if (
    input.bytes.byteLength === 0 ||
    input.bytes.byteLength > FeedbackEvidencePackageLimits.maximumArchiveBytes
  )
    throw new AppError('VALIDATION', 'ZIP 证据包需要在 1 字节到 60 MB 之间。')

  const archive = await fromBufferPromise(
    Buffer.from(input.bytes.buffer, input.bytes.byteOffset, input.bytes.byteLength),
    { autoClose: false, validateEntrySizes: true, strictFileNames: true }
  ).catch((error: unknown) => {
    throw userFacingError(
      'VALIDATION',
      'ZIP 证据包损坏或无法读取。',
      {
        key: 'errors.feedback.archiveInvalid',
      },
      { cause: error }
    )
  })

  try {
    if (archive.entryCount > FeedbackEvidencePackageLimits.maximumEntries)
      throw new AppError(
        'VALIDATION',
        `ZIP 证据包最多包含 ${FeedbackEvidencePackageLimits.maximumEntries} 个条目。`
      )

    const textEntries: Array<{ entry: Entry; path: string }> = []
    let excludedFileCount = 0
    let declaredExpandedBytes = 0
    for await (const entry of archive.eachEntry()) {
      const path = normalizeEntryPath(entry.fileName)
      if (((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000)
        throw new AppError('VALIDATION', 'ZIP 证据包不能包含符号链接。')
      if (path.endsWith('/') || entry.externalFileAttributes & 0x10) continue
      if (entry.uncompressedSize > FeedbackEvidencePackageLimits.maximumEntryBytes)
        throw new AppError('VALIDATION', `ZIP 内文件 ${path} 解压后超过 5 MB。`)
      declaredExpandedBytes += entry.uncompressedSize
      assertEvidenceExpansionBudget(declaredExpandedBytes)

      if (!AllowedTextExtensions.has(extname(path).toLowerCase()) || path === ReservedReportPath) {
        excludedFileCount += 1
        continue
      }
      textEntries.push({ entry, path })
    }

    const entries: FeedbackEvidenceTextEntry[] = []
    for (const { entry, path } of textEntries) {
      const content = await readArchiveText(archive, entry)
      if (content.includes('\0')) {
        excludedFileCount += 1
        continue
      }
      entries.push({
        path: `evidence/${sanitizeOutputBaseName(path, entries.length + 1)}`,
        content,
      })
    }
    return await createFeedbackEvidencePackage(entries, excludedFileCount)
  } catch (error) {
    if (error instanceof AppError) throw error
    throw userFacingError(
      'VALIDATION',
      'ZIP 证据包包含不安全路径或损坏数据。',
      {
        key: 'errors.feedback.archiveInvalid',
      },
      { cause: error }
    )
  } finally {
    archive.close()
  }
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
