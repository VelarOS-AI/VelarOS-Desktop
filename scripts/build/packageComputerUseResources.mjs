// 用途：只打包官方发行档中的原生 MCP 可执行文件和许可证。
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import JSZip from 'jszip'

const run = promisify(execFile)
const version = '0.73.7'
const checksums = {
  macosx_13_0_universal2: '3b3cc02c2dff3198d7aa54d34f4d9c8228e1aee978a686d9c8bb4e1d751fad1a',
  manylinux_2_31_aarch64: '0065428555a55fe28e03319adeb385c873908a9e606ec6eb74db455839885a15',
  manylinux_2_31_x86_64: 'a76f21267072f2d67aef1431c6b39e6bb3460f67175887ad5e948b749d4c68e9',
  win_amd64: '7b988ced39e488ff86b677b7cca123249a380db5dd438925f4565dad686ed574',
  win_arm64: '87189ca7074e423c77381d9c16cc85febda9b90bb39ea91b81e9574aa2e77606',
}
const tags = {
  'darwin-arm64': 'macosx_13_0_universal2',
  'darwin-x64': 'macosx_13_0_universal2',
  'linux-arm64': 'manylinux_2_31_aarch64',
  'linux-x64': 'manylinux_2_31_x86_64',
  'win32-x64': 'win_amd64',
  'win32-arm64': 'win_arm64',
}
const tag = tags[process.platform + '-' + process.arch]
const binary = process.platform === 'win32' ? 'cua-driver.exe' : 'cua-driver'

async function distribution(cache) {
  if (!tag) throw new Error('Unsupported Cua Driver platform')
  const name = `cua_driver-${version}-py3-none-${tag}.whl`
  const path = join(cache, name)
  const valid = (data) => createHash('sha256').update(data).digest('hex') === checksums[tag]
  const cached = await readFile(path).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (cached && valid(cached)) return cached
  if (process.env.VELAROS_OFFLINE_BUILD === '1')
    throw new Error('Missing verified Cua Driver archive: ' + name)
  await mkdir(cache, { recursive: true })
  const source = `https://pypi.org/pypi/cua-driver/${version}/json`
  const meta = await fetch(source, { signal: AbortSignal.timeout(30000) })
  if (!meta.ok) throw new Error('Cua Driver metadata unavailable: ' + meta.status)
  const file = (await meta.json()).urls.find((item) => item.filename === name)
  if (!file || new URL(file.url).origin !== 'https://files.pythonhosted.org')
    throw new Error('Cua Driver artifact missing')
  const response = await fetch(file.url, { signal: AbortSignal.timeout(180000) })
  if (!response.ok) throw new Error('Cua Driver download failed: ' + response.status)
  const data = Buffer.from(await response.arrayBuffer())
  if (!valid(data)) throw new Error('Cua Driver checksum mismatch')
  await writeFile(path, data)
  return data
}

export async function verifyComputerUseDriver(directory) {
  const { stdout } = await run(join(directory, binary), ['--version'], {
    timeout: 30000,
    env: { ...process.env, DO_NOT_TRACK: '1' },
  })
  if (!stdout.includes(version)) throw new Error('Cua Driver version mismatch')
}

export async function packageComputerUseResources(repoRoot) {
  const data = await distribution(join(repoRoot, 'build/cache/computer-wheels'))
  const zip = await JSZip.loadAsync(data)
  const executable = await zip.file('cua_driver/bin/' + binary).async('nodebuffer')
  const license = await zip
    .file('cua_driver-' + version + '.dist-info/licenses/LICENSE')
    .async('nodebuffer')
  const parent = join(repoRoot, 'build/electron/resources/computer-use')
  const output = join(parent, `computeruse-${process.platform}-${process.arch}`)
  await mkdir(parent, { recursive: true })
  const staging = await mkdtemp(join(parent, '.prepare-'))
  try {
    const command = join(staging, binary)
    await writeFile(command, executable, { mode: 0o755 })
    await writeFile(join(staging, 'LICENSE'), license)
    await verifyComputerUseDriver(staging)
    await publishComputerRuntime(staging, output, parent)
    return output
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

// 发布失败仍保留可用的旧资源；所有移动与清理目标必须直接位于指定构建根。
export async function publishComputerRuntime(staging, output, parent) {
  const boundary = resolve(parent)
  if (
    [staging, output].some((path) => dirname(resolve(path)) !== boundary) ||
    !basename(staging).startsWith('.prepare-') ||
    !basename(output).startsWith('computeruse-')
  )
    throw new Error('Computer Use build paths must remain inside the build resource directory')
  const backup = await mkdtemp(join(boundary, '.previous-'))
  const previous = join(backup, 'runtime')
  let hasPrevious = false
  let canClean = false
  try {
    try {
      await rename(output, previous)
      hasPrevious = true
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    try {
      await rename(staging, output)
      canClean = true
    } catch (error) {
      if (hasPrevious) await rename(previous, output)
      canClean = true
      throw error
    }
  } finally {
    // 恢复失败时保留备份，让下一次修复仍能找回旧资源。
    if (!hasPrevious || canClean) await rm(backup, { recursive: true, force: true })
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(
    await packageComputerUseResources(resolve(dirname(fileURLToPath(import.meta.url)), '../..'))
  )
}
