/**
 * @test-meta
 * title: 应用资源插件目录
 * summary: 验证 CodeGraph、MarkItDown、CloakBrowser 统一资源状态目录。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { AppResourcePluginService } from '../../../main/resources/AppResourcePluginService'

const missingResolver = {
  resolve: () => null,
}

test('AppResourcePluginService reports installed resources as available', () => {
  const service = new AppResourcePluginService({
    now: () => 42,
    userInstallRoot: () => '/tmp/velar-user-plugins',
    codeGraphResolver: {
      resolve: () => ({
        command: '/tmp/out/resources/codegraph/bin/codegraph',
        args: [],
        env: {},
        packageRoot: '/tmp/out/resources/codegraph/@colbymchenry/codegraph-darwin-arm64',
        version: '0.9.7',
      }),
    },
    markItDownResolver: {
      resolve: () => ({
        command: '/tmp/out/resources/markitdown/markitdown-darwin-arm64/bin/markitdown',
        packageRoot: '/tmp/out/resources/markitdown/markitdown-darwin-arm64',
        version: '1.0.0',
      }),
    },
    cloakBrowserResolver: {
      resolve: () => ({
        packageRoot: '/tmp/out/resources/cloakbrowser/cloakbrowser-darwin-arm64',
        moduleEntry:
          '/tmp/out/resources/cloakbrowser/cloakbrowser-darwin-arm64/node_modules/cloakbrowser/dist/index.js',
        version: '0.3.32',
        env: {},
      }),
    },
  })

  const catalog = service.listCatalog()

  assert.equal(catalog.generatedAt, 42)
  assert.equal(catalog.plugins.length, 3)
  assert.deepEqual(
    catalog.plugins.map((plugin) => [plugin.id, plugin.status, plugin.installed]),
    [
      ['codegraph', 'available', true],
      ['markitdown', 'available', true],
      ['cloakbrowser', 'available', true],
    ]
  )
  assert.equal(catalog.plugins.every((plugin) => plugin.installSource === 'app-resource'), true)
  assert.equal(catalog.plugins.every((plugin) => plugin.enabled), true)
  assert.equal(catalog.plugins.every((plugin) => !plugin.canInstall), true)
  assert.equal(catalog.plugins.every((plugin) => plugin.upstreamUrl.startsWith('https://')), true)
})

test('AppResourcePluginService marks user-installed resources and disabled state', () => {
  const service = new AppResourcePluginService({
    now: () => 42,
    userInstallRoot: () => '/tmp/velar-user-plugins',
    disabledPlugins: () => ['markitdown'],
    codeGraphResolver: missingResolver,
    cloakBrowserResolver: missingResolver,
    markItDownResolver: {
      // 停用不影响物理安装视图：mock 直接返回 spec，等价 resolveIgnoringDisabled。
      resolve: () => ({
        command: '/tmp/velar-user-plugins/markitdown/markitdown-darwin-arm64/bin/markitdown',
        packageRoot: '/tmp/velar-user-plugins/markitdown/markitdown-darwin-arm64',
        version: '1.0.0',
      }),
    },
  })

  const markItDown = service
    .listCatalog()
    .plugins.find((plugin) => plugin.id === 'markitdown')

  assert.equal(markItDown?.status, 'disabled')
  assert.equal(markItDown?.installed, true)
  assert.equal(markItDown?.enabled, false)
  assert.equal(markItDown?.canInstall, false)
  assert.equal(markItDown?.installSource, 'user-data')
  assert.equal(
    markItDown?.capabilities.find((capability) => capability.id === 'convert-document-to-markdown')
      ?.reason,
    'disabled-by-user'
  )
})

test('AppResourcePluginService surfaces install progress from installer', () => {
  const service = new AppResourcePluginService({
    now: () => 42,
    userInstallRoot: () => '/tmp/velar-user-plugins',
    codeGraphResolver: missingResolver,
    markItDownResolver: missingResolver,
    cloakBrowserResolver: missingResolver,
    installState: (id) =>
      id === 'markitdown' ? { phase: 'downloading', percent: 37 } : null,
  })

  const byId = new Map(service.listCatalog().plugins.map((plugin) => [plugin.id, plugin]))

  assert.deepEqual(byId.get('markitdown')?.install, { phase: 'downloading', percent: 37 })
  assert.equal(byId.get('codegraph')?.install, undefined)
  assert.equal(byId.get('markitdown')?.canInstall, true)
})

test('AppResourcePluginService separates fallback resources from hard missing resources', () => {
  const service = new AppResourcePluginService({
    now: () => 7,
    userInstallRoot: () => '/tmp/velar-user-plugins',
    codeGraphResolver: missingResolver,
    markItDownResolver: missingResolver,
    cloakBrowserResolver: missingResolver,
  })

  const byId = new Map(service.listCatalog().plugins.map((plugin) => [plugin.id, plugin]))

  const codeGraph = byId.get('codegraph')
  const markItDown = byId.get('markitdown')
  const cloakBrowser = byId.get('cloakbrowser')

  assert.equal(codeGraph?.status, 'fallback')
  assert.equal(codeGraph?.fallbackAvailable, true)
  assert.equal(
    codeGraph?.capabilities.find((capability) => capability.id === 'workbench-code-graph')
      ?.status,
    'disabled'
  )
  assert.equal(markItDown?.status, 'missing')
  assert.equal(markItDown?.fallbackAvailable, false)
  assert.equal(cloakBrowser?.status, 'fallback')
  assert.equal(
    cloakBrowser?.capabilities.find((capability) => capability.id === 'background-browser-delegate')
      ?.status,
    'disabled'
  )
  assert.equal(
    cloakBrowser?.capabilities.find((capability) => capability.id === 'foreground-webview-browser')
      ?.status,
    'fallback'
  )
})
