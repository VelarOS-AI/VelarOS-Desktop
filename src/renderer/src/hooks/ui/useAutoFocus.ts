import type { RefObject } from 'react'

import { useMount } from '@hooks/generic'

export function useAutoFocus<T extends HTMLElement>(ref: RefObject<T | null>): void {
  useMount(() => { ref.current?.focus() })
}
