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
