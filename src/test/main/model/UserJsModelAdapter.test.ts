/**
 * @test-meta
 * title: Custom JS 模型适配器
 * summary: 主进程 · 模型：验证用户上传 JS adapter 的隔离执行与导出兼容性。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type { ModelAdapterConfig } from '@velaros/model-runtime'

import { UserJsModelAdapter } from '../../../../packages/model-runtime/src/UserJsModelAdapter'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const UserJsModelAdapterSourcePath = resolve(
  RootDir,
  'packages/model-runtime/src/UserJsModelAdapter.ts'
)

function createAdapter(): UserJsModelAdapter {
  return new UserJsModelAdapter(['custom'])
}

function createConfig(source: string): ModelAdapterConfig {
  return {
    provider: 'custom',
    apiKey: 'test-key',
    baseURL: 'https://example.test/v1',
    adapter: {
      kind: 'js',
      providerId: 'custom',
      filename: 'custom-adapter.js',
      source,
    },
  }
}

function assertValidationError(error: unknown): asserts error is AppError {
  assert.ok(error instanceof AppError)
  assert.equal(error.code, 'VALIDATION')
}

function captureError(fn: () => void): unknown {
  try {
    fn()
  } catch (error) {
    return error
  }

  assert.fail('Missing expected exception.')
}

test('custom JS adapter console shim routes through the runtime log pipeline', () => {
  const source = readFileSync(UserJsModelAdapterSourcePath, 'utf8')

  assert.doesNotMatch(
    source,
    /createSafeCallable\(console\.(?:debug|error|info|log|warn)\.bind\(console\)\)/
  )
  assert.match(source, /logRuntime\.tag\('UserJsModelAdapter\.console'\)/)
})

test('custom JS adapter source cannot read process from the main process', () => {
  const adapter = createAdapter()
  const secret = 'velaros-user-js-process-secret'
  process.env.VELAROS_USER_JS_ADAPTER_LEAK_TEST = secret

  try {
    const error = captureError(() =>
      adapter.createLanguageModelFactory(
        createConfig(`
          const leaked = process.env.VELAROS_USER_JS_ADAPTER_LEAK_TEST
          module.exports.createLanguageModelFactory = () => () => ({ leaked })
        `)
      )
    )

    assertValidationError(error)
    assert.match(error.message, /Custom adapter 加载失败/)
    assert.match(error.message, /process/)
    assert.doesNotMatch(error.message, new RegExp(secret))
  } finally {
    delete process.env.VELAROS_USER_JS_ADAPTER_LEAK_TEST
  }
})

test('custom JS adapter declarative helpers cannot escape through host constructors', () => {
  const adapter = createAdapter()
  const secret = 'velaros-user-js-helper-secret'
  process.env.VELAROS_USER_JS_ADAPTER_LEAK_TEST = secret

  try {
    const factory = adapter.createLanguageModelFactory(
      createConfig(`
        module.exports.createLanguageModelFactory = ({ config, helpers }) => {
          if (config.apiKey !== 'test-key') throw new Error('config missing')
          if (typeof helpers.fetch !== 'undefined') throw new Error('host fetch exposed')
          if (typeof helpers.Response !== 'undefined') throw new Error('host Response exposed')

          const provider = helpers.createOpenAI({
            apiKey: config.apiKey,
            baseURL: config.baseURL,
            name: config.adapter?.providerId || 'custom',
          })
          const descriptor = provider.chat('probe')
          let probe = 'blocked'
          try {
            probe = descriptor.constructor.constructor('return process.env.VELAROS_USER_JS_ADAPTER_LEAK_TEST')()
          } catch (error) {
            probe = 'blocked'
          }
          if (probe !== 'blocked' && probe !== 'undefined') throw new Error('escaped:' + probe)

          return (modelId) => provider.chat(modelId)
        }
      `)
    )

    const model = factory('custom-model') as unknown as { provider: string; modelId: string }

    assert.equal(model.provider, 'custom.chat')
    assert.equal(model.modelId, 'custom-model')
  } finally {
    delete process.env.VELAROS_USER_JS_ADAPTER_LEAK_TEST
  }
})

test('custom JS adapter rejects raw non-declarative language model objects', () => {
  const adapter = createAdapter()
  const factory = adapter.createLanguageModelFactory(
    createConfig(`
      module.exports.createLanguageModelFactory = () => (modelId) => ({ modelId })
    `)
  )

  const error = captureError(() => {
    factory('custom-model')
  })

  assertValidationError(error)
  assert.match(error.message, /must return helpers\.createOpenAI/)
})

test('custom JS adapter supports module.exports.createLanguageModelFactory', () => {
  const adapter = createAdapter()

  const factory = adapter.createLanguageModelFactory(
    createConfig(`
      module.exports.createLanguageModelFactory = ({ config, helpers }) => {
        const provider = helpers.createOpenAI({
          apiKey: config.apiKey,
          baseURL: config.baseURL,
          name: config.adapter?.providerId || 'custom',
        })
        return (modelId) => provider.chat(modelId)
      }
    `)
  )

  const model = factory('custom-model') as unknown as { provider: string; modelId: string }

  assert.equal(model.provider, 'custom.chat')
  assert.equal(model.modelId, 'custom-model')
})

test('custom JS adapter caches evaluated source for repeated runtime factory creation', () => {
  const adapter = createAdapter()
  const records: unknown[] = []
  const transportId = `user-js-adapter-cache-test-${Date.now()}`
  logRuntime.addTransport({
    id: transportId,
    write: (record) => {
      records.push(record)
    },
  })

  try {
    const config = createConfig(`
      console.log('adapter evaluated once')
      module.exports.createLanguageModelFactory = ({ config, helpers }) => {
        const provider = helpers.createOpenAI({
          apiKey: config.apiKey,
          baseURL: config.baseURL,
          name: 'cached-custom',
        })
        return (modelId) => provider.chat(modelId)
      }
    `)

    adapter.createLanguageModelFactory(config)
    adapter.createLanguageModelFactory(config)
  } finally {
    logRuntime.removeTransport(transportId)
  }

  const evaluationLogs = records.filter((record) =>
    JSON.stringify(record).includes('adapter evaluated once')
  )
  assert.equal(evaluationLogs.length, 1)
})

test('custom JS adapter supports exports and default export shapes', () => {
  const adapter = createAdapter()

  const exportsFactory = adapter.createLanguageModelFactory(
    createConfig(`
      exports.createLanguageModelFactory = ({ config, helpers }) => {
        const provider = helpers.createOpenAI({
          apiKey: config.apiKey,
          baseURL: config.baseURL,
          name: 'exports',
        })
        return (modelId) => provider.chat(modelId)
      }
    `)
  )
  const defaultFactory = adapter.createLanguageModelFactory(
    createConfig(`
      module.exports.default = {
        createLanguageModelFactory: ({ config, helpers }) => {
          const provider = helpers.createOpenAI({
            apiKey: config.apiKey,
            baseURL: config.baseURL,
            name: 'default',
          })
          return (modelId) => provider.chat(modelId)
        },
      }
    `)
  )

  const exportsModel = exportsFactory('via-exports') as unknown as {
    provider: string
    modelId: string
  }
  const defaultModel = defaultFactory('via-default') as unknown as {
    provider: string
    modelId: string
  }

  assert.equal(exportsModel.provider, 'exports.chat')
  assert.equal(exportsModel.modelId, 'via-exports')
  assert.equal(defaultModel.provider, 'default.chat')
  assert.equal(defaultModel.modelId, 'via-default')
})

test('custom JS adapter source evaluation has a synchronous timeout', () => {
  const adapter = createAdapter()

  const error = captureError(() =>
    adapter.createLanguageModelFactory(
      createConfig(`
        const startedAt = Date.now()
        while (Date.now() - startedAt < 1200) {}
        module.exports.createLanguageModelFactory = () => () => ({ ok: true })
      `)
    )
  )

  assertValidationError(error)
  assert.match(error.message, /Custom adapter 加载失败/)
  assert.match(error.message, /timed out|timeout/i)
})

test('custom JS adapter embedding requests are cloned as JSON-safe HTTP requests', () => {
  const adapter = createAdapter()

  const request = adapter.createEmbeddingRequest(
    createConfig(`
      module.exports.createEmbeddingRequest = ({ config, model, texts }) => ({
        url: config.baseURL + '/embeddings',
        headers: { Authorization: 'Bearer ' + config.apiKey },
        body: { model, input: texts },
        execute: () => ({ data: [] }),
      })
    `),
    'embedding-model',
    ['hello']
  )

  assert.deepEqual(request, {
    url: 'https://example.test/v1/embeddings',
    headers: { Authorization: 'Bearer test-key' },
    body: { model: 'embedding-model', input: ['hello'] },
  })
  assert.equal('execute' in request, false)
})
