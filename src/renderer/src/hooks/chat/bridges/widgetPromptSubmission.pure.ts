import type {
  EnqueueQueuedComposerDraftInput,
  QueuedComposerDraft,
} from '../composer/QueuedComposerDraftStore'

/** 先把组件输入交给原任务持有，再等待真实准入回执；失败与切换均保留原条目。 */
export function submitWidgetPrompt({
  draft,
  delivery,
  queue,
  submit,
}: {
  draft: EnqueueQueuedComposerDraftInput
  delivery: 'current' | 'after-current' | 'paused'
  queue: {
    enqueueDraft: (draft: EnqueueQueuedComposerDraftInput, options: { paused: boolean }) => string
    submitDraftById: (
      id: string,
      submit: (draft: QueuedComposerDraft) => Promise<boolean>
    ) => Promise<void>
  }
  submit: (draft: QueuedComposerDraft) => Promise<boolean>
}): Promise<void> {
  const id = queue.enqueueDraft(draft, { paused: delivery !== 'after-current' })
  return delivery === 'current' ? queue.submitDraftById(id, submit) : Promise.resolve()
}
