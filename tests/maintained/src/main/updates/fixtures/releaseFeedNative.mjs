import assert from 'node:assert/strict'
import { ReleaseFeedServer } from '../../../../../../src/main/platform/application/services/ReleaseFeedServer.ts'

// 使用 Electron 主进程对应的 Node HTTP/stream 语义校验截断连接。
let bodyCancelled = false
const feed = new ReleaseFeedServer({
  fetchSoftwareReleaseArtifact: async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array([1])) },
    cancel() { bodyCancelled = true },
  })),
}, {
  baseUrl: 'https://updates.example.test',
  catalog: {
    product: 'desktop', channel: 'stable', updatePolicy: 'optional',
    artifacts: [{
      id: 'package', fileName: 'update.zip', artifactRole: 'update-package', format: 'zip',
      version: '1.0.0', channel: 'stable', platform: 'darwin', arch: 'arm64',
      sha256: '0'.repeat(64), sizeBytes: 7, signatureStatus: 'notarized',
      attestationVerified: true, isCurrent: true, softwareProduct: 'desktop',
      downloadPath: '/v1/releases/download/package',
    }],
  },
})

const url = await feed.listen()
try {
  const response = await fetch(`${url}update.zip`)
  const reading = response.arrayBuffer().then(() => false, () => true)
  await feed.close()
  assert.equal(bodyCancelled, true)
  assert.equal(await reading, true)
  process.stdout.write('native update transfer cancellation verified\n')
} finally {
  await feed.close()
}
