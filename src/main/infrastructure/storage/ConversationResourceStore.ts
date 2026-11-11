import { readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

import { z } from 'zod'

import { writeJsonFileAtomicallySync } from '@velaros-ai/velaros/core/utils/FilePersistence'

const ResourcesSchema = z
  .object({
    version: z.literal(1),
    projectRoots: z.array(z.string().refine(isAbsolute)),
    activeProjectRoot: z.string().nullable(),
  })
  .strict()
  .refine(
    ({ projectRoots, activeProjectRoot }) =>
      new Set(projectRoots).size === projectRoots.length &&
      (activeProjectRoot === null || projectRoots.includes(activeProjectRoot))
  )

interface ConversationResources {
  projectRoots: string[]
  activeProjectRoot: Nullable<string>
}

/** 项目绑定属于产品会话；首次绑定无需创建私有执行上下文。 */
export class ConversationResourceStore {
  public constructor(private readonly sessionPath: (sessionId: string) => string) {}

  public read(sessionId: string): ConversationResources {
    let raw: string
    try {
      raw = readFileSync(this.path(sessionId), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return { projectRoots: [], activeProjectRoot: null }
      throw error
    }
    const { projectRoots, activeProjectRoot } = ResourcesSchema.parse(JSON.parse(raw))
    return { projectRoots, activeProjectRoot }
  }

  public write(sessionId: string, resources: ConversationResources): void {
    writeJsonFileAtomicallySync(this.path(sessionId), { version: 1, ...resources })
  }

  private path(sessionId: string): string {
    return join(this.sessionPath(sessionId), 'resources.json')
  }
}
