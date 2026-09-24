import assert from 'node:assert/strict'
import { test } from 'node:test'

import { readApplicationEnvironment } from '@main/platform/utils/application'
import { readCloudDeployment } from '@main/platform/domain/rules/AccountRouting'

void test('empty host environment selects production and the embedded Cloud routing fallback', () => {
  const config = readApplicationEnvironment({})
  assert.equal(config.development, false)
  assert.deepEqual(config.deployment, {
    market: 'auto',
    websiteOrigin: 'https://velaros.cn',
    cloudBaseUrl: 'https://8.152.209.233/api',
    overrideBaseUrl: undefined,
  })
  assert.deepEqual(
    readCloudDeployment({ VELAROS_CLOUD_URL: '   ', VELAROS_WEBSITE_URL: '  ' }),
    config.deployment
  )
})

void test('deployment keeps an explicit route override and does not reread mutable environment', () => {
  const variables = {
    NODE_ENV: 'development',
    VELAROS_MARKET: 'global',
    VELAROS_WEBSITE_URL: ' https://desktop.example.com/ ',
    VELAROS_CLOUD_URL: ' http://127.0.0.1:4410/api/ ',
  }
  const config = readApplicationEnvironment(variables)
  variables.VELAROS_CLOUD_URL = 'https://changed.example.com/api'
  variables.VELAROS_MARKET = 'cn'
  assert.equal(config.development, true)
  assert.deepEqual(config.deployment, {
    market: 'global',
    websiteOrigin: 'https://desktop.example.com',
    cloudBaseUrl: 'http://127.0.0.1:4410/api',
    overrideBaseUrl: 'http://127.0.0.1:4410/api',
  })
})

void test('website-only configuration keeps automatic routing available', () => {
  const config = readCloudDeployment({ VELAROS_WEBSITE_URL: 'https://website.example.com' })
  assert.equal(config.overrideBaseUrl, undefined)
  assert.equal(config.cloudBaseUrl, 'https://8.152.209.233/api')
})

void test('local IPv4, IPv6 and localhost deployment addresses follow the same routing rules', () => {
  for (const hostname of ['localhost', '127.0.0.1', '[::1]']) {
    const origin = `http://${hostname}:4410`
    const config = readCloudDeployment({
      VELAROS_WEBSITE_URL: origin,
      VELAROS_CLOUD_URL: `${origin}/api`,
    })
    assert.equal(config.websiteOrigin, origin)
    assert.equal(config.overrideBaseUrl, `${origin}/api`)
  }
})

void test('invalid host mode and market values throw through the normal startup error path', () => {
  for (const mode of ['', 'preview', 'Development']) {
    assert.throws(() => readApplicationEnvironment({ NODE_ENV: mode }), /NODE_ENV/)
  }
  for (const market of ['', 'invalid', 'CN']) {
    assert.throws(() => readApplicationEnvironment({ VELAROS_MARKET: market }), /VELAROS_MARKET/)
  }
  assert.equal(readApplicationEnvironment({ NODE_ENV: 'test' }).development, false)
})

void test('startup rejects Cloud addresses that the runtime cannot route', () => {
  for (const address of [
    'invalid',
    '//cloud.example.com/api',
    'ftp://cloud.example.com/api',
    'http://cloud.example.com/api',
    'http://192.168.1.20/api',
    'https://user:password@cloud.example.com/api',
    'https://cloud.example.com/api?token=x',
    'https://cloud.example.com/api#token',
    'https://cloud.example.com',
    'http://localhost:4410/',
    'https://cloud.example.com/another',
  ])
    assert.throws(() => readCloudDeployment({ VELAROS_CLOUD_URL: address }), address)
  for (const address of [
    'https://website.example.com/path',
    'http://website.example.com',
    'https://website.example.com/?query=1',
  ]) {
    assert.throws(() => readCloudDeployment({ VELAROS_WEBSITE_URL: address }), address)
  }
})

void test('host deployment ignores unrelated package settings and obsolete configuration entries', () => {
  assert.deepEqual(
    readApplicationEnvironment({
      VELAROS_OLLAMA_CONTEXT_WINDOW: 'custom',
      VELAROS_FEEDBACK_EMAIL: 'unused',
      VELAROS_STORAGE_MIGRATION_PUBLIC_KEYS_JSON: '{',
      VELAROS_AGENT_MAX_TURNS: 'handled by its owner',
    }),
    readApplicationEnvironment({})
  )
})
