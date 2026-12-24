import { join } from 'node:path'

import type { SkillSessionApi } from '@velaros-ai/capabilities/skills'
import type { RuntimeNodeOptions } from '@velaros-ai/velaros'
import { AppError } from '@velaros-ai/velaros/core/error'
import { createNodeExecutionEnvironment } from '@velaros-ai/velaros/node'

import type { FeatureService } from '../services/FeatureService'
import type { ShellHostRegistryApi } from '../services/ShellHostRegistry'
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
  const create = (python?: string) =>
    createNodeExecutionEnvironment({
      ...options.execution,
      pythonExecutable: python ?? false,
      environment: python
        ? {
            PYTHONNOUSERSITE: '1',
            PYTHONDONTWRITEBYTECODE: '1',
            PYTHONPATH: undefined,
            PYTHONHOME: undefined,
            MPLBACKEND: 'Agg',
          }
        : undefined,
    })
  const record = () => {
    const root = features?.resourceRoot('python')
    return root
      ? skills?.catalog.find((item) => join(item.directory, 'resources') === root)
      : undefined
  }
  // 仅无发行资源、由调用方明确注入的固定解释器可独立于 Feature 库使用。
  const fixed = features?.resourceRoot('python') ? undefined : options.executable()
  const base = create(fixed)
  const available = () =>
    Boolean(options.executable() && (record() || (fixed === options.executable() && base.python)))
  const execute: RuntimeNodeOptions['execute'] = async (input, output, cancellation) => {
    options.assertCurrent()
    if (input.language !== 'python' && !input.pipe?.some((stage) => stage.language === 'python'))
      return base.execute(input, output, cancellation)
    const selected = record()
    const executable = options.executable()
    const unavailable = () =>
      new AppError('UNAVAILABLE', 'Python Feature is unavailable for this session')
    if (!executable) throw unavailable()
    if (!selected || !features) {
      if (fixed !== executable || !base.python) throw unavailable()
      return base.execute(input, output, cancellation)
    }
    const name = selected.manifest.name
    const revoke = new AbortController()
    const stop = features.subscribe((change) => {
      if (change.id === name) revoke.abort(unavailable())
    })
    const stopActivation = features.subscribeActivation((id, enabled) => {
      if (id === name && !enabled) revoke.abort(unavailable())
    })
    const signal = AbortSignal.any([cancellation, options.signal, revoke.signal])
    try {
      const registry = features.executionRegistry
      const lease = await registry.acquire([{ name, generation: selected.generation, grants: [] }])
      const owner = new SkillEnvironmentOwner(lease, registry, options.shells, options.sessionId)
      try {
        signal.throwIfAborted()
        options.assertCurrent()
        if (record()?.generation !== selected.generation || options.executable() !== executable)
          throw unavailable()
        const python = create(executable)
        if (!python.python) throw unavailable()
        return await python.execute(input, output, signal)
      } finally {
        await owner.release()
      }
    } finally {
      stopActivation()
      stop()
    }
  }
  return { available, node: { ...base, python: Boolean(features) || base.python, execute } }
}
