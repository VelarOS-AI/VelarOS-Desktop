// 用途：验证保存栏布局、图片的真实解码和预览失败后的外部打开动作。
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import tailwindcss from '@tailwindcss/vite'
import JSZip from 'jszip'
import { chromium } from 'playwright'

import { withRendererBrowser } from '../../../fixtures/rendererBrowser.mjs'

function fileStageOptions() {
  return {
    fixturePath: '/tests/src/renderer/features/workbench/browser/index.html',
    boundaryModules: {
      '@/contexts/GlobalMessageContext':
        'export const useGlobalMessage = () => ({open: notice => { throw Error(notice.title) }})',
      '@/ipc':
        'export const rendererIpc = new Proxy({}, { get: (_, key) => window.fileStageIpc[key] })',
      '@/i18n/core/I18nContext':
        'export const useI18n = () => ({ locale: "en-US", t: key => key })',
      '@/features/codeViewer/CodeViewerDiffPane': 'export const CodeViewerDiffPane = () => null',
      '@/runtime/conversation/projectProductConversationForUi':
        'export const projectConversationWorkerThreadForUi = thread => thread',
      '@/components/shell/RenderErrorBoundary':
        'export const renderErrorSelfHealPort = {}; export const RenderErrorBoundary = () => null',
    },
    plugins: [tailwindcss()],
  }
}

test('keeps the compact save bar below the editor and previews images in file tabs', {
  timeout: 60_000,
}, async () => {
  await withRendererBrowser(fileStageOptions(), async ({ page, url, errors }) => {
    await page.goto(url)
    await page.getByRole('button', { name: 'data.json', exact: true }).click()
    const header = page.locator('header')
    await header.getByRole('tab', { name: /^data\.json\b/ }).waitFor()
    const treeRow = (name) => page.getByRole('button', { name, exact: true })
    assert.equal((await treeRow('App.jsx').boundingBox()).height, 23)
    const reactColor = (row) =>
      row.locator('circle').evaluate((circle) => getComputedStyle(circle).fill)
    assert.equal(await reactColor(treeRow('App.jsx')), 'rgb(129, 94, 70)')
    assert.equal(await reactColor(treeRow('App.tsx')), 'rgb(14, 106, 190)')
    await treeRow('main.py')
      .locator('img')
      .evaluate((img) => img.decode())
    await treeRow('App.jsx').click()
    const jsxTab = header.getByRole('tab', { selected: true, name: /^App\.jsx\b/ })
    assert.equal(await reactColor(jsxTab), await reactColor(treeRow('App.jsx')))
    assert.equal(await jsxTab.evaluate((tab) => getComputedStyle(tab, '::after').height), '2px')
    await jsxTab.press('Delete')
    assert.equal(await header.getByText('Files', { exact: true }).isVisible(), false)
    assert.ok((await header.boundingBox()).height <= 40)
    const editor = page.locator('.cm-content')
    const save = page.getByRole('button', { name: 'codeViewer.save', exact: true })
    await save.waitFor()
    assert.equal(await save.isDisabled(), true)
    const status = page.getByRole('status').filter({ hasText: 'codeViewer.saved' })
    const statusBar = status.locator('..')
    const editorBounds = await page.locator('.cm-scroller').boundingBox()
    const bar = await statusBar.boundingBox()
    const stage = await page.locator('#root').boundingBox()
    assert.ok(bar.y >= editorBounds.y + editorBounds.height)
    assert.ok(bar.height <= 22)
    assert.equal(bar.y + bar.height, stage.y + stage.height)

    await editor.fill('{"changed":true}')
    await page.getByRole('status').filter({ hasText: 'codeViewer.unsaved' }).waitFor()
    await editor.press('ControlOrMeta+s')
    await status.waitFor()
    assert.equal(
      await page.evaluate(() => window.fileStageProof.savedContent()),
      '{"changed":true}'
    )

    await page.getByRole('button', { name: 'diagram.SVG', exact: true }).click()
    const image = page.getByRole('img', { name: 'diagram.SVG', exact: true })
    await image.evaluate((element) => element.decode())
    const size = await image.boundingBox()
    assert.ok(size.height < 360 && size.height > 100)
    assert.ok(Math.abs(size.height - 2 * size.width) < 1)
    assert.equal(await save.count(), 0)
    const imageUrl = await image.getAttribute('src')
    await page.getByRole('tab', { name: /^data\.json\b/ }).click()
    await status.waitFor()
    const canReadOldUrl = await page.evaluate(
      async (src) =>
        fetch(src).then(
          () => true,
          () => false
        ),
      imageUrl
    )
    assert.equal(canReadOldUrl, false)
    await page.getByRole('tab', { name: /^diagram\.SVG\b/ }).click()
    await image.evaluate((element) => element.decode())

    await page.getByRole('button', { name: 'image.png', exact: true }).click()
    const png = page.getByRole('img', { name: 'image.png', exact: true })
    await png.evaluate((element) => element.decode())
    assert.equal(await png.evaluate((element) => element.naturalWidth), 1)

    await page.getByRole('button', { name: 'invalid.png', exact: true }).click()
    await page.getByText('codeViewer.previewRenderFailed', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'codeViewer.previewOpenExternally' }).click()
    const opened = await page.evaluate(() => window.fileStageProof.opened)
    assert.equal(opened.length, 1)
    assert.match(opened[0], /[/\\]invalid\.png$/)
    const selected = header.getByRole('tab', { selected: true })
    await selected.press('Home')
    assert.match(await selected.innerText(), /^data\.json/)
    await selected.press('ArrowRight')
    assert.match(await selected.innerText(), /^diagram\.SVG/)
    await selected.press('Delete')
    assert.equal(await header.getByRole('tab').count(), 3)
    assert.equal(await header.getByRole('button', { name: 'Hide files' }).isVisible(), true)
    assert.deepEqual(errors, [])
  })
})

