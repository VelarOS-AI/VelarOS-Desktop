import useMount from 'ahooks/lib/useMount'
import type { RefObject } from 'react'

export function useAutoFocus<T extends HTMLElement>(ref: RefObject<T | null>): void {
  useMount(() => { ref.current?.focus() })
}
