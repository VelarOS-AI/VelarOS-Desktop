import { join } from 'node:path'

import type { SkillSessionApi } from '@velaros-ai/capabilities/skills'
import type { createNodeExecutionEnvironment } from '@velaros-ai/velaros/node'

import type { FeatureService } from '../services/FeatureService'
import type { ShellHostRegistryApi } from '../services/ShellHostRegistry'
import {
  conversationExecution,
  type PythonInstallation,
} from '@velaros-ai/host-runtime/ConversationExecution'
import { SkillEnvironmentOwner } from './SkillEnvironmentOwner'

/** Runner 启动时固定解释器协议。实际二进制在每个 Python 请求（包括管道）中用会话代次解析。 */
export function conversationFeaturePython(options: {
  features?: FeatureService
  skills?: SkillSessionApi
  shells: ShellHostRegistryApi
  sessionId: string
  signal: AbortSignal
  executable(): string | undefined
  assertCurrent(): void
  execution: Parameters<typeof createNodeExecutionEnvironment>[0]
}) {
  const { features, skills } = options
  const record = () => {
    const root = features?.resourceRoot('python')
    return root
      ? skills?.catalog.find((item) => join(item.directory, 'resources') === root)
      : undefined
  }
  // 仅无发行资源、由调用方明确注入的固定解释器可独立于 Feature 库使用。
  const fixed = features?.resourceRoot('python') ? undefined : options.executable()
  return conversationExecution(options.execution, {
    signal: options.signal,
    assertCurrent: () => options.assertCurrent(),
    allowActivation: Boolean(features),
    current(): PythonInstallation | undefined {
      const executable = options.executable()
      if (!executable) return undefined
      const selected = record()
      if (selected)
        return { name: selected.manifest.name, generation: selected.generation, executable }
      if (fixed === executable) return { generation: fixed, executable }
      return undefined
    },
    watch({ name }, revoke) {
      if (!features || !name) return undefined
      const stop = features.subscribe((change) => {
        if (change.id === name) revoke()
      })
      const stopActivation = features.subscribeActivation((id, enabled) => {
        if (id === name && !enabled) revoke()
      })
      return () => {
        stopActivation()
        stop()
      }
    },
    async acquire({ name, generation }) {
      if (!features || !name) return undefined
      const registry = features.executionRegistry
      const lease = await registry.acquire([{ name, generation, grants: [] }])
      return new SkillEnvironmentOwner(lease, registry, options.shells, options.sessionId)
    },
  })
}