test('preview preserves the draft or reading focus only in the same session', {
  timeout: 60_000,
}, async () => {
  await withRendererBrowser(
    {
      fixturePath: '/tests/src/renderer/features/workbench/browser/index.html',
      boundaryModules: {
        '@/features/workbench/ProjectFileStage': 'export const ProjectFileStage = () => null',
        '@/features/workbench/WorkbenchStage': 'export const WorkbenchStage = () => null',
      },
    },
    async ({ page, url, errors }) => {
      await page.setViewportSize({ width: 901, height: 700 })
      await page.goto(url + '?focus')
      const draft = page.getByRole('textbox', { name: 'Draft' })
      const notes = page.getByRole('link', { name: 'Notes' })
      const close = page.getByRole('button', { name: 'Close' })
      const collapsed = () => page.locator('[data-collapsed]').getAttribute('data-collapsed')
      await draft.focus()
      await draft.evaluate((el) => {
        el.setSelectionRange(36, 48, 'backward')
        el.scrollTop = 42
      })
      assert.equal(await collapsed(), 'false')
      await notes.click()
      assert.equal(await collapsed(), 'true')
      await page.setViewportSize({ width: 900, height: 700 })
      assert.equal(await collapsed(), 'true')
      await page.setViewportSize({ width: 901, height: 700 })
      await close.click()
      assert.equal(await collapsed(), 'false')
      assert.deepEqual(
        await draft.evaluate((el) => [
          document.activeElement === el,
          el.selectionStart,
          el.selectionEnd,
          el.selectionDirection,
          el.scrollTop,
        ]),
        [true, 36, 48, 'backward', 42]
      )
      await draft.press('Tab')
      await notes.press('Enter')
      await close.click()
      assert.equal(await notes.evaluate((el) => document.activeElement === el), true)
      await draft.focus()
      await notes.click()
      const next = page.getByRole('button', { name: 'Next' })
      await next.click()
      assert.equal(await next.evaluate((el) => document.activeElement === el), true)
      assert.deepEqual(errors, [])
    }
  )
})

