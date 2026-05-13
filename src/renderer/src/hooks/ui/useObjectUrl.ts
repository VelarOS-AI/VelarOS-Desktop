import { useEffect, useState } from 'react'

/** Creates an object URL for a blob and revokes it on replace/unmount. */
export function useObjectUrl(blob: Blob | undefined): string | undefined {
  const [url, setUrl] = useState<string | undefined>(undefined)

  useEffect(() => {
    if (!blob) {
      setUrl(undefined)
      return
    }

    const nextUrl = URL.createObjectURL(blob)
    setUrl(nextUrl)

    return () => {
      URL.revokeObjectURL(nextUrl)
    }
  }, [blob])

  return url
}

/** Creates object URLs for a list of blobs; revokes prior URLs when the list changes or on unmount. */
export function useObjectUrls(blobs: readonly Blob[]): string[] {
  const [urls, setUrls] = useState<string[]>([])

  useEffect(() => {
    const nextUrls = blobs.map((blob) => URL.createObjectURL(blob))
    setUrls(nextUrls)

    return () => {
      nextUrls.forEach((u) => URL.revokeObjectURL(u))
    }
  }, [blobs])

  return urls
}
