import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { KnowledgeLanceDbModule } from '@velaros-ai/memory/knowledge'

import { loadLanceDbPlugin } from './LanceDbPlugin'

type LanceDbModule = KnowledgeLanceDbModule
type LanceDbConnection = Awaited<ReturnType<LanceDbModule['connect']>>

const log = Log.tag('LanceDbPlatformAdapter')
let activeModule: Nullable<LanceDbModule> = null

async function resolveModule(required: boolean): Promise<Nullable<LanceDbModule>> {
  try {
    activeModule = await loadLanceDbPlugin()
    return activeModule
  } catch (error) {
    if (required) throw error
    log.debug('LanceDB 插件未启用，知识向量层保持空状态', { error })
    return null
  }
}

function requireActiveModule(): LanceDbModule {
  if (activeModule) return activeModule
  throw new AppError('UNAVAILABLE', 'LanceDB 向量插件尚未安装或未启用')
}

class OptionalLanceDbConnection {
  private connection: Nullable<LanceDbConnection> = null

  public constructor(private readonly path: string) {}

  public async tableNames(): Promise<string[]> {
    const connection = await this.resolveConnection(false)
    return connection ? connection.tableNames() : []
  }

  public async openTable(...args: Parameters<LanceDbConnection['openTable']>) {
    return (await this.resolveConnection(true)).openTable(...args)
  }

  public async createTable(...args: Parameters<LanceDbConnection['createTable']>) {
    return (await this.resolveConnection(true)).createTable(...args)
  }

  public close(): void {
    this.connection?.close()
    this.connection = null
  }

  private async resolveConnection(required: true): Promise<LanceDbConnection>
  private async resolveConnection(required: false): Promise<Nullable<LanceDbConnection>>
  private async resolveConnection(required: boolean): Promise<Nullable<LanceDbConnection>> {
    if (this.connection) return this.connection
    const module = await resolveModule(required)
    if (!module) return null
    this.connection = await module.connect(this.path)
    return this.connection
  }
}

/**
 * 向 Platform Memory 提供始终可连接的可选门面：启动时没有插件就保持空向量层，安装后第一次
 * 实际读写再即时加载原生模块。这样插件缺席不会阻断 Desktop 启动，也不牺牲免重启安装。
 */
export function connect(path: string): Promise<OptionalLanceDbConnection> {
  return Promise.resolve(new OptionalLanceDbConnection(path))
}

export const Index = {
  btree: (...args: Parameters<LanceDbModule['Index']['btree']>) =>
    requireActiveModule().Index.btree(...args),
  bitmap: (...args: Parameters<LanceDbModule['Index']['bitmap']>) =>
    requireActiveModule().Index.bitmap(...args),
  ivfFlat: (...args: Parameters<LanceDbModule['Index']['ivfFlat']>) =>
    requireActiveModule().Index.ivfFlat(...args),
}

/** Platform Memory 的可选 loader 端口；返回的是惰性门面，不在 warmup 阶段强制加载插件。 */
export function loadOptionalLanceDb(): Promise<LanceDbModule> {
  return Promise.resolve({ connect, Index })
}
