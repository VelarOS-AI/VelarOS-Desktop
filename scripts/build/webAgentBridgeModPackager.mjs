// 用途：把经过版本校验的网页 Agent 扩展制品封装为随 Desktop 交付的 Mod 产物。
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

export const WebAgentBridgeMod = Object.freeze({
  id: 'velaros.web-agent-bridge',
  version: '0.8.1',
})

export class WebAgentBridgeModPackager {
  constructor({ packageRoot, mod = WebAgentBridgeMod, resourceInput }) {
    this.packageRoot = packageRoot
    this.extensionRoot = resolve(packageRoot, 'extension')
    this.mod = mod
    this.resourceInput = resourceInput
  }

  async package() {
    await mkdir(this.extensionRoot, { recursive: true })
    await this.materializeExtension()

    const manifest = JSON.parse(
      await readFile(resolve(this.extensionRoot, 'manifest.json'), 'utf8')
    )
    this.assertCompatibleManifest(manifest)
    await this.writeModManifest()
  }

  async materializeExtension() {
    if (this.resourceInput.kind === 'source') {
      await Promise.all(
        ExtensionSourceEntries.map((entry) =>
          cp(resolve(this.resourceInput.path, entry), resolve(this.extensionRoot, entry), {
            recursive: true,
          })
        )
      )
      return
    }

    const archive = await JSZip.loadAsync(await readFile(this.resourceInput.path))
    for (const entry of Object.values(archive.files)) {
      const targetPath = this.resolveArchiveEntry(entry.unsafeOriginalName ?? entry.name)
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
    if (normalizedName.startsWith('/') || segments.includes('..') || segments.length === 0) {
      throw new Error(`Invalid Extension archive entry: ${entryName}`)
    }

    const targetPath = resolve(this.extensionRoot, ...segments)
    if (!targetPath.startsWith(`${this.extensionRoot}${sep}`)) {
      throw new Error(`Extension archive entry escapes package root: ${entryName}`)
    }
    return targetPath
  }

  assertCompatibleManifest(manifest) {
    if (manifest.manifest_version !== 3 || manifest.version !== this.mod.version) {
      throw new Error(
        `Chrome 扩展版本 ${manifest.version ?? 'unknown'} 与 Mod 版本 ${this.mod.version} 不一致`
      )
    }
  }

  async writeModManifest() {
    await writeFile(
      resolve(this.packageRoot, 'velaros.mod.json'),
      `${JSON.stringify(
        {
          module: {
            id: this.mod.id,
            version: this.mod.version,
            apiVersion: 1,
            provides: [this.mod.id, 'velaros.agent'],
            requires: [],
            optionalRequires: [],
            permissions: [],
            isolation: 'in-process',
          },
          agent: {
            id: this.mod.id,
            version: this.mod.version,
            publisher: 'VelarOS',
            displayName: '网页 Agent 桥',
            description: '把 ChatGPT 等网页会话连接到本机 VelarOS Kernel。',
            manifestSchemaVersion: 1,
            engines: { velaros: '*', agent: '*' },
            trust: 'bundled-official',
            requiredAxes: [],
            contributes: {},
          },
          ui: null,
        },
        null,
        2
      )}\n`
    )
  }
}
