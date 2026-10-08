import { useEffect } from 'react'

import { applyPrimaryColorTheme } from '@/utils/primaryColorTheme'

export function usePrimaryColorTheme(primaryColor: string): void {
  useEffect(() => {
    applyPrimaryColorTheme(document.documentElement.style, primaryColor)
  }, [primaryColor])
}
