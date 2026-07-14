import type { MutableRefObject, RefObject } from 'react'

import type { GlobalMessageApi } from '@/contexts/GlobalMessageContext'

/** `useLatest(useGlobalMessage())`：ahooks 为 `MutableRefObject`，部分契约写作 `RefObject`，此处统一兼容 */
export type GlobalMessageApiRef = MutableRefObject<GlobalMessageApi> | RefObject<Nullable<GlobalMessageApi>>
