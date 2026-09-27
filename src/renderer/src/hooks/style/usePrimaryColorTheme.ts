import { useEffect } from 'react'

import { applyPrimaryColorTheme } from '@/utils/style/primaryColorTheme'

export function usePrimaryColorTheme(primaryColor: string): void {
  useEffect(() => {
    applyPrimaryColorTheme(document.documentElement.style, primaryColor)
  }, [primaryColor])
}
