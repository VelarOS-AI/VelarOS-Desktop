import assert from 'node:assert/strict'
import { test } from 'node:test'

import JSZip from 'jszip'

import { readUserFacingErrorMessage } from '@shared/UserFacingError'
import {
  createFeedbackEvidencePackage,
  sanitizeFeedbackEvidencePackage,
  sanitizeFeedbackSensitiveText,
} from '@main/domain/rules/FeedbackEvidence'

/** 修改测试 ZIP 的公开头字段，构造声明与压缩正文矛盾的归档。 */
function entryOffsets(
  bytes: Buffer,
  name: string
): { central: number; local: number; data: number } {
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  assert.notEqual(end, -1)
  let central = bytes.readUInt32LE(end + 16)
  const directoryEnd = central + bytes.readUInt32LE(end + 12)
  while (central < directoryEnd) {
    assert.equal(bytes.readUInt32LE(central), 0x02014b50)
    const nameLength = bytes.readUInt16LE(central + 28)
    if (bytes.toString('utf8', central + 46, central + 46 + nameLength) === name) {
      const local = bytes.readUInt32LE(central + 42)
      return {
        central,
        local,
        data: local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28),
      }
    }
    central += 46 + nameLength + bytes.readUInt16LE(central + 30) + bytes.readUInt16LE(central + 32)
  }
  assert.fail(`ZIP fixture entry not found: ${name}`)
}

function declareEntryBytes(bytes: Buffer, name: string, size: number): number {
  const offsets = entryOffsets(bytes, name)
  bytes.writeUInt32LE(size, offsets.central + 24)
  bytes.writeUInt32LE(size, offsets.local + 22)
  return offsets.data
}

void test('URL token redaction preserves query structure and reports each replacement', () => {
  assert.deepEqual(
    sanitizeFeedbackSensitiveText('https://example.test/api?keep=yes&token=first#details'),
    {
      text: 'https://example.test/api?keep=yes&token=[REDACTED_SECRET]#details',
      count: 1,
    }
  )
  assert.deepEqual(sanitizeFeedbackSensitiveText('https://example.test/?token=one&token=two'), {
    text: 'https://example.test/?token=[REDACTED_SECRET]&token=[REDACTED_SECRET]',
    count: 2,
  })
})

