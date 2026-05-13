/**
 * Renderer-side async delay; keeps timer usage in one place for easier teardown or swaps later.
 */
export async function sleepMs(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms)
  })
}
