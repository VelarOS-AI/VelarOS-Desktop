/**
 * @test-meta
 * title: 富文本插件
 * summary: 渲染层 · 工具函数：验证富文本插件的核心行为与回归场景。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'

import {
  MESSAGE_REHYPE_PLUGINS,
  MESSAGE_REMARK_PLUGINS,
} from '../../../renderer/src/components/chat/conversation/markdown/messageMarkdownPlugins'

test('chat markdown plugins include GFM, math, and KaTeX rendering', () => {
  assert.deepEqual(MESSAGE_REMARK_PLUGINS, [remarkGfm, remarkMath])
  assert.deepEqual(MESSAGE_REHYPE_PLUGINS, [rehypeKatex])
})
