import type { FeatureActionInvocation, FeatureActionReceipt } from '@velaros/ipc'
import { type FeatureActionSlot, featureManifestSdk } from '@velaros/ipc/feature-contract'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Result } from '@velaros-ai/velaros/core/result'
import { useUnmountedRef } from 'ahooks'
import { type ReactElement, useRef, useState } from 'react'

import { featureActionProvider } from '@velaros/ipc/feature-actions'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import { compareContributionKeys } from './featureViews'
import { useFeatureCatalog } from './useFeatureCatalog'

interface Props {
  slot: FeatureActionSlot
  text: string
  sessionId: string
  projectBound: boolean
}

interface Feedback {
  text: string
  result: Result<FeatureActionReceipt>
}

function ActionButton({
  label,
  request,
}: {
  label: string
  request: FeatureActionInvocation
}): ReactElement {
  const { locale } = useI18n()
  const [feedback, setFeedback] = useState<Nullable<Feedback>>(null)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const unmounted = useUnmountedRef()
  async function invoke(): Promise<void> {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setFeedback(null)
    const result = await Result.wrap(async () =>
      Result.unwrap(await rendererIpc.settings.invokeFeatureAction(request))
    )
    pending.current = false
    if (!unmounted.current) {
      setFeedback({ text: request.text, result })
      setBusy(false)
    }
  }
  const current = feedback?.text === request.text ? feedback.result : null
  return (
    <span>
      <Button size="sm" variant="outline" type="button" disabled={busy} onClick={invoke}>
        {label}
      </Button>
      {current &&
        (!current.ok ? (
          <span role="alert">{translateAppErrorMessage(locale, current.error)}</span>
        ) : (
          current.data.kind === 'inline' && <output>{String(current.data.value)}</output>
        ))}
    </span>
  )
}

/** 按公开注册键稳定排序。会话或任一安装代次变化时卸载先前点击的回执。 */
export function FeatureActions({
  slot,
  text,
  sessionId,
  projectBound,
}: Props): Nullable<ReactElement> {
  const { features } = useFeatureCatalog()
  if (slot === 'text-selection' && !text.trim()) return null
  const actions = features
    .flatMap((owner) =>
      (owner.contributes?.actions ?? []).flatMap((action) => {
        if (owner.delivery !== 'external' || !owner.generation || action.slot !== slot) return []
        const provider = featureActionProvider(owner, action, features, projectBound)
        if (!provider?.generation) return []
        const key = featureManifestSdk.contributionKey(owner.id, 'action', action.id)
        const request = {
          id: owner.id,
          generation: owner.generation,
          actionId: action.id,
          sessionId,
          slot,
          text,
        }
        return [{ key, providerGeneration: provider.generation, label: action.label, request }]
      })
    )
    .sort((a, b) => compareContributionKeys(a.key, b.key))
  if (!actions.length) return null
  return (
    <>
      {actions.map(({ key, label, request, providerGeneration }) => (
        <ActionButton
          key={JSON.stringify([sessionId, key, request.generation, providerGeneration])}
          label={label}
          request={request}
        />
      ))}
    </>
  )
}
