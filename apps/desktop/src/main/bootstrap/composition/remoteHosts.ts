import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { app } from 'electron'

import { RemoteHostService, RemoteHostToolProvider } from '../../remote'
import { loadRemoteHostDefinitions } from '../../storage/remote/RemoteHostConfigStore'
import { RemoteHostCredentialStore } from '../../storage/remote/RemoteHostCredentialStore'
import type { ToolRegistry } from '../../tools/ToolRegistry'

const log = Log.tag('RemoteHosts')

/**
 * 远程能力节点装配。
 *
 * 工具面必须走 provider 而不是 Kernel 模块：`KernelModuleHost.registerModule` 在 start() 之后
 * 会抛，而远程主机总是开机之后才连上的。provider 支持连上注册、断开摘除、清单变更重投影。
 *
 * 点火是**不阻塞启动**的：远端离线是常态，Desktop 不该为了一台可能关机的机器等在这里。
 */
export function assembleRemoteHosts(toolRegistry: ToolRegistry) {
  const provider = new RemoteHostToolProvider()
  const service = new RemoteHostService({
    provider,
    publishTools: () => toolRegistry.registerProvider(provider),
    createCredentialStore: (hostId) => new RemoteHostCredentialStore(hostId),
    clientName: `VelarOS Desktop · ${app.getName()}`,
  })

  const start = (): void => {
    void loadRemoteHostDefinitions()
      .then((definitions) => service.start(definitions))
      .catch((error: unknown) => {
        log.warn('remote_host.bootstrap_failed', { error: AppError.getMessage(error) })
      })
  }

  return { remoteHostService: service, startRemoteHosts: start }
}
