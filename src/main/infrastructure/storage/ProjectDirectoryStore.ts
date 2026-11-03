import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { isObject } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { resolveProjectDirectory } from '../../domain/rules/StorageRules'

/** 在宿主指定的项目容器中独占创建一个项目目录。 */
export interface ProjectDirectoryStoreApi {
  create(name: string): Promise<string>
}

class ProjectDirectoryStore implements ProjectDirectoryStoreApi {
  private readonly root: string

  constructor(root: string) {
    this.root = resolve(root)
  }

  public async create(name: string): Promise<string> {
    const directory = resolveProjectDirectory(this.root, name)
    await mkdir(this.root, { recursive: true })
    try {
      await mkdir(directory)
    } catch (error) {
      if (isObject(error) && 'code' in error && error.code === 'EEXIST') {
        throw new AppError('CONFLICT', '同名项目文件夹已存在。')
      }
      throw new AppError('PLATFORM', '创建项目文件夹失败。', error)
    }
    return directory
  }
}

/** 项目容器路径由宿主组装提供，构造时不创建文件。 */
export function createProjectDirectoryStore(root: string): ProjectDirectoryStoreApi {
  return new ProjectDirectoryStore(root)
}
