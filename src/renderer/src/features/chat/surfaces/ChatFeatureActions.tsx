import { lazy, type ReactElement, type RefObject, Suspense, useEffect, useState } from 'react'

import { featureActionProvider } from '@velaros/ipc/feature-actions'
import { useFeatureCatalog } from '@/features/features/useFeatureCatalog'

const FeatureActions = lazy(() =>
  import('@/features/features/FeatureActions').then(({ FeatureActions }) => ({
    default: FeatureActions,
  }))
)

type TranscriptRef = RefObject<Nullable<HTMLDivElement>>

/** 只接受当前会话正文内的选区。点操作按钮时保留选区，让点击和回执属于同一次选择。 */
function TranscriptSelectionActions({
  transcript,
  sessionId,
  projectBound,
}: {
  transcript: TranscriptRef
  sessionId: string
  projectBound: boolean
}): Nullable<ReactElement> {
  const [text, setText] = useState('')
  useEffect(() => {
    const readSelection = () => {
      const selection = document.getSelection()
      const pane = transcript.current
      setText(
        selection &&
          !selection.isCollapsed &&
          pane?.contains(selection.anchorNode) &&
          pane.contains(selection.focusNode)
          ? selection.toString()
          : ''
      )
    }
    readSelection()
    document.addEventListener('selectionchange', readSelection)
    return () => document.removeEventListener('selectionchange', readSelection)
  }, [transcript])
  if (!text.trim()) return null
  return (
    <div onMouseDown={(event) => event.preventDefault()}>
      <FeatureActions
        key={text}
        slot="text-selection"
        text={text}
        sessionId={sessionId}
        projectBound={projectBound}
      />
    </div>
  )
}

export function ChatFeatureActions({
  sessionId,
  projectBound,
  draft,
  transcript,
}: {
  sessionId: string
  projectBound: boolean
  draft: string
  transcript: TranscriptRef
}): Nullable<ReactElement> {
  const { features } = useFeatureCatalog()
  const slots = new Set(
    features.flatMap((feature) =>
      feature.delivery === 'external'
        ? (feature.contributes?.actions ?? [])
            .filter(
              (action) => featureActionProvider(feature, action, features, projectBound)?.generation
            )
            .map((action) => action.slot)
        : []
    )
  )
  if (!slots.size) return null
  return (
    <Suspense fallback={null}>
      {slots.has('chat') && (
        <FeatureActions
          slot="chat"
          text={draft}
          sessionId={sessionId}
          projectBound={projectBound}
        />
      )}
      {slots.has('text-selection') && (
        <TranscriptSelectionActions
          transcript={transcript}
          sessionId={sessionId}
          projectBound={projectBound}
        />
      )}
    </Suspense>
  )
}
