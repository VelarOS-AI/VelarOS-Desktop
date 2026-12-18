// 用途：为 Desktop 打包自包含的 Computer Use 运行时，随应用交付。
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  ComputerHelperVersion,
  createComputerHelperLocator,
} from '@velaros-ai/capabilities/computer'

import { checkPython, installPythonPackages, preparePython } from './pythonRuntime.mjs'

const driverSource = fileURLToPath(
  new URL('../../resources/computer-use/cua_helper.py', import.meta.url)
)
const driverVersion = '0.73.7'

export async function packageComputerUseResources(repoRoot) {
  const source = createComputerHelperLocator().bundledSourceRoot()
  const requirement =
    process.platform === 'darwin'
      ? 'requirements.txt'
      : process.platform === 'win32'
        ? 'requirements-win.txt'
        : 'requirements-linux.txt'
  const hash = await computerRuntimeSourceHash(source, requirement)
  const name = `computeruse-${process.platform}-${process.arch}`
  const parent = join(repoRoot, 'build/electron/resources/computer-use')
  const output = join(parent, name)
  const receipt = await readFile(join(output, 'build-hash'), 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return ''
    throw error
  })
  if (receipt === hash) {
    // 回执不能证明解释器和依赖还在；缓存被清理或损坏时重新构建。
    try {
      await checkComputerPython(output)
      return output
    } catch (error) {
      console.warn(`Computer Use cached runtime failed validation: ${error.message}`)
    }
  }
  await mkdir(parent, { recursive: true })
  const staging = await mkdtemp(join(parent, '.prepare-'))
  try {
    await cp(source, staging, { recursive: true })
    await cp(driverSource, join(staging, 'cua_helper.py'))
    await preparePython(staging, join(repoRoot, 'build/cache/python'))
    const wheels = join(repoRoot, 'build/cache/computer-wheels')
    await mkdir(wheels, { recursive: true })
    await installPythonPackages(
      staging,
      [
        ...(process.env.VELAROS_OFFLINE_BUILD === '1' ? ['--no-index'] : []),
        '--find-links',
        wheels,
        '-r',
        join(source, requirement),
        `cua-driver==${driverVersion}`,
      ],
      join(repoRoot, 'build/cache/pip')
    )
    await pruneComputerPython(staging)
    await checkComputerPython(staging)
    await writeFile(
      join(staging, 'package.json'),
      JSON.stringify({ name, version: ComputerHelperVersion, private: true }) + '\n'
    )
    await writeFile(join(staging, 'build-hash'), hash)
    await publishComputerRuntime(staging, output, parent)
    return output
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

/** 构建工具和缓存不属于运行资源；保留 PyAutoGUI 依赖的 Tcl/Tk 与所有运行包。 */
export async function pruneComputerPython(root) {
  const python = join(root, 'python')
  for (const directory of [
    'include',
    'libs',
    'Lib/idlelib',
    'Lib/turtledemo',
    'Lib/ensurepip',
    'Lib/site-packages/pip',
  ])
    await rm(join(python, directory), { recursive: true, force: true })
  const prune = async (directory) => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      // 嵌入模式只加载 SDK 动态库，独立 CLI 不随安装包交付。
      if (
        (entry.name === 'bin' && basename(directory) === 'cua_driver') ||
        entry.name === '__pycache__' ||
        (directory === join(python, 'Lib/site-packages') &&
          /^pip-[^/]+\.dist-info$/u.test(entry.name)) ||
        (directory === join(python, 'Scripts') && /^pip(?:\d+(?:\.\d+)*)?\.exe$/u.test(entry.name))
      )
        await rm(path, { recursive: true, force: true })
      else if (entry.isDirectory()) await prune(path)
    }
  }
  await prune(python)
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

// helper 源码与构建配方均参与缓存身份，避免只改脚本不升版本时复用旧资源。
export async function computerRuntimeSourceHash(source, requirement) {
  const hash = createHash('sha256')
    .update(ComputerHelperVersion)
    .update(await readFile(driverSource))
    .update(process.platform)
    .update(process.arch)
  const files = (await readdir(source))
    .filter(
      (name) =>
        name.endsWith('.py') ||
        name === requirement ||
        name === 'THIRD_PARTY_NOTICES.md' ||
        name.startsWith('FFMPEG-COPYING.')
    )
    .sort()
  for (const name of files)
    hash
      .update(name)
      .update('\0')
      .update(await readFile(join(source, name)))
  for (const name of ['pythonRuntime.mjs', 'packageComputerUseResources.mjs'])
    hash.update(await readFile(fileURLToPath(new URL(name, import.meta.url))))
  return hash.digest('hex')
}

export async function checkComputerPython(root) {
  await readFile(join(root, 'computer_desktop.py')).catch((error) => {
    if (error.code === 'ENOENT')
      throw new Error('Computer Use runtime is missing required helper: computer_desktop.py', {
        cause: error,
      })
    throw error
  })
  await readFile(join(root, 'cua_helper.py'))
  const platformImports =
    process.platform === 'darwin'
      ? 'import Quartz, ApplicationServices'
      : process.platform === 'win32'
        ? 'import pywinauto, win32api, pyautogui, tkinter'
        : 'import Xlib'
  // macOS 首次加载新解包的原生库时还会验证签名。
  await checkPython(root, `${platformImports}; import PIL, mss, av`, 90_000)
  await checkPython(
    root,
    `import cua_driver; from cua_driver import CuaDriver, GetWindowStateInput, ListWindowsInput; assert cua_driver.__version__ == '${driverVersion}'`
  )
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(
    await packageComputerUseResources(resolve(dirname(fileURLToPath(import.meta.url)), '../..'))
  )
}
