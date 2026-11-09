// 用途：用消费的固定 Platform 快照回放旧地址附着、排队导航与重定向竞态。
import assert from 'node:assert/strict'
import http from 'node:http'
import { join } from 'node:path'

import { app, BrowserWindow } from 'electron'

import { createElectronBrowserRuntime } from '@velaros-ai/capabilities/browser/electron'

const directory = process.argv[2]
app.setPath('userData', join(directory, 'user-data'))
app.on('window-all-closed', () => {})
app
  .whenReady()
  .then(async () => {
    const server = http.createServer((request, response) => {
      if (request.url === '/redirect') {
        response.writeHead(302, { location: '/b' })
        response.end()
        return
      }
      response.writeHead(200, { 'content-type': 'text/html' })
      response.end(`<html><title>${request.url}</title><body>${request.url}</body></html>`)
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${server.address().port}`
    const runtime = createElectronBrowserRuntime()
    const window = new BrowserWindow({
      show: false,
      webPreferences: { backgroundThrottling: false },
    })
    const context = (path) => ({ url: `${base}${path}`, workspaceRoot: directory })
    const navigations = []
    window.webContents.on('did-navigate', (_event, url) => navigations.push(url))
    let exitCode = 0
    try {
      await window.loadURL(`${base}/a`)
      await runtime.presentPage('regression', context('/a'), window.webContents.id)
      for (const [from, to] of [
        ['/a', '/b'],
        ['/b', '/a'],
      ]) {
        const navigation = runtime.navigatePage('regression', context(from), {
          action: 'goto',
          url: `${base}${to}`,
        })
        const stalePresentation = runtime.presentPage(
          'regression',
          context(from),
          window.webContents.id
        )
        await Promise.all([navigation, stalePresentation])
        assert.equal(
          window.webContents.getURL(),
          `${base}${to}`,
          'stale queued presentation must not navigate back'
        )
        const count = navigations.length
        for (let i = 0; i < 6; i++)
          await runtime.presentPage('regression', context(i % 2 ? to : from), window.webContents.id)
        await runtime.setViewport('regression', context(from), {
          width: 800,
          height: 600,
          mobile: false,
        })
        assert.equal(window.webContents.getURL(), `${base}${to}`)
        assert.equal(
          navigations.length,
          count,
          'repeated attachment and viewport sync must not reload'
        )
      }
      await runtime.navigatePage('regression', context('/a'), {
        action: 'goto',
        url: `${base}/redirect`,
      })
      const count = navigations.length
      await runtime.presentPage('regression', context('/redirect'), window.webContents.id)
      assert.equal(window.webContents.getURL(), `${base}/b`)
      assert.equal(navigations.length, count, 'redirect source must not be replayed')
      console.info(`NAVIGATION_STABILITY_PASS ${JSON.stringify({ navigations })}`)
    } catch (error) {
      console.error(error)
      exitCode = 1
    } finally {
      await runtime.closeSession('regression')
      runtime.dispose()
      if (!window.isDestroyed()) window.destroy()
      await new Promise((resolve) => server.close(resolve))
      app.exit(exitCode)
    }
  })
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
