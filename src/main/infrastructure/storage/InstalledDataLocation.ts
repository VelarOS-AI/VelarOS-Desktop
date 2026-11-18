import { lstatSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync } from 'node:fs'
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import {
  writeFileAtomicallySync,
  writeTextFileAtomicallySync,
} from '@velaros-ai/velaros/core/utils/FilePersistence'

const LocationFile = 'data-root.path'
const OwnershipFile = '.velaros-desktop-data'
const OwnershipValue = 'com.velaros.desktop:data:1'
const ManagedDirectories = [
  'config',
  'storage',
  'logs',
  'run',
  'skills',
  'plugins',
  'features',
  'electron',
]

/** 安装器与应用共用同一位置文件；固定用户目录只保存定位信息和 Electron 缓存。 */
export function readInstalledDataRoot(defaultRoot: string): Nullable<string> {
  try {
    const bytes = readFileSync(join(defaultRoot, LocationFile))
    if (bytes.length > 4096)
      throw new AppError('VALIDATION', 'Installed data location is too large')
    const value = new TextDecoder('utf-16le', { fatal: true }).decode(bytes).trim()
    if (!isAbsolute(value) || resolve(value) === parse(value).root)
      throw new AppError('VALIDATION', 'Installed data location is not a dedicated directory')
    return resolve(value)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      Log.tag('InstalledDataLocation').warn('安装数据位置不可读，保留原文件并使用默认目录。', {
        error,
      })
    return null
  }
}

function contains(parent: string, child: string): boolean {
  const difference = relative(parent, child)
  return (
    difference === '' ||
    (!difference.startsWith(`..${sep}`) && difference !== '..' && !isAbsolute(difference))
  )
}

function owns(directory: string): boolean {
  try {
    const root = lstatSync(directory)
    const marker = lstatSync(join(directory, OwnershipFile))
    return (
      root.isDirectory() &&
      !root.isSymbolicLink() &&
      marker.isFile() &&
      !marker.isSymbolicLink() &&
      readFileSync(join(directory, OwnershipFile), 'utf8') === OwnershipValue
    )
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return false
  }
}

/** 新位置必须是空目录或本应用的数据目录；切换不移动、不覆盖原数据。 */
export function configureInstalledDataRoot(
  defaultRoot: string,
  installRoot: string,
  requested?: string
): string {
  const selected = requested?.trim() || readInstalledDataRoot(defaultRoot) || defaultRoot
  const root = resolve(selected)
  if (
    !isAbsolute(selected) ||
    root === parse(root).root ||
    contains(root, installRoot) ||
    contains(installRoot, root)
  )
    throw new AppError(
      'VALIDATION',
      'Choose a dedicated data directory outside the installation directory'
    )
  mkdirSync(root, { recursive: true })
  if (lstatSync(root).isSymbolicLink())
    throw new AppError('VALIDATION', 'Data directory must not be a symbolic link')
  if (root !== resolve(defaultRoot) && !owns(root) && readdirSync(root).length > 0)
    throw new AppError(
      'VALIDATION',
      'The selected directory contains files from another application'
    )
  writeTextFileAtomicallySync(join(root, OwnershipFile), OwnershipValue)
  mkdirSync(defaultRoot, { recursive: true })
  writeFileAtomicallySync(join(defaultRoot, LocationFile), Buffer.from(`\ufeff${root}`, 'utf16le'))
  return root
}

/** 仅清除明确登记且属于 Desktop 的目录；不跟随链接，不删除自定义目录中的其他文件。 */
export function removeInstalledUserData(defaultRoot: string): void {
  const root = readInstalledDataRoot(defaultRoot) || resolve(defaultRoot)
  if (!owns(root))
    throw new AppError('FORBIDDEN', 'The data directory is not owned by VelarOS Desktop')
  if (root !== resolve(defaultRoot)) {
    for (const name of ManagedDirectories)
      rmSync(join(root, name), { recursive: true, force: true })
    rmSync(join(root, OwnershipFile))
    try {
      rmdirSync(root)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error
    }
  }
  if (lstatSync(defaultRoot).isSymbolicLink())
    throw new AppError('FORBIDDEN', 'Default data directory is a symbolic link')
  rmSync(defaultRoot, { recursive: true, force: true })
}
