import { join } from 'node:path'

import type { SkillSessionApi } from '@velaros-ai/capabilities/skills'
import type { createNodeExecutionEnvironment } from '@velaros-ai/velaros/node'

import { officialFeatureExecutable } from '../../infrastructure/storage/OfficialFeatureResources'
import type { FeatureService } from '../services/FeatureService'
import type { ShellHostRegistryApi } from '../services/ShellHostRegistry'
import {
  conversationExecution,
  PythonPackages,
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
  assertCurrent(): void
  execution: Parameters<typeof createNodeExecutionEnvironment>[0]
}) {
  const { features, skills } = options
  const runtime = conversationExecution(options.execution, {
    signal: options.signal,
    assertCurrent: () => options.assertCurrent(),
    allowActivation: Boolean(features),
    current(): PythonInstallation | undefined {
      const root = features?.resourceRoot('python')
      if (!root) return undefined
      const selected = skills?.catalog.find((item) => join(item.directory, 'resources') === root)
      if (!selected) return undefined
      return {
        name: selected.manifest.name,
        generation: selected.generation,
        executable: officialFeatureExecutable(root, 'python'),
      }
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
  return {
    node: runtime.node,
    // 工具协议在会话中保持稳定，实际可用性和选用依据随安装、停用逐帧更新。
    environment(locale?: string): Readonly<Record<string, string>> {
      if (!runtime.available()) return { python: 'unavailable' }
      return {
        python: 'available',
        pythonPackages: PythonPackages,
        pythonUse:
          locale === 'en-US'
            ? 'Python or Node for file I/O and JSON. Python can combine pathlib, CSV, pandas/Excel, NumPy, plotting and image processing in one script. Use Node for JS tooling and observations.'
            : '文件读写和 JSON 可用 Python 或 Node。可在一段 Python 中用 pathlib 批处理文件，用 pandas 处理 CSV 和 Excel、NumPy 做矩阵运算，也可绘图或处理图片。JS 工具链和观察用 Node。',
      }
    },
  }
}
