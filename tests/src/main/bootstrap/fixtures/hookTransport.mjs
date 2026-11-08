import assert from 'node:assert/strict'
import { resolve } from 'node:path'

import { mock } from 'bun:test'

const source = (path) => resolve(import.meta.dirname, '../../../../../src', path)
mock.module('electron', () => ({ app: { getPath: () => '/test-user-data' } }))
mock.module(source('main/adapters/hooks/VelarHookHttpServer.ts'), () => ({
  VelarHookHttpServer: class {
    constructor(options) {
      this.options = options
    }
  },
}))
const { assembleHookTransport } = await import(source('main/bootstrap/assembly/HooksAssembly.ts'))
const dependencies = { runtime: {}, executeCommand: async () => ({}), resolveSessionId: async () => '' }
const previous = process.env.VELAR_HOOKS_PORT
try {
  delete process.env.VELAR_HOOKS_PORT
  assert.equal(assembleHookTransport(dependencies).options.port, 48741)
  for (const [input, port] of [['0', 0], [' 48742 ', 48742], ['65535', 65535]]) {
    process.env.VELAR_HOOKS_PORT = input
    assert.equal(assembleHookTransport(dependencies).options.port, port)
  }
  for (const input of ['', ' ', 'abc', '-1', '65536', '1.5', 'Infinity']) {
    process.env.VELAR_HOOKS_PORT = input
    assert.throws(() => assembleHookTransport(dependencies), { code: 'VALIDATION' })
  }
} finally {
  if (previous === undefined) delete process.env.VELAR_HOOKS_PORT
  else process.env.VELAR_HOOKS_PORT = previous
}
process.stdout.write('hook transport port verified\n')
