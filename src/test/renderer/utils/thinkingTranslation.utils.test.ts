/**
 * @test-meta
 * title: 思考过程翻译状态
 * summary: 渲染层 · 工具函数：验证思考过程翻译的语言判断、缓存显示与切换行为。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ThinkingBlock } from '@velaros/core/types'

import * as thinkingTranslationUtils from '../../../renderer/src/utils/chat/thinkingTranslation.utils'

const {
  getStreamingThinkingDisplayText,
  getThinkingBlockDisplayText,
  getThinkingTranslationButtonKind,
  resolveThinkingTranslationClick,
  shouldOfferThinkingTranslation,
} = thinkingTranslationUtils

test('does not offer translation when thinking text already matches the current locale', () => {
  assert.equal(
    shouldOfferThinkingTranslation('用户只是说了“你好”，应该用中文简洁回复。', 'zh-CN'),
    false
  )
  assert.equal(
    shouldOfferThinkingTranslation('The user only said hello, so answer briefly.', 'en-US'),
    false
  )
})

test('offers translation when thinking text is in the other supported language', () => {
  assert.equal(
    shouldOfferThinkingTranslation('The user only said hello, so answer briefly.', 'zh-CN'),
    true
  )
  assert.equal(
    shouldOfferThinkingTranslation('用户只是说了“你好”，应该用中文简洁回复。', 'en-US'),
    true
  )
})

test('cached translation is displayed without replacing the original text', () => {
  const block: ThinkingBlock = {
    type: 'thinking',
    text: 'The user asked a simple greeting.',
    translatedText: '用户问了一个简单的问候。',
    translatedLocale: 'zh-CN',
    translationVisible: true,
  }

  assert.equal(getThinkingBlockDisplayText(block, 'zh-CN'), '用户问了一个简单的问候。')
  assert.equal(getThinkingBlockDisplayText(block, 'en-US'), 'The user asked a simple greeting.')
})

test('streaming thinking display keeps only the recent tail without mutating completed text', () => {
  const source = Array.from({ length: 260 }, (_item, index) => `line-${index}`).join('\n')

  const streaming = getStreamingThinkingDisplayText(source, {
    streaming: true,
    maxChars: 120,
    maxLines: 12,
  })
  const completed = getStreamingThinkingDisplayText(source, {
    streaming: false,
    maxChars: 120,
    maxLines: 12,
  })

  assert.match(streaming, /^\.\.\.\n/u)
  assert.doesNotMatch(streaming, /line-0/u)
  assert.match(streaming, /line-259$/u)
  assert.equal(streaming.split('\n').length, 13)
  assert.equal(completed, source)
})

test('click resolution toggles cached text before requesting a model translation', () => {
  const block: ThinkingBlock = {
    type: 'thinking',
    text: 'The user asked a simple greeting.',
    translatedText: '用户问了一个简单的问候。',
    translatedLocale: 'zh-CN',
    translationVisible: false,
  }

  assert.deepEqual(resolveThinkingTranslationClick(block, 'zh-CN'), {
    kind: 'show-cached',
  })
  assert.equal(getThinkingTranslationButtonKind(block, 'zh-CN'), 'show-translation')
})

test('visible translations switch back to the persisted original text', () => {
  const block: ThinkingBlock = {
    type: 'thinking',
    text: 'The user asked a simple greeting.',
    translatedText: '用户问了一个简单的问候。',
    translatedLocale: 'zh-CN',
    translationVisible: true,
  }

  assert.deepEqual(resolveThinkingTranslationClick(block, 'zh-CN'), {
    kind: 'show-original',
  })
  assert.equal(getThinkingTranslationButtonKind(block, 'zh-CN'), 'show-original')
})

test('uncached mismatched text requests model translation once', () => {
  const block: ThinkingBlock = {
    type: 'thinking',
    text: 'The user asked a simple greeting.',
  }

  assert.deepEqual(resolveThinkingTranslationClick(block, 'zh-CN'), {
    kind: 'request-model',
    sourceText: 'The user asked a simple greeting.',
  })
  assert.equal(getThinkingTranslationButtonKind(block, 'zh-CN'), 'translate')
})

test('automatic thinking translation only starts for enabled uncached mismatched text', () => {
  const shouldAutoTranslateThinkingBlock = (
    thinkingTranslationUtils as typeof thinkingTranslationUtils & {
      shouldAutoTranslateThinkingBlock?: (
        block: ThinkingBlock,
        locale: 'zh-CN' | 'en-US',
        enabled: boolean
      ) => boolean
    }
  ).shouldAutoTranslateThinkingBlock
  const untranslatedBlock: ThinkingBlock = {
    type: 'thinking',
    text: 'The user asked a simple greeting.',
  }
  const cachedBlock: ThinkingBlock = {
    ...untranslatedBlock,
    translatedText: '用户问了一个简单的问候。',
    translatedLocale: 'zh-CN',
  }
  const matchingLocaleBlock: ThinkingBlock = {
    type: 'thinking',
    text: '用户问了一个简单的问候。',
  }

  assert.equal(typeof shouldAutoTranslateThinkingBlock, 'function')
  assert.equal(shouldAutoTranslateThinkingBlock(untranslatedBlock, 'zh-CN', true), true)
  assert.equal(shouldAutoTranslateThinkingBlock(untranslatedBlock, 'zh-CN', false), false)
  assert.equal(shouldAutoTranslateThinkingBlock(cachedBlock, 'zh-CN', true), false)
  assert.equal(shouldAutoTranslateThinkingBlock(matchingLocaleBlock, 'zh-CN', true), false)
})
