import { resolveFeatureText } from '@velaros/ipc/feature-contract'
import { AppError } from '@velaros-ai/velaros/core/error'

import { readFeatureActionModule } from '../../infrastructure/storage/FeatureActionModule'
import type { FeatureService } from './FeatureService'

interface PublishedOperation {
  readonly featureId: string
  readonly version: string
  readonly generation: string
  readonly operation: string
}

/** 宿主负责选择执行入口。来自 HTTP 的数据只作为沙箱操作的参数。 */
export class FeaturePublishedOperations {
  public constructor(
    private readonly features: Pick<
      FeatureService,
      'publishedApiFeatures' | 'executionRegistry' | 'subscribe'
    >,
    private readonly runner: {
      runJson(
        source: string,
        operation: string,
        input: unknown,
        hasInput: boolean,
        signal: AbortSignal
      ): Promise<unknown>
    }
  ) {}

  public list() {
    return this.features.publishedApiFeatures().flatMap((feature) =>
      (feature.contributes?.api ?? []).map((api) => ({
        featureId: feature.id,
        version: feature.version,
        generation: feature.generation!,
        operation: api.id,
        label: {
          'zh-CN': `${resolveFeatureText(feature, 'zh-CN').name} · ${api.label}`,
          'en-US': `${resolveFeatureText(feature, 'en-US').name} · ${api.label}`,
        },
      }))
    )
  }

  public async invoke(binding: PublishedOperation, input: unknown, beforeCommit: () => void) {
    const resolve = () => {
      const feature = this.features
        .publishedApiFeatures()
        .find(
          (item) =>
            item.id === binding.featureId &&
            item.version === binding.version &&
            item.generation === binding.generation
        )
      const api = feature?.contributes?.api?.find((item) => item.id === binding.operation)
      if (!feature || !api) throw new AppError('PERMISSION', 'Feature API installation changed')
      return api.call
    }
    beforeCommit()
    const call = resolve()
    const cancelled = new AbortController()
    const unsubscribe = this.features.subscribe((change) => {
      if (change.id === binding.featureId)
        cancelled.abort(new AppError('PERMISSION', 'Feature API installation changed'))
    })
    const registry = this.features.executionRegistry
    try {
      const lease = await registry.acquire([
        { name: binding.featureId, generation: binding.generation, grants: [call.module] },
      ])
      try {
        const record = lease.skills.find(
          (item) =>
            item.manifest.name === binding.featureId &&
            item.generation === binding.generation &&
            item.grants.includes(call.module)
        )
        if (!record)
          throw new AppError('PERMISSION', 'Feature API module is outside its installation grant')
        const contract = await readFeatureActionModule(record, call.module, call.operation)
        if (
          !(input === null && !contract.requiresInput) &&
          !contract.input.safeParse(input).success
        )
          throw new AppError('VALIDATION', 'Input differs from the published Feature contract')
        const recheck = async () => {
          await registry.assertGranted(binding.featureId, binding.generation, call.module)
          cancelled.signal.throwIfAborted()
          resolve()
          beforeCommit()
        }
        await recheck()
        const value = await this.runner.runJson(
          contract.source,
          call.operation,
          input,
          contract.hasInput && (contract.requiresInput || input !== null),
          cancelled.signal
        )
        await recheck()
        if (!contract.output.safeParse(value).success)
          throw new AppError('VALIDATION', 'Output differs from the published Feature contract')
        return value
      } finally {
        await lease.release()
      }
    } finally {
      unsubscribe()
    }
  }
}
