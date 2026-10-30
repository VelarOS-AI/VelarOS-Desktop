// 用途：在真实隐藏 Electron 窗口测试已安装 PPTX 补丁的布局。
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { app, BrowserWindow } from 'electron'
import { build } from 'esbuild'

const directory = process.argv[2]
app.setPath('userData', join(directory, 'user-data'))
app.on('window-all-closed', () => {})
app
  .whenReady()
  .then(async () => {
    let window
    try {
      const pptxRoot = dirname(fileURLToPath(import.meta.resolve('@file-viewer/pptx')))
      await build({
        stdin: {
          contents: await readFile(new URL('./pptx-chart-layout.page.js', import.meta.url), 'utf8'),
          resolveDir: resolve('.'),
        },
        alias: {
          '@chart-test-entry': join(pptxRoot, 'chart.js'),
          '@chart-test-styles': join(pptxRoot, 'styles.js'),
        },
        bundle: true,
        platform: 'browser',
        format: 'iife',
        outfile: join(directory, 'page.js'),
        logLevel: 'silent',
      })
      await writeFile(
        join(directory, 'index.html'),
        '<html><body><script src="page.js"></script></body></html>'
      )
      window = new BrowserWindow({
        show: false,
        width: 1200,
        height: 900,
        webPreferences: { backgroundThrottling: false },
      })
      await window.loadFile(join(directory, 'index.html'))
      const checks = await window.webContents.executeJavaScript('window.runChartRegression()')
      for (const check of checks)
        for (const label of check.labels) {
          assert.equal(label.fontSize, '24px', `${check.phase}: font size changed`)
          assert.match(label.fontFamily, /^serif(?:,|$)/u, `${check.phase}: font family changed`)
          assert(
            Math.min(label.left, label.top, label.right, label.bottom) >= -1,
            `${check.phase}: clipped ${JSON.stringify(label)}`
          )
        }
      console.info(
        `PPTX_CHART_LAYOUT_PASS ${JSON.stringify({ phases: checks.length, labels: checks.reduce((n, c) => n + c.labels.length, 0) })}`
      )
      app.exit(0)
    } catch (error) {
      console.error(error)
      app.exit(1)
    } finally {
      if (window && !window.isDestroyed()) window.destroy()
    }
  })
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
