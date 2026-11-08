import assert from 'node:assert/strict'
import { test } from 'node:test'

import JSZip from 'jszip'

import {
  sanitizeFeedbackEvidencePackage,
  sanitizeFeedbackSensitiveText,
} from '../../../../src/main/domain/rules/FeedbackEvidence'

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

void test('feedback ZIP rejects a traversal path even when JSZip exposes a sanitized name', async () => {
  const source = new JSZip()
  source.file('../outside.log', 'should never be accepted')
  const bytes = await source.generateAsync({ type: 'uint8array' })

  await assert.rejects(sanitizeFeedbackEvidencePackage({ bytes }), /目录穿越|不安全/u)
})
