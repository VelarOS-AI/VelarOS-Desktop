import type { RefObject } from 'react'

import { useMount } from '@hooks/generic'

export function useAutoFocus<T extends HTMLElement>(ref: RefObject<Nullable<T>>): void {
  useMount(() => { ref.current?.focus() })
}
