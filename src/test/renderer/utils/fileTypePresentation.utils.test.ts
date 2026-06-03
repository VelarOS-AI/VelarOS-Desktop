/**
 * @test-meta
 * title: 类型展示工具函数
 * summary: 渲染层 · 工具函数工具函数：类型展示的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  getFileExtension,
  getFilePresentationColor,
  getFilePresentationKind,
} from '@velaros/ui-foundation/utils/filePresentation'

test('file presentation detects common media and document types', () => {
  assert.equal(getFilePresentationKind({ fileName: 'chennuo_love_bgm.mp4' }), 'video')
  assert.equal(getFilePresentationKind({ fileName: 'mixdown.MP3' }), 'audio')
  assert.equal(getFilePresentationKind({ fileName: 'report.pdf' }), 'pdf')
  assert.equal(getFilePresentationKind({ fileName: 'table.csv' }), 'csv')
  assert.equal(getFilePresentationKind({ fileName: 'budget.xlsx' }), 'spreadsheet')
  assert.equal(getFilePresentationKind({ fileName: 'slides.pptx' }), 'presentation')
})

test('file presentation gives Word documents a blue accent', () => {
  assert.equal(getFilePresentationColor({ fileName: 'brief.docx' }), '#2563eb')
  assert.equal(
    getFilePresentationColor({
      fileName: 'attachment.bin',
      mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }),
    '#2563eb'
  )
})

test('file presentation prefers explicit media type when extension is weak', () => {
  assert.equal(
    getFilePresentationKind({ fileName: 'attachment.bin', mediaType: 'video/mp4' }),
    'video'
  )
  assert.equal(
    getFilePresentationKind({ fileName: 'attachment', mediaType: 'application/pdf' }),
    'pdf'
  )
})

test('file extension handles paths and hidden files', () => {
  assert.equal(getFileExtension('/tmp/demo/video.MP4'), 'mp4')
  assert.equal(getFileExtension('.env'), '')
  assert.equal(getFileExtension('archive.tar.gz'), 'gz')
})