async function sampleDocx() {
  const zip = new JSZip()
  zip.file(
    '[Content_Types].xml',
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  </Types>`
  )
  zip.file(
    '_rels/.rels',
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
    <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  </Relationships>`
  )
  const pages = ['First', 'Second', 'Third'].map(
    (text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`
  )
  zip.file(
    'word/document.xml',
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
    <w:body>${pages.join('<w:p><w:r><w:br w:type="page"/></w:r></w:p>')}
      <w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>
    </w:body>
  </w:document>`
  )
  return zip.generateAsync({ type: 'base64' })
}

test('restores each session’s file tabs and mounts the installed Office generation for a document', {
  timeout: 60_000,
}, async () => {
  await withRendererBrowser(fileStageOptions(), async ({ page, url, errors }) => {
    await page.goto(url + '?sessions')
    const button = (name) => page.getByRole('button', { name, exact: true })
    const switchSession = button('Switch')
    await switchSession.waitFor()
    await page.evaluate(
      (docx) => {
        window.fileStageProof.docx = docx
        document.querySelector('#root').style.cssText = 'display:flex;width:1000px;height:700px'
      },
      await sampleDocx()
    )

    const editor = page.locator('.cm-content')
    await button('/workspace/data.json').click()
    await editor.fill('draft A')
    await page.getByText('codeViewer.unsaved').waitFor()
    await button('/workspace/saved.txt').click()
    await page.getByText('codeViewer.saved').waitFor()
    await button('/local/test.docx').click()
    const viewer = page.locator('iframe[title="test.docx"]')
    await viewer.waitFor()
    assert.equal(
      await viewer.getAttribute('src'),
      'velaros-feature://00000000-0000-4000-8000-000000000001/resources/office/preview/index.html'
    )
    const pane = viewer.locator('..')
    for (const width of [1000, 1190, 980]) {
      await page.locator('#root').evaluate((el, width) => {
        el.style.width = width + 'px'
      }, width)
      const [frame, host] = await Promise.all([viewer.boundingBox(), pane.boundingBox()])
      assert.ok(frame && host && frame.width > 0 && frame.width <= host.width + 1)
    }

    const tabs = page.getByRole('tab')
    const selected = page.getByRole('tab', { selected: true })
    await switchSession.click()
    assert.equal(await tabs.count(), 0)
    await button('/local/image.png').click()
    const image = page.getByRole('img', { name: 'image.png' })
    await image.waitFor()
    await switchSession.click()
    await viewer.waitFor()
    assert.deepEqual(await tabs.allInnerTexts(), ['data.json', 'saved.txt', 'test.docx'])
    assert.equal(await selected.innerText(), 'test.docx')
    assert.equal(await button('workbench.toggleFileTree').getAttribute('aria-pressed'), 'false')
    await tabs.nth(0).click()
    assert.equal(await editor.innerText(), 'draft A')
    await tabs.nth(1).click()
    assert.equal(await editor.innerText(), '{}')
    await tabs.nth(2).click()
    await switchSession.click()
    await image.waitFor()
    assert.equal(await tabs.count(), 1)

    // 关闭还在恢复的标签，迟到的读取不能重新打开或抢占焦点。
    await page.evaluate(() => {
      const read = window.fileStageIpc.chat.readLocalAttachmentFile
      window.fileStageIpc.chat.readLocalAttachmentFile = (request) =>
        new Promise((resolve) => {
          window.fileStageProof.resume = () => resolve(read(request))
        })
    })
    await switchSession.click()
    await page.waitForFunction(() => !!window.fileStageProof.resume)
    await selected.press('Delete')
    await page.evaluate(() => window.fileStageProof.resume())
    await editor.waitFor()
    assert.equal(await selected.innerText(), 'saved.txt')
    assert.equal(await tabs.count(), 2)
    assert.deepEqual(errors, [])
  })
})

test('the independent Office viewer keeps all DOCX pages scrollable after resizing', {
  timeout: 60_000,
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-docx-layout-'))
  let browser
  try {
    // 与归档打包相同的生产模式。隔离 Bun 测试的 NODE_ENV，避免生成针对开发版 React 的 JSX。
    await promisify(execFile)(
      'node',
      [
        '--input-type=module',
        '--eval',
        `
      import { buildOfficePreview } from './scripts/build/officePreview.mjs'
      await buildOfficePreview(process.cwd(), process.argv[1])
    `,
        directory,
      ],
      {
        cwd: fileURLToPath(new URL('../../../../../../', import.meta.url)),
        env: { ...process.env, NODE_ENV: 'production' },
      }
    )
    browser = await chromium.launch({ headless: true })
    const page = await browser.newPage()
    await page.route('https://office.test/preview/index.html', (route) =>
      route.fulfill({ path: join(directory, 'index.html') })
    )
    await page.route('https://office.test/preview/preview.js', (route) =>
      route.fulfill({ path: join(directory, 'preview.js') })
    )
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('https://desktop.test/', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<iframe title="Office" style="width:1000px;height:700px" src="https://office.test/preview/index.html"></iframe>',
      })
    )
    await page.goto('https://desktop.test/')
    const frame = page.locator('iframe')
    const preview = page.frameLocator('iframe')
    await frame.evaluate(
      (element, docx) => {
        const buffer = Uint8Array.fromBase64(docx).buffer
        element.contentWindow.postMessage(
          {
            type: 'velaros:office-preview',
            kind: 'docx',
            label: 'test.docx',
            locale: 'en-US',
            buffer,
          },
          'https://office.test',
          [buffer]
        )
      },
      await sampleDocx()
    )
    const viewer = preview.locator('.docx-fit-viewer')
    await viewer.getByText('Third').waitFor({ timeout: 15000 })
    assert.equal(await preview.locator('[part="toolbar"]').isVisible(), false)
    for (const width of [1000, 1190, 980]) {
      await frame.evaluate((element, width) => {
        element.style.width = width + 'px'
      }, width)
      const sizes = await viewer.evaluate(async (el) => {
        const measured = new Set()
        for (let i = 0; i < 18; i++) {
          await new Promise(requestAnimationFrame)
          if (i < 4) continue
          measured.add([el.clientWidth, el.scrollWidth, el.clientHeight, el.scrollHeight].join(','))
        }
        return [...measured]
      })
      assert.equal(sizes.length, 1)
      const [clientWidth, scrollWidth, clientHeight, scrollHeight] = sizes[0].split(',').map(Number)
      assert.equal(scrollWidth, clientWidth)
      assert.ok(scrollHeight > clientHeight)
    }
    await viewer.evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
    assert.ok(await viewer.evaluate((el) => el.scrollTop > 0))
    assert.deepEqual(errors, [])
  } finally {
    try {
      await browser?.close()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
})

test('chat source links open the clean path, reveal the line again and color the C source', {
  timeout: 60_000,
}, async () => {
  await withRendererBrowser(fileStageOptions(), async ({ page, url, errors }) => {
    await page.goto(url + '?sources')
    await page.evaluate(() => {
      document.querySelector('#root').style.cssText = 'display:flex;width:1100px;height:480px'
      const body = Array.from({ length: 98 }, (_, i) => `return send(${i + 2}, "ok"); /* bytes */`)
      const content = ['int main(void) {', ...body, '}'].join('\n')
      window.fileStageIpc.project.readProjectFile = async ({ path }) => {
        if (path !== 'main.c') throw Error(path)
        return { ok: true, data: { path, content, revision: 'v1', truncated: false } }
      }
      window.fileStageIpc.chat.readLocalAttachmentFile = async ({ path }) => {
        if (path !== '/local/main.c') throw Error(path)
        return { ok: true, data: { name: 'main.c', data: new TextEncoder().encode(content) } }
      }
    })
    const link = page.getByRole('link', { name: /板端/ })
    const appearance = await link.locator('code').evaluate((el) => {
      const code = getComputedStyle(el),
        link = getComputedStyle(el.closest('a'))
      return [
        code.color === link.color,
        code.font === link.font,
        code.paddingLeft,
        code.backgroundColor,
      ]
    })
    assert.deepEqual(appearance, [true, true, '0px', 'rgba(0, 0, 0, 0)'])
    const inView = (line) =>
      page.waitForFunction((n) => {
        const row = [...document.querySelectorAll('.cm-line')].find((el) =>
          el.textContent.includes(`send(${n},`)
        )
        if (!row) return false
        const bounds = row.getBoundingClientRect(),
          view = row.closest('.cm-scroller').getBoundingClientRect()
        return bounds.top >= view.top && bounds.bottom <= view.bottom
      }, line)
    await link.click()
    await inView(54)
    const line = page.locator('.cm-line').filter({ hasText: 'send(54,' })
    const colors = await line
      .locator('span')
      .evaluateAll((els) =>
        Object.fromEntries(els.map((el) => [el.textContent, getComputedStyle(el).color]))
      )
    const tokens = ['return', 'send', '54', '"ok"', '/* bytes */']
    assert.ok(
      tokens.every((token) => colors[token]),
      JSON.stringify(colors)
    )
    assert.equal(new Set(tokens.map((token) => colors[token])).size, tokens.length)
    await page.locator('.cm-scroller').evaluate((el) => {
      el.scrollTop = 0
    })
    await inView(2)
    await link.click()
    await inView(54)
    await page.getByRole('link', { name: '项目第 12 行' }).click()
    await inView(12)
    await page.locator('.cm-content').press('End')
    await page.keyboard.insertText(' /* edited */')
    await page.getByText('codeViewer.unsaved').waitFor()
    await page.getByRole('link', { name: '项目第 54 行' }).click()
    await inView(54)
    assert.ok(await page.getByText('codeViewer.unsaved').isVisible())
    assert.deepEqual(errors, [])
  })
})

test('a file with competing previewers waits for a choice and retires a disabled default', {
  timeout: 60000,
}, async () => {
  await withRendererBrowser(fileStageOptions(), async ({ page, url, errors }) => {
    await page.goto(`${url}?conflict`)
    const open = page.getByRole('button', { name: '/local/image.png', exact: true })
    await open.click()
    const choices = page.getByRole('group', { name: 'codeViewer.choosePreview' })
    await choices.waitFor()
    const reads = () => page.evaluate(() => window.fileStageProof.reads)
    assert.deepEqual(await reads(), [])
    assert.deepEqual(await choices.getByRole('button').allTextContents(), [
      'fixture.preview',
      'codeViewer.imagePreview',
    ])
    await choices.getByLabel('codeViewer.rememberPreview').check()
    await choices.getByRole('button', { name: 'fixture.preview' }).click()
    const preview = page.getByText('Fixture preview of image.png')
    await preview.waitFor()
    assert.deepEqual(await reads(), ['/local/image.png'])
    await page.getByRole('tab', { selected: true }).press('Delete')
    await open.click()
    await preview.waitFor()
    await page.evaluate(() =>
      window.fileStageIpc.settings.publish(
        [
          { id: '@velaros-ai/skill-project', installed: true, enabled: true },
          { id: 'fixture', installed: true, enabled: false },
        ],
        { kind: 'activation', id: 'fixture', enabled: false }
      )
    )
    await page.getByRole('img', { name: 'image.png' }).waitFor()
    assert.equal(await preview.count(), 0)
    assert.equal(await choices.count(), 0)
    assert.deepEqual(errors, [])
  })
})
