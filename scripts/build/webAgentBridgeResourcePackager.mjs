// 用途：把经过版本校验的网页 Agent 扩展制品封装为 Desktop 资源插件运行时。
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'

import JSZip from 'jszip'

const ExtensionSourceEntries = Object.freeze([
  'manifest.json',
  'background.js',
  'popup.css',
  'popup.html',
  'popup.js',
  'content',
  'protocol',
  'providers',
])

export class WebAgentBridgeResourcePackager {
  constructor({ packageRoot, plugin, resourceInput }) {
    this.packageRoot = packageRoot
    this.extensionRoot = resolve(packageRoot, 'extension')
    this.plugin = plugin
    this.resourceInput = resourceInput
  }

  async package() {
    await mkdir(this.extensionRoot, { recursive: true })
    await this.materializeExtension()

    const manifest = JSON.parse(
      await readFile(resolve(this.extensionRoot, 'manifest.json'), 'utf8')
    )
    this.assertCompatibleManifest(manifest)
    await this.writeRuntimeManifest()
  }

  async materializeExtension() {
    if (this.resourceInput.kind === 'source') {
      await Promise.all(
        ExtensionSourceEntries.map((entry) =>
          cp(
            resolve(this.resourceInput.path, entry),
            resolve(this.extensionRoot, entry),
            { recursive: true }
          )
        )
      )
      return
    }

    const archive = await JSZip.loadAsync(
      await readFile(this.resourceInput.path)
    )
    for (const entry of Object.values(archive.files)) {
      const targetPath = this.resolveArchiveEntry(
        entry.unsafeOriginalName ?? entry.name
      )
      if (entry.dir) {
        await mkdir(targetPath, { recursive: true })
        continue
      }
      await mkdir(dirname(targetPath), { recursive: true })
      await writeFile(targetPath, await entry.async('nodebuffer'))
    }
  }

  resolveArchiveEntry(entryName) {
    const normalizedName = entryName.replaceAll('\\', '/')
    const segments = normalizedName.split('/').filter(Boolean)
    if (
      normalizedName.startsWith('/') ||
      segments.includes('..') ||
      segments.length === 0
    ) {
      throw new Error(`Invalid Extension archive entry: ${entryName}`)
    }

    const targetPath = resolve(this.extensionRoot, ...segments)
    if (!targetPath.startsWith(`${this.extensionRoot}${sep}`)) {
      throw new Error(`Extension archive entry escapes package root: ${entryName}`)
    }
    return targetPath
  }

  assertCompatibleManifest(manifest) {
    if (
      manifest.manifest_version !== 3 ||
      manifest.version !== this.plugin.version
    ) {
      throw new Error(
        `Chrome 扩展版本 ${manifest.version ?? 'unknown'} 与插件版本 ${this.plugin.version} 不一致`
      )
    }
  }

  async writeRuntimeManifest() {
    await writeFile(
      resolve(this.packageRoot, 'package.json'),
      `${JSON.stringify(
        {
          name: '@velaros-internal/web-agent-bridge-runtime',
          version: this.plugin.version,
          private: true,
          velaros: {
            pluginId: 'web-agent-bridge',
            audience: 'authorized',
            extensionManifest: 'extension/manifest.json',
            protocolVersion: 1,
            providers: ['chatgpt'],
            requiredAccountFeature: 'webAgentBridge',
          },
        },
        null,
        2
      )}\n`
    )
  }
}