void test('feedback ZIP keeps text only and redacts credentials before upload', async () => {
  const source = new JSZip()
  source.file(
    'logs/main.log',
    'email=user@example.com\nAuthorization: Bearer secret-token-value\npath=/Users/alice/project'
  )
  source.file('screenshots/private.png', new Uint8Array([137, 80, 78, 71]))

  const sanitized = await sanitizeFeedbackEvidencePackage({
    bytes: await source.generateAsync({ type: 'uint8array' }),
  })
  const archive = await JSZip.loadAsync(sanitized.bytes)
  const names = Object.keys(archive.files)
  assert.equal(
    names.some((name) => name.endsWith('.png')),
    false
  )
  assert.equal(names.includes('redaction-report.json'), true)
  const logName = names.find((name) => name.endsWith('main.log'))
  assert.ok(logName)
  const log = await archive.file(logName)!.async('string')
  assert.doesNotMatch(log, /user@example\.com|secret-token-value|\/Users\/alice/u)
  assert.match(log, /\[REDACTED/u)
  assert.equal(sanitized.report.excludedFileCount, 1)
})

void test('feedback ZIP redacts short JSON credentials while preserving fields and URL structure', async () => {
  const source = new JSZip()
    .file(
      'settings.json',
      JSON.stringify({
        apiKey: 'short-key',
        accessToken: 'short-access',
        password: 'quoted-"secret',
        nested: { secret: 'nested-value' },
        attempts: 3,
        note: 'ordinary text',
        url: 'https://example.test/api?keep=yes&api_key=short-query#details',
      })
    )
    .file('main.log', "api_key=short-log; password='short-password'; ordinary=value")
  const sanitized = await sanitizeFeedbackEvidencePackage({
    bytes: await source.generateAsync({ type: 'uint8array' }),
  })
  const archive = await JSZip.loadAsync(sanitized.bytes, { checkCRC32: true })
  const json = await archive.file('evidence/001-settings.json')!.async('string')
  assert.deepEqual(JSON.parse(json), {
    apiKey: '[REDACTED_CREDENTIAL]',
    accessToken: '[REDACTED_CREDENTIAL]',
    password: '[REDACTED_CREDENTIAL]',
    nested: { secret: '[REDACTED_CREDENTIAL]' },
    attempts: 3,
    note: 'ordinary text',
    url: 'https://example.test/api?keep=yes&api_key=[REDACTED_SECRET]#details',
  })
  assert.equal(
    await archive.file('evidence/002-main.log')!.async('string'),
    "api_key=[REDACTED_CREDENTIAL]; password='[REDACTED_CREDENTIAL]'; ordinary=value"
  )
})

void test('feedback ZIP rejects a traversal path before reading its contents', async () => {
  const source = new JSZip()
  source.file('../outside.log', 'should never be accepted')
  const bytes = await source.generateAsync({ type: 'uint8array' })

  await assert.rejects(sanitizeFeedbackEvidencePackage({ bytes }), /目录穿越|不安全/u)
})

void test('entry size is checked before a corrupt compressed body can be inflated', async () => {
  const source = new JSZip().file('large.log', 'fixture text')
  const bytes = await source.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  const data = declareEntryBytes(bytes, 'large.log', 6 * 1024 * 1024)
  // DEFLATE 保留的块类型必然失败；限额应先于正文解码生效。
  bytes[data] = 0x07
  await assert.rejects(sanitizeFeedbackEvidencePackage({ bytes }), /5 MB/u)
})

void test('the complete declared expansion budget is checked before any body is inflated', async () => {
  const source = new JSZip()
  const names = Array.from({ length: 6 }, (_, index) => `part-${index}.log`)
  for (const name of names) source.file(name, 'fixture text')
  const bytes = await source.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  for (const name of names) {
    const data = declareEntryBytes(bytes, name, 5 * 1024 * 1024)
    bytes[data] = 0x07
  }
  await assert.rejects(sanitizeFeedbackEvidencePackage({ bytes }), (error) => {
    assert.deepEqual(readUserFacingErrorMessage(JSON.parse(JSON.stringify(error))), {
      key: 'errors.feedback.expansionLimit',
      params: { maximumMB: 25 },
    })
    return true
  })
})

void test('excluded binary entries are never inflated or checked as uploaded text', async () => {
  const source = new JSZip()
    .file('note.log', 'shareable message')
    .file('private.png', 'private image bytes')
  const bytes = await source.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  bytes[entryOffsets(bytes, 'private.png').data] = 0x07
  const sanitized = await sanitizeFeedbackEvidencePackage({ bytes })
  assert.equal(sanitized.report.excludedFileCount, 1)
  const result = await JSZip.loadAsync(sanitized.bytes, { checkCRC32: true })
  assert.equal(await result.file('evidence/001-note.log')!.async('string'), 'shareable message')
})

void test('accepted text must match its CRC even when decompression succeeds', async () => {
  const source = new JSZip().file('note.log', 'fixture text')
  const bytes = await source.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  const { central } = entryOffsets(bytes, 'note.log')
  bytes.writeUInt32LE((bytes.readUInt32LE(central + 16) ^ 1) >>> 0, central + 16)
  await assert.rejects(sanitizeFeedbackEvidencePackage({ bytes }), /CRC/u)
})

void test('an undersized declaration cannot admit more expanded bytes through the text stream', async () => {
  const source = new JSZip().file('note.log', 'x'.repeat(64 * 1024))
  const bytes = await source.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  declareEntryBytes(bytes, 'note.log', 1)
  await assert.rejects(sanitizeFeedbackEvidencePackage({ bytes }), { code: 'VALIDATION' })
})

void test('symbolic links are rejected even when their names look like text evidence', async () => {
  const source = new JSZip().file('link.log', 'private target', { unixPermissions: 0o120777 })
  const bytes = await source.generateAsync({ type: 'uint8array', platform: 'UNIX' })
  await assert.rejects(sanitizeFeedbackEvidencePackage({ bytes }), /符号链接/u)
})

void test('a generated package at the entry limit can pass through the upload reader', async () => {
  const entries = Array.from({ length: 99 }, (_, index) => ({
    path: `logs/entry-${index}.log`,
    content: 'shareable message',
  }))
  const generated = await createFeedbackEvidencePackage(entries)
  const original = await JSZip.loadAsync(generated.bytes)
  assert.equal(Object.keys(original.files).length, 100)
  assert.equal(
    Object.values(original.files).some((entry) => entry.dir),
    false
  )
  const sanitized = await sanitizeFeedbackEvidencePackage({ bytes: generated.bytes })
  assert.equal(sanitized.report.files.length, entries.length)
  await assert.rejects(
    createFeedbackEvidencePackage([
      ...entries,
      { path: 'one-too-many.log', content: 'extra evidence' },
    ]),
    /99/u
  )
})

void test('the generated report is included in the expansion budget and cannot stand in for evidence', async () => {
  await assert.rejects(
    createFeedbackEvidencePackage([{ path: 'redaction-report.json', content: 'not evidence' }]),
    /没有可上传/u
  )
  const content = 'safe\n'.repeat(1024 * 1024)
  await assert.rejects(
    createFeedbackEvidencePackage(
      Array.from({ length: 5 }, (_, index) => ({ path: `part-${index}.log`, content }))
    ),
    /25 MB/u
  )
})
