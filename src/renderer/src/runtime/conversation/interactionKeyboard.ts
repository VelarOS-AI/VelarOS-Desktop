/** 固定 UI 版本的表单轮播没有回车动作；宿主把回车接到卡片已有的下一题/发送按钮。UI 支持后移除此适配。 */
export function bindInteractionKeyboard(root: HTMLElement): () => void {
  const onKeyDown = (event: KeyboardEvent): void => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.repeat ||
      event.key !== 'Enter' ||
      event.shiftKey ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey
    )
      return
    const input = event.target
    if (!(input instanceof HTMLInputElement) || input.disabled || input.readOnly) return
    const card = input.closest('[data-slot="interaction"][data-status="pending"]')
    if (!card || !['form', 'choice'].includes(card.getAttribute('data-kind') ?? '')) return
    // 轮播导航末项为「下一题」或「发送」；复用按钮的必填验证和提交锁，不自行拼答案或触发跳过。
    const action = Array.from(card.querySelectorAll('button')).at(-1)
    if (!action || action.disabled) return
    event.preventDefault()
    action.click()
  }
  root.addEventListener('keydown', onKeyDown)
  return () => root.removeEventListener('keydown', onKeyDown)
}
