import { type ReactElement, useEffect, useMemo, useState } from 'react'

import { isEmpty, toOptional } from '@velaros/core'
import type { WorkbenchChatSessionSurfaceProps } from '@velaros/workbench/composition'
import { useWorkbenchI18n } from '@velaros/workbench/i18n'
import { buildWorkbenchCommentsContext } from '@velaros/workbench/models/actions/workbenchCommentHandoff'
import {
  formatWorkbenchCommentLocation,
  removeWorkbenchComment,
  removeWorkbenchComments,
  useWorkbenchComments,
} from '@velaros/workbench/models/comments/workbenchCommentStore'

import type { ChatInputCommentMentions } from '@components/chat/composer/chatInputTypes'
import { ChatSessionPaneSurface } from '@/features/chat/surfaces/ChatSessionPaneSurface'

import { useDesktopWorkbenchAgentSurface } from './useDesktopWorkbenchAgentSurface'

export function DesktopWorkbenchChatSessionSurface({
  conversationRefreshKey,
  projectRoot,
  currentFilePath,
  pendingBrowserElementSelections,
  onBrowserElementSelectionsConsumed,
  onOpenFileChange,
  onOpenWorkspacePath,
  onReviewFileChanges,
}: WorkbenchChatSessionSurfaceProps): ReactElement {
  const { composer, conversation, execution, session } = useDesktopWorkbenchAgentSurface({
    projectRoot,
  })
  const { t, locale } = useWorkbenchI18n()
  const scopedConversationRefreshKey = [
    conversationRefreshKey,
    conversation.conversationState.activeMemberSessionId,
  ].join(':workspace:')

  const comments = useWorkbenchComments(projectRoot)
  const [selectedCommentIds, setSelectedCommentIds] = useState<string[]>([])

  useEffect(() => {
    const sessionSelections = pendingBrowserElementSelections.filter(
      (item) => item.targetSessionId === session.id
    )
    if (isEmpty(sessionSelections)) return

    sessionSelections.forEach((item) => {
      composer.addBrowserElementSelection(item.selection)
    })
    onBrowserElementSelectionsConsumed?.(sessionSelections.map((item) => item.deliveryId))
  }, [
    composer.addBrowserElementSelection,
    onBrowserElementSelectionsConsumed,
    pendingBrowserElementSelections,
    session.id,
  ])

  useEffect(() => {
    setSelectedCommentIds((prev) => {
      const next = prev.filter((id) => comments.some((comment) => comment.id === id))
      return next.length === prev.length ? prev : next
    })
  }, [comments])

  const commentMentions = useMemo<ChatInputCommentMentions>(
    () => ({
      available: comments.map((comment) => ({
        id: comment.id,
        label: formatWorkbenchCommentLocation(comment),
        body: comment.body,
      })),
      selectedIds: selectedCommentIds,
      onToggleSelected: (id, selected) =>
        setSelectedCommentIds((prev) =>
          selected
            ? prev.includes(id)
              ? prev
              : [...prev, id]
            : prev.filter((existing) => existing !== id)
        ),
      onDelete: (id) => removeWorkbenchComment(id),
    }),
    [comments, selectedCommentIds]
  )

  const composerControl = useMemo(() => {
    const base = composer.control
    const inner = base.input
    const field = inner.input
    const originalOnSend = field.onSend
    return {
      ...base,
      input: {
        ...inner,
        input: {
          ...field,
          placeholder:
            comments.length > 0 ? t('workbench.chatCommentMentionHint') : field.placeholder,
          onSend: async (draft?: Parameters<typeof originalOnSend>[0]) => {
            const chosen = comments.filter((comment) => selectedCommentIds.includes(comment.id))
            const outgoing = isEmpty(chosen)
              ? draft
              : {
                  ...draft,
                  value: (() => {
                    const context = buildWorkbenchCommentsContext(chosen, locale)
                    const text = draft?.value ?? ''
                    return text ? `${context}\n\n${text}` : context
                  })(),
                }
            await originalOnSend(outgoing)
            if (!isEmpty(chosen)) {
              removeWorkbenchComments(selectedCommentIds)
              setSelectedCommentIds([])
            }
          },
        },
        features: {
          ...inner.features,
          commentMentions,
          workbenchCurrentFilePath: toOptional(currentFilePath?.trim()),
          workbenchEditorControlAvailable: true,
        },
      },
    }
  }, [composer.control, comments, currentFilePath, selectedCommentIds, commentMentions, t, locale])

  return (
    <ChatSessionPaneSurface
      capabilities={{ composer, execution }}
      composerControl={composerControl}
      composerDensity="compact"
      conversation={conversation.conversationState}
      conversationRefreshKey={scopedConversationRefreshKey}
      followLocked={conversation.followLocked}
      isLanding={conversation.isLanding}
      landingSideLayout="center"
      scrollRef={conversation.scrollRef}
      sessionId={session.id}
      showLandingWorkspaceControl={false}
      workspaceVersion={session.workspaceVersion}
      workspaceSpace={session.space}
      variant="side"
      onOpenFileChange={onOpenFileChange}
      onOpenWorkspacePath={onOpenWorkspacePath}
      onReviewFileChanges={onReviewFileChanges}
      onFollowLockedChange={conversation.setFollowLocked}
    />
  )
}
