/**
 * @test-meta
 * title: Command Evidence Matcher
 * summary: 共享工具：验证命令证据匹配能容忍 shell 噪声但不会把泛化命令当作已验证。
 * area: shared
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { commandEvidenceMatches } from '@velaros/core/utils/CommandEvidenceMatcher'

test('commandEvidenceMatches accepts inserted shell options when explicitly allowed', () => {
  assert.equal(
    commandEvidenceMatches(
      'ls scripts/test_lines.txt 2>&1',
      'rm -v scripts/test_lines.txt && ls -la scripts/test_lines.txt 2>&1 || true',
      { allowInsertedTokens: true }
    ),
    true
  )
})

test('commandEvidenceMatches does not accept inserted shell options by default', () => {
  assert.equal(
    commandEvidenceMatches(
      'ls scripts/test_lines.txt 2>&1',
      'ls -la scripts/test_lines.txt 2>&1'
    ),
    false
  )
})

test('commandEvidenceMatches ignores evidence status suffixes outside the command', () => {
  assert.equal(
    commandEvidenceMatches(
      'bun test src/test/tools/collections/BuiltinTools.test.ts',
      'cd /repo && bun test src/test/tools/collections/BuiltinTools.test.ts -> completed',
      { allowInsertedTokens: true }
    ),
    true
  )
})

test('commandEvidenceMatches rejects broader targets even when inserted options are allowed', () => {
  assert.equal(
    commandEvidenceMatches('go test', 'go test ./...', { allowInsertedTokens: true }),
    false
  )
  assert.equal(
    commandEvidenceMatches('go test ./a/...', 'go test -count=1 ./b/...', {
      allowInsertedTokens: true,
    }),
    false
  )
})

test('commandEvidenceMatches still requires every cited compound segment to run', () => {
  assert.equal(
    commandEvidenceMatches(
      'bun test src/a.test.ts && bun run scripts:run typecheck:node',
      'cd /repo && bun test --bail src/a.test.ts 2>&1',
      { allowInsertedTokens: true }
    ),
    false
  )
})
