import { realpath, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { sha256Hex } from '../../utils/storage'

/** Desktop 持有产品会话目录映射；工作区绑定与上下文归 Platform。 */
export interface ConversationSessionStoreApi {
  resolveWorkspace(workspace?: string): Promise<string | undefined>
  path(sessionId: string): string
  exists(sessionId: string): Promise<boolean>
  delete(sessionId: string): Promise<void>
}

export class ConversationSessionStore implements ConversationSessionStoreApi {
  public constructor(private readonly root: string) {}

  public async resolveWorkspace(workspace?: string): Promise<string | undefined> {
    return workspace ? realpath(workspace) : undefined
  }

  public path(sessionId: string): string {
    return join(this.root, sha256Hex(sessionId))
  }

  public async exists(sessionId: string): Promise<boolean> {
    try {
      return (await stat(this.path(sessionId))).isDirectory()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
  }

  public delete(sessionId: string): Promise<void> {
    return rm(this.path(sessionId), { recursive: true, force: true })
  }
}
