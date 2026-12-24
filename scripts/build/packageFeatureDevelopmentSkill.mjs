// 用途：将内置 Feature 开发指南及其相对资源导出为其他 Agent 可安装的标准 Skill。
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'

const root = fileURLToPath(new URL('../../', import.meta.url))
const name = 'velaros-feature-development'
const source = join(root, 'resources/skills', name)
const destination = process.argv[2] ?? join(root, 'artifacts/skills', `${name}.zip`)
const zip = new JSZip()

async function include(relative) {
  const bytes = await readFile(join(source, relative))
  zip.file(`${name}/${relative}`, bytes, {
    date: new Date(Date.UTC(2000, 0, 1)),
    createFolders: false,
    unixPermissions: 0o100644,
  })
}

async function includeDirectory(relative) {
  const entries = await readdir(join(source, relative), { withFileTypes: true })
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const path = `${relative}/${entry.name}`
    if (entry.isDirectory()) await includeDirectory(path)
    else if (entry.isFile()) await include(path)
    else throw new Error(`Expected a regular skill resource: ${path}`)
  }
}

await include('SKILL.md')
await includeDirectory('assets')
await includeDirectory('references')
const bytes = await zip.generateAsync({
  type: 'nodebuffer',
  compression: 'DEFLATE',
  compressionOptions: { level: 9 },
  platform: 'UNIX',
})
await mkdir(dirname(resolve(destination)), { recursive: true })
await writeFile(destination, bytes)
console.log(`${name}: ${bytes.length} bytes → ${destination}`)
