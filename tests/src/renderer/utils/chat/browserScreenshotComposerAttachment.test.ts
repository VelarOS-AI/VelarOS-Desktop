import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import {
  attachBrowserScreenshotToCurrentComposer,
  buildBrowserScreenshotComposerAttachment,
} from '../../../../../src/renderer/src/utils/chat/browserScreenshotComposerAttachment.utils'
import { mergeChatComposerFiles } from '../../../../../src/renderer/src/utils/chat/chatComposer.utils'

const screenshot = {
  url: 'https://example.com',
  path: '/workspace/artifacts/screenshots/browser-1.png',
  relativePath: 'artifacts/screenshots/browser-1.png',
  width: 1440,
  height: 900,
  bytes: 2048,
  capturedAt: 42,
}

void describe('browser screenshot composer attachment', () => {
  void test('projects a captured browser PNG onto the existing local attachment contract', () => {
    const attachment = buildBrowserScreenshotComposerAttachment(screenshot)

    assert.deepEqual(attachment, {
      id: 'browser-screenshot:42:artifacts/screenshots/browser-1.png',
      kind: 'image',
      name: 'browser-1.png',
      mediaType: 'image/png',
      path: '/workspace/artifacts/screenshots/browser-1.png',
      size: 2048,
    })
  })

  void test('keeps existing files and de-duplicates incoming screenshot files', () => {
    const existing = new File(['notes'], 'notes.txt', { type: 'text/plain', lastModified: 1 })
    const captured = new File(['png'], 'browser-1.png', {
      type: 'image/png',
      lastModified: 2,
    })

    const files = mergeChatComposerFiles([existing], [captured, existing, captured])

    assert.deepEqual(files, [existing, captured])
  })

  void test('does not attach after the user switches sessions while the image is loading', async () => {
    let activeSessionId = 'session-1'
    let attachCount = 0
    const file = new File(['png'], 'browser-1.png', { type: 'image/png' })

    const didAttach = await attachBrowserScreenshotToCurrentComposer({
      targetSessionId: 'session-1',
      screenshot,
      getActiveSessionId: () => activeSessionId,
      readAttachmentFile: async () => {
        activeSessionId = 'session-2'
        return { file }
      },
      attachFiles: () => {
        attachCount += 1
        return true
      },
    })

    assert.equal(didAttach, false)
    assert.equal(attachCount, 0)
  })

  void test('wires capture completion to the current composer without sending it', () => {
    const actionSource = readFileSync(
      new URL(
        '../../../../../src/renderer/src/features/browser/hooks/useBrowserPageStageActions.ts',
        import.meta.url
      ),
      'utf8'
    )
    const chatPageSource = readFileSync(
      new URL(
        '../../../../../src/renderer/src/features/workbench/ExecutionWorkbench.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const composerSurfaceSource = readFileSync(
      new URL(
        '../../../../../src/renderer/src/features/chat/hooks/useChatPageComposerSurface/index.ts',
        import.meta.url
      ),
      'utf8'
    )

    assert.match(
      actionSource,
      /onScreenshotCapturedLatest\.current\(targetSessionId, screenshot\)/u
    )
    assert.match(chatPageSource, /readAttachmentFile: readLocalAttachmentFile/u)
    assert.match(chatPageSource, /attachFiles: composer\.attachFiles/u)
    assert.match(composerSurfaceSource, /mergeChatComposerFiles\(attachments\.files, files\)/u)
    assert.match(composerSurfaceSource, /getChatComposerDraftLimitViolation\(/u)
    assert.doesNotMatch(chatPageSource, /sendMessage\(/u)
  })
})
