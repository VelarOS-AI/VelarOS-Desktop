// 用途：解析并校验 VELAROS_DESKTOP_MOD_COMPOSITION 声明的编译期 Mod composition（配置与入口路径），供 electron-vite 与 devFast 共用。
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve } from 'node:path'

export const DesktopBuildTimeModCompositionEnv = 'VELAROS_DESKTOP_MOD_COMPOSITION'

function assertPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Desktop 编译期 Mod composition 配置必须是 JSON 对象。')
}

function assertRelativeFile(value, field) {
  if (typeof value !== 'string' || !value.trim() || isAbsolute(value))
    throw new Error(`Desktop 编译期 Mod composition 的 ${field} 必须是非空相对路径。`)
  return value.trim()
}

function isWithin(root, target) {
  const path = relative(root, target)
  return path === '' || (!path.startsWith('..') && !isAbsolute(path))
}

function assertReadableFile(path, label) {
  if (!existsSync(path) || !statSync(path).isFile())
    throw new Error(`Desktop 编译期 Mod composition ${label} 不存在：${path}`)
}

function assertReadableDirectory(path, label) {
  if (!existsSync(path) || !statSync(path).isDirectory())
    throw new Error(`Desktop 编译期 Mod composition ${label} 不是目录：${path}`)
}

export function resolveDesktopBuildTimeModComposition(configPathValue, cwd = process.cwd()) {
  const rawPath = configPathValue?.trim()
  if (!rawPath) return null

  const configPath = resolve(cwd, rawPath)
  assertReadableFile(configPath, '配置文件')
  const configDirectory = dirname(configPath)
  const raw = JSON.parse(readFileSync(configPath, 'utf8'))
  assertPlainObject(raw)
  if (raw.schemaVersion !== 1)
    throw new Error('Desktop 编译期 Mod composition 只支持 schemaVersion 1。')

  const config = {
    schemaVersion: 1,
    main: assertRelativeFile(raw.main, 'main'),
    renderer: assertRelativeFile(raw.renderer, 'renderer'),
    sourceRoots: Array.isArray(raw.sourceRoots)
      ? raw.sourceRoots.map((entry) => {
          if (typeof entry !== 'string' || !entry.trim() || isAbsolute(entry))
            throw new Error('Desktop 编译期 Mod composition 的 sourceRoots 必须是相对目录。')
          return entry.trim()
        })
      : [],
  }

  const sourceRoots = [
    configDirectory,
    ...config.sourceRoots.map((entry) => resolve(configDirectory, entry)),
  ]
  for (const [index, root] of sourceRoots.entries())
    assertReadableDirectory(root, `sourceRoots[${index}]`)

  const mainEntryPath = resolve(configDirectory, config.main)
  const rendererEntryPath = resolve(configDirectory, config.renderer)
  assertReadableFile(mainEntryPath, 'main 入口')
  assertReadableFile(rendererEntryPath, 'renderer 入口')
  for (const [field, entryPath] of [
    ['main', mainEntryPath],
    ['renderer', rendererEntryPath],
  ]) {
    if (!sourceRoots.some((root) => isWithin(root, entryPath)))
      throw new Error(`Desktop 编译期 Mod composition 的 ${field} 入口越出 sourceRoots。`)
  }

  return Object.freeze({
    configPath,
    mainEntryPath,
    rendererEntryPath,
    sourceRoots: Object.freeze(sourceRoots),
  })
}
