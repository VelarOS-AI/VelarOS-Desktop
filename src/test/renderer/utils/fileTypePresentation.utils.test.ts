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
  getFilePresentationVariant,
} from '@velaros/ui/utils/filePresentation'

test('file presentation detects common media and document types', () => {
  assert.equal(getFilePresentationKind({ fileName: 'chennuo_love_bgm.mp4' }), 'video')
  assert.equal(getFilePresentationKind({ fileName: 'mixdown.MP3' }), 'audio')
  assert.equal(getFilePresentationKind({ fileName: 'report.pdf' }), 'pdf')
  assert.equal(getFilePresentationKind({ fileName: 'table.csv' }), 'csv')
  assert.equal(getFilePresentationKind({ fileName: 'budget.xlsx' }), 'spreadsheet')
  assert.equal(getFilePresentationKind({ fileName: 'slides.pptx' }), 'presentation')
})

test('file presentation variant distinguishes common code languages', () => {
  assert.equal(getFilePresentationVariant({ fileName: 'app.ts' }), 'typescript')
  assert.equal(getFilePresentationVariant({ fileName: 'App.tsx' }), 'tsx')
  assert.equal(getFilePresentationVariant({ fileName: 'index.js' }), 'javascript')
  assert.equal(getFilePresentationVariant({ fileName: 'Component.jsx' }), 'jsx')
  assert.equal(getFilePresentationVariant({ fileName: 'package.json' }), 'json')
  assert.equal(getFilePresentationVariant({ fileName: 'README.md' }), 'markdown')
  assert.equal(getFilePresentationVariant({ fileName: 'styles.css' }), 'css')
  assert.equal(getFilePresentationVariant({ fileName: 'page.html' }), 'html')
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

test('file presentation gives plain and generic files a blue accent instead of muted gray', () => {
  assert.equal(getFilePresentationColor({ fileName: 'hello.txt' }), '#2563eb')
  assert.equal(getFilePresentationColor({ fileName: 'unknown-file' }), '#2563eb')
})

test('file presentation gives TypeScript and JSON distinct accents', () => {
  assert.equal(getFilePresentationColor({ fileName: 'app.ts' }), '#3178c6')
  assert.equal(getFilePresentationColor({ fileName: 'package.json' }), '#cbaf31')
  assert.equal(getFilePresentationColor({ fileName: 'README.md' }), '#519aba')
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
