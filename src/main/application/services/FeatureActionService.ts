import type { DesktopFeature, FeatureActionInvocation, FeatureActionReceipt } from '@velaros/ipc'
import type { FeatureActionContribution } from '@velaros/ipc/feature-contract'
import { AppError } from '@velaros-ai/velaros/core/error'

import { featureActionProvider } from '@velaros/ipc/feature-actions'
import { userFacingError } from '@shared/UserFacingError'
import { readFeatureActionModule } from '../../infrastructure/storage/FeatureActionModule'
import type { FeatureService } from './FeatureService'

/** 执行端只收到已读取的模块、宿主选定的公开函数和已校验的文本输入。 */
export interface FeatureActionRunner {
  run(
    source: string,
    operation: string,
    input: Nullable<Readonly<Record<string, string>>>,
    signal: AbortSignal
  ): Promise<FeatureActionReceipt>
}

interface ResolvedAction {
  owner: DesktopFeature
  action: FeatureActionContribution
  provider: DesktopFeature
  generation: string
}

function installationChanged(): AppError {
  return userFacingError('CONFLICT', 'Feature action installation changed', {
    key: 'featureActions.changed',
  })
}

function resolveAction(
  features: readonly DesktopFeature[],
  request: FeatureActionInvocation,
  projectBound: boolean
): ResolvedAction {
  const owner = features.find((item) => item.id === request.id)
  if (!owner?.installed || owner.generation !== request.generation) throw installationChanged()
  const action = owner.contributes?.actions?.find(
    (item) => item.id === request.actionId && item.slot === request.slot
  )
  const provider = action && featureActionProvider(owner, action, features, projectBound)
  if (
    !action ||
    !provider?.generation ||
    (action.slot === 'text-selection' && !request.text.trim())
  )
    throw userFacingError('UNAVAILABLE', 'Feature action or its required context is unavailable', {
      key: 'featureActions.unavailable',
    })
  return { owner, action, provider, generation: provider.generation }
}

/** 每次点击按已安装清单取操作；调用前后核对安装、上下文和权限。 */
export class FeatureActionService {
  public constructor(
    private readonly features: Pick<
      FeatureService,
      'catalog' | 'isEnabled' | 'subscribe' | 'executionRegistry'
    >,
    private readonly runner: FeatureActionRunner,
    private readonly projectBound: (sessionId: string) => boolean
  ) {}

  public async invoke(
    request: FeatureActionInvocation,
    signal: AbortSignal
  ): Promise<FeatureActionReceipt> {
    signal.throwIfAborted()
    const resolve = async (): Promise<ResolvedAction> =>
      resolveAction(await this.features.catalog(), request, this.projectBound(request.sessionId))
    const { owner, provider, action, generation } = await resolve()
    const controller = new AbortController()
    const cancellation = AbortSignal.any([signal, controller.signal])
    const unsubscribe = this.features.subscribe((change) => {
      if (
        change.id === owner.id ||
        change.id === provider.id ||
        action.when === `dependency.${change.id}.enabled` ||
        !this.features.isEnabled(owner.id) ||
        !this.features.isEnabled(provider.id)
      )
        controller.abort(installationChanged())
    })
    const registry = this.features.executionRegistry
    const assertCurrent = async (): Promise<void> => {
      cancellation.throwIfAborted()
      if ((await resolve()).generation !== generation) throw installationChanged()
      await registry.assertGranted(provider.id, generation, action.call.module)
      cancellation.throwIfAborted()
    }
    try {
      const selections = [{ name: provider.id, generation, grants: [action.call.module] }]
      if (owner.id !== provider.id)
        selections.push({ name: owner.id, generation: request.generation, grants: [] })
      let receipt: FeatureActionReceipt
      const lease = await registry.acquire(selections)
      try {
        const record = lease.skills.find(
          (item) =>
            item.manifest.name === provider.id &&
            item.generation === generation &&
            item.grants.includes(action.call.module)
        )
        if (!record)
          throw new AppError(
            'PERMISSION',
            'Feature action module was not granted by the installation lease'
          )
        const module = await readFeatureActionModule(
          record,
          action.call.module,
          action.call.operation
        )
        // wire 合同已验证每个字段的 from 都是本 slot 的唯一文本来源。
        const fields = Object.keys(action.input ?? {})
        const bound =
          fields.length || module.requiresInput
            ? Object.fromEntries(fields.map((field) => [field, request.text]))
            : null
        if (bound !== null && !module.input.safeParse(bound).success)
          throw userFacingError(
            'VALIDATION',
            'Feature action input does not match its declaration',
            { key: 'featureActions.invalidInput' }
          )
        await assertCurrent()
        receipt = await this.runner.run(module.source, action.call.operation, bound, cancellation)
        if (
          (action.result === 'inline' && receipt.kind === 'none') ||
          !module.output.safeParse(receipt.kind === 'inline' ? receipt.value : null).success
        )
          throw userFacingError(
            'VALIDATION',
            'Feature action result does not match its declaration',
            { key: 'featureActions.invalidResult' }
          )
      } finally {
        await lease.release()
      }
      await assertCurrent()
      return action.result === 'inline' ? receipt : { kind: 'none' }
    } finally {
      unsubscribe()
    }
  }
}
