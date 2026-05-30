import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const EslintConfigPath = resolve(RootDir, 'eslint.config.mjs')

test('ESLint must not autofix away TypeScript non-null assertions', () => {
  const configSource = readFileSync(EslintConfigPath, 'utf8')

  assert.match(configSource, /'@typescript-eslint\/no-non-null-assertion': 'off'/)
  assert.match(configSource, /'@typescript-eslint\/no-unnecessary-type-assertion': 'off'/)
  assert.doesNotMatch(
    configSource,
    /'@typescript-eslint\/no-unnecessary-type-assertion':\s*(?:'error'|\[)/
  )
})
