/**
 * @test-meta
 * title: 本地 ESLint 风格插件
 * summary: 质量元测试：本地 ESLint 风格规则的自动修复契约。
 * area: quality
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'
import { Linter } from 'eslint'

import eslintConfig from '../../../eslint.config.mjs'

function getVelarosStylePlugin() {
  for (const entry of eslintConfig) {
    const plugin = entry?.plugins?.['velaros-style']
    if (plugin) return plugin
  }
  throw new Error('velaros-style ESLint plugin not found.')
}

test('local style plugin removes braces from trivial return guards', () => {
  const linter = new Linter({ configType: 'flat' })
  const result = linter.verifyAndFix(
    `function complete(done) {
  if (done) {
    return
  }
  finish()
}
`,
    [
      {
        languageOptions: {
          ecmaVersion: 'latest',
          sourceType: 'module',
        },
        plugins: {
          'velaros-style': getVelarosStylePlugin(),
        },
        rules: {
          'velaros-style/no-braced-return-guard': 'error',
        },
      },
    ],
    { filename: 'sample.js' }
  )

  assert.equal(result.fixed, true)
  assert.equal(
    result.output,
    `function complete(done) {
  if (done) return
  finish()
}
`
  )
})

test('local style plugin removes braces from return guards with values', () => {
  const linter = new Linter({ configType: 'flat' })
  const result = linter.verifyAndFix(
    `function complete(done) {
  if (done) {
    return computeResult()
  }
  return null
}
`,
    [
      {
        languageOptions: {
          ecmaVersion: 'latest',
          sourceType: 'module',
        },
        plugins: {
          'velaros-style': getVelarosStylePlugin(),
        },
        rules: {
          'velaros-style/no-braced-return-guard': 'error',
        },
      },
    ],
    { filename: 'sample.js' }
  )

  assert.equal(result.fixed, true)
  assert.equal(
    result.output,
    `function complete(done) {
  if (done) return computeResult()
  return null
}
`
  )
})
