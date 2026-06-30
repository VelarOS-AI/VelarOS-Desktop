/**
 * @test-meta
 * title: 消息 Markdown 链接
 * summary: 渲染层 · 工具函数：验证聊天消息中的文件和网页链接分类。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  isMessageMarkdownFileReference,
  resolveMessageMarkdownHrefTarget,
} from '../../../renderer/src/utils/markdown/messageMarkdownLinks.utils'

test('message markdown classifies web hrefs for in-app and external browser affordances', () => {
  assert.deepEqual(resolveMessageMarkdownHrefTarget('https://example.com/docs'), {
    kind: 'web',
    url: 'https://example.com/docs',
  })
  assert.deepEqual(resolveMessageMarkdownHrefTarget('http://localhost:5173'), {
    kind: 'web',
    url: 'http://localhost:5173',
  })
})

test('message markdown classifies workspace file hrefs without treating commands as files', () => {
  assert.deepEqual(resolveMessageMarkdownHrefTarget('src/main/bootstrap/WindowManager.ts'), {
    kind: 'workspace-file',
    path: 'src/main/bootstrap/WindowManager.ts',
  })
  assert.deepEqual(resolveMessageMarkdownHrefTarget('file:///Users/mac/project/Bootstrap.ts'), {
    kind: 'workspace-file',
    path: '/Users/mac/project/Bootstrap.ts',
  })
  assert.deepEqual(resolveMessageMarkdownHrefTarget('mailto:hello@example.com'), {
    kind: 'external-protocol',
    url: 'mailto:hello@example.com',
  })
  assert.deepEqual(resolveMessageMarkdownHrefTarget('npm run test'), {
    kind: 'passthrough',
    href: 'npm run test',
  })
})

test('message markdown only upgrades inline code that looks like a file reference', () => {
  assert.equal(isMessageMarkdownFileReference('DefaultWindowSizes.test.ts'), true)
  assert.equal(isMessageMarkdownFileReference('src/main/bootstrap/WindowManager.ts:42'), true)
  assert.equal(isMessageMarkdownFileReference('ChatInput.module.css'), true)
  assert.equal(isMessageMarkdownFileReference('fixedToolSpace.kernelTools'), false)
  assert.equal(isMessageMarkdownFileReference('0.1.0'), false)
  assert.equal(isMessageMarkdownFileReference('v1.2.3-beta.1'), false)
  assert.equal(isMessageMarkdownFileReference('MainBootstrap'), false)
  assert.equal(isMessageMarkdownFileReference('prepare -> bind -> ready'), false)
  assert.equal(isMessageMarkdownFileReference('Log.dispose()'), false)
  assert.equal(isMessageMarkdownFileReference('https://example.com'), false)
})

test('message markdown does not classify version hrefs as workspace files', () => {
  assert.deepEqual(resolveMessageMarkdownHrefTarget('0.1.0'), {
    kind: 'passthrough',
    href: '0.1.0',
  })
  assert.deepEqual(resolveMessageMarkdownHrefTarget('v1.2.3-beta.1'), {
    kind: 'passthrough',
    href: 'v1.2.3-beta.1',
  })
  assert.deepEqual(resolveMessageMarkdownHrefTarget('fixedToolSpace.kernelTools'), {
    kind: 'passthrough',
    href: 'fixedToolSpace.kernelTools',
  })
  assert.deepEqual(resolveMessageMarkdownHrefTarget('http://localhost:5200/fixedToolSpace.kernelTools'), {
    kind: 'web',
    url: 'http://localhost:5200/fixedToolSpace.kernelTools',
  })
})
