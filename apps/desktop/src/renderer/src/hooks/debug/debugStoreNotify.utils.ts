export function createRafNotifier(notify: () => void): () => void {
  let scheduled = false

  return (): void => {
    if (scheduled) return
    scheduled = true
    requestAnimationFrame(() => {
      scheduled = false
      notify()
    })
  }
}
