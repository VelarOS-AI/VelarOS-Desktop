// 用途：验证脚本语法门覆盖 ECMAScript early errors，并能纯解析合法 MJS、TS 与 TSX。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseScriptSyntax } from '../../../../scripts/checks/scriptSyntaxParser.mjs'

test('rejects ECMAScript early errors that are not parser-token errors', () => {
  const invalidSources = [
    ['duplicate-let.js', 'let value; let value;', /already been declared/u],
    [
      'duplicate-export.mjs',
      'const value = 1; export { value }; export { value };',
      /already been exported/u,
    ],
    ['top-level-return.ts', 'return 1;', /outside of function/u],
    ['unknown-private.tsx', 'target.#missing;', /Private name #missing is not defined/u],
  ]

  for (const [filePath, source, expectedMessage] of invalidSources) {
    const diagnostics = parseScriptSyntax(filePath, source)
    assert.equal(diagnostics.length, 1, filePath)
    assert.match(diagnostics[0].message, expectedMessage, filePath)
    assert.equal(diagnostics[0].line, 1, filePath)
  }
})

test('purely parses valid MJS, TS and TSX without executing source', () => {
  const validSources = [
    ['valid.js', 'const value = 1; export { value };'],
    [
      'valid.mjs',
      "await Promise.resolve(); throw new Error('syntax parsing must not execute this module');",
    ],
    [
      'valid.ts',
      "interface User { name: string }; const user: User = { name: 'VelarOS' }; export { user };",
    ],
    ['valid.tsx', "const view = <section aria-label='VelarOS' />; export default view;"],
  ]

  for (const [filePath, source] of validSources) {
    assert.deepEqual(parseScriptSyntax(filePath, source), [], filePath)
  }
})
