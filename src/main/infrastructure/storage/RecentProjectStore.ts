import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'

import { z } from 'zod'

import { writeJsonFileAtomicallySync } from '@velaros-ai/velaros/core/utils/FilePersistence'

const RecentProjectLimit = 20
const RecentProjectsSchema = z
  .object({
    version: z.literal(1),
    paths: z.array(z.string().refine(isAbsolute)).max(RecentProjectLimit),
  })
  .strict()

/** 本机最近使用的项目按最近选择排序，与会话绑定和删除独立。 */
export class RecentProjectStore {
  public constructor(private readonly path: string) {}

  public list(): string[] {
    return this.read().filter((path) => existsSync(path))
  }

  public remember(path: string): void {
    const key = (value: string): string =>
      process.platform === 'win32' ? value.toLowerCase() : value
    const paths = [path, ...this.read().filter((entry) => key(entry) !== key(path))].slice(
      0,
      RecentProjectLimit
    )
    writeJsonFileAtomicallySync(this.path, { version: 1, paths })
  }

  private read(): string[] {
    let raw: string
    try {
      raw = readFileSync(this.path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    return RecentProjectsSchema.parse(JSON.parse(raw)).paths
  }
}
