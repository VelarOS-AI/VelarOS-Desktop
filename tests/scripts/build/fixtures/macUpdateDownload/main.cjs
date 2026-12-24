// 用途：用真实 Electron MacUpdater 从本地构建清单下载 ZIP，核对送入原生安装准备阶段的字节。
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { createReadStream } = require('node:fs')
const { readFile, stat } = require('node:fs/promises')
const { createServer } = require('node:http')
const { basename, join } = require('node:path')
const { pipeline } = require('node:stream/promises')
const { app } = require('electron')
const { MacUpdater } = require('electron-updater')
const { DownloadedUpdateHelper } = require('electron-updater/out/DownloadedUpdateHelper.js')
const yaml = require('js-yaml')

async function verifyDownload() {
  const [media, cache] = process.argv.slice(-2)
  const bytes = await readFile(join(media, 'latest-mac.yml'))
  const file = yaml.load(bytes.toString()).files.find(({ url }) => url.endsWith('.zip'))
  assert(file && file.url === basename(file.url))
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://127.0.0.1').pathname
    if (path === '/latest-mac.yml') response.end(bytes)
    else if (path === `/${file.url}`) {
      response.writeHead(200, { 'Content-Length': file.size })
      void pipeline(createReadStream(join(media, file.url)), response).catch(() => {
        response.destroy()
      })
    } else response.writeHead(404).end()
  })
  await new Promise((ready, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', ready)
  })
  try {
    // 仅把下载缓存隔离到测试工作目录，网络、清单解析与 SHA-512 交给 MacUpdater。
    class LocalMacUpdater extends MacUpdater {
      constructor() {
        super()
        this.downloadedUpdateHelper = new DownloadedUpdateHelper(cache)
      }
    }
    const updater = new LocalMacUpdater()
    updater.logger = null
    updater.forceDevUpdateConfig = true
    updater.autoDownload = false
    updater.autoInstallOnAppQuit = false
    updater.disableDifferentialDownload = true
    updater.setFeedURL({ provider: 'generic', url: `http://127.0.0.1:${server.address().port}/` })
    let downloaded
    updater.once('update-downloaded', (event) => {
      downloaded = event.downloadedFile
    })
    assert.equal((await updater.checkForUpdates())?.isUpdateAvailable, true)
    await updater.downloadUpdate()
    assert.equal(basename(downloaded), file.url)
    assert.equal((await stat(downloaded)).size, file.size)
    const hash = createHash('sha512')
    for await (const chunk of createReadStream(downloaded)) hash.update(chunk)
    assert.equal(hash.digest('base64'), file.sha512)
    console.log(`MacUpdater verified ${file.url} ${file.size} B`)
  } finally {
    server.close()
  }
}

app.whenReady()
  .then(verifyDownload)
  .then(
    () => app.exit(0),
    (error) => {
      console.error(error)
      app.exit(1)
    }
  )
