import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { build } from 'esbuild'
import JSZip from 'jszip'
import { _electron as electron } from 'playwright'
import { x as extract } from 'tar'

import { buildOfficePreview } from '../../../scripts/build/officePreview.mjs'
import { nativeTarget, officialPlugin } from '../../../scripts/build/officialPlugins.mjs'

test('官方 Office 归档在独立 Electron 来源中预览实际 DOCX', { timeout: 60000 }, async () => {
  const repo = fileURLToPath(new URL('../../../', import.meta.url))
  const directory = await mkdtemp(join(tmpdir(), 'velaros-office-view-'))
  const generation = randomUUID()
  const text = 'VelarOS Office document preview'
  const zip = new JSZip()
  zip.file(
    '[Content_Types].xml',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
  )
  zip.file(
    '_rels/.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
  )
  zip.file(
    'word/document.xml',
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`
  )
  let app
  try {
    const archives = process.env.VELAROS_TEST_OFFICIAL_ARCHIVES
    if (archives) {
      const { manifest } = await officialPlugin(repo, 'office')
      const file = join(archives, `office-${nativeTarget}-${manifest.version}.tar.gz`)
      await extract({ file, cwd: directory, strip: 2, strict: true }, [
        'resources/office/preview/index.html',
        'resources/office/preview/preview.js',
      ])
    } else {
      await buildOfficePreview(repo, join(directory, 'preview'))
    }
    // Electron 主进程从临时目录启动，只注入当前归档根目录。协议、CSP 与预览代码走生产路径。
    const fixture = fileURLToPath(new URL('./office-feature-preview.fixture.ts', import.meta.url))
    const main = join(directory, 'fixture.cjs')
    await build({
      entryPoints: [fixture],
      outfile: main,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      external: ['electron'],
    })
    const origin = `velaros-feature://${generation}`
    await writeFile(
      join(directory, 'host.html'),
      `<meta http-equiv="Content-Security-Policy" content="frame-src velaros-feature:"><iframe sandbox="allow-scripts allow-same-origin" src="${origin}/preview/index.html"></iframe>`
    )
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    app = await electron.launch({ args: [main, directory, generation], env })
    const page = await app.firstWindow()
    await page.waitForLoadState('load')
    const frame = page.frames().find((candidate) => candidate.url().startsWith(origin))
    assert.ok(frame)
    const bytes = await zip.generateAsync({ type: 'uint8array' })
    await page.evaluate(
      ({ origin, bytes }) => {
        const buffer = Uint8Array.from(bytes).buffer
        document.querySelector('iframe').contentWindow.postMessage(
          {
            type: 'velaros:office-preview',
            buffer,
            kind: 'docx',
            label: 'example.docx',
            locale: 'en-US',
          },
          origin,
          [buffer]
        )
      },
      { origin, bytes: [...bytes] }
    )
    await frame.getByText(text, { exact: true }).first().waitFor({ timeout: 15000 })
    assert.equal(await frame.evaluate(() => typeof window.require), 'undefined')
  } finally {
    try {
      await app?.close()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
})
