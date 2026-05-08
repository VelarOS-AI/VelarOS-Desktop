import { useMemo } from 'react'
import { useLocation } from 'react-router-dom'

export function useSearchParamValues<Key extends string>(
  keys: readonly Key[],
): Record<Key, string | null> {
  const location = useLocation()

  return useMemo(() => {
    const searchParams = new URLSearchParams(location.search)
    const values = {} as Record<Key, string | null>

    keys.forEach((key) => {
      values[key] = searchParams.get(key)
    })

    return values
  }, [keys, location.search])
}
