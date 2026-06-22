import { strict as assert } from 'node:assert'
import { test } from 'node:test'

import { CloakBrowserLauncher, type CloakBrowserRuntimeSpec } from '@velaros/browser-runtime'

test('CloakBrowserLauncher launches CloakBrowser headless and adapts its page through CDP', async () => {
  const launchOptions: Record<string, unknown>[] = []
  const navigatedUrls: string[] = []
  let loadedSpec: CloakBrowserRuntimeSpec | null = null
  let detached = false
  let pageClosed = false
  let browserClosed = false
  const runtimeSpec: CloakBrowserRuntimeSpec = {
    packageRoot: '/tmp/cloak-runtime',
    moduleEntry: '/tmp/cloak-runtime/node_modules/cloakbrowser/dist/index.js',
    version: '9.9.9',
    env: {
      CLOAKBROWSER_CACHE_DIR: '/tmp/cloak-runtime/cache',
      CLOAKBROWSER_AUTO_UPDATE: 'false',
    },
  }
  const cdpSession = {
    send: async (method: string) => {
      if (method === 'Runtime.evaluate') {
        return {
          result: {
            value: {
              url: 'https://example.com/',
              title: 'Cloak page',
            },
          },
        }
      }
      return {}
    },
    on: () => undefined,
    off: () => undefined,
    detach: async () => {
      detached = true
    },
  }
  const page = {
    goto: async (url: string) => {
      navigatedUrls.push(url)
    },
    url: () => 'https://example.com/',
    title: async () => 'Cloak page',
    context: () => ({
      newCDPSession: async () => cdpSession,
    }),
    isClosed: () => pageClosed,
    close: async () => {
      pageClosed = true
    },
  }
  const launcher = new CloakBrowserLauncher({
    runtimeResolver: {
      resolve: () => runtimeSpec,
    },
    loadModule: async (spec) => {
      loadedSpec = spec
      return {
      launch: async (options: Record<string, unknown>) => {
        launchOptions.push(options)
        return {
          newPage: async () => page,
          close: async () => {
            browserClosed = true
          },
        }
      },
    }},
  })

  const session = await launcher.launch({
    url: 'https://example.com/',
    args: ['--disable-gpu'],
    timeoutMs: 7_500,
    downloadPath: '/tmp/downloads',
  })
  const state = await session.driver.refreshPageState()
  session.driver.dispose?.()
  session.dispose()

  assert.equal(launchOptions.length, 1)
  assert.equal(loadedSpec, runtimeSpec)
  assert.equal(launchOptions[0]?.headless, true)
  assert.deepEqual(launchOptions[0]?.args, ['--disable-gpu'])
  assert.equal(launchOptions[0]?.timeout, 7_500)
  assert.deepEqual(navigatedUrls, ['https://example.com/'])
  assert.equal(session.driver.kind, 'external')
  assert.deepEqual(state, {
    url: 'https://example.com/',
    title: 'Cloak page',
  })
  assert.equal(detached, true)
  assert.equal(pageClosed, true)
  assert.equal(browserClosed, true)
})
