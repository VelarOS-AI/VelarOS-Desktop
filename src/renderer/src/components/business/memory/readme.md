# Memory Business Components

Memory business components expose stable, reusable memory surfaces used by settings and future chat/debug memory affordances.

## Public Imports

Use the business component entry:

```ts
import { MemoryOverviewPanel, MemoryRecordDetail, MemoryRecordList } from '@/components/business'
import type {
  MemoryFilterKind,
  MemoryListItem,
  MemoryOverviewAction,
  MemoryRecordDetailValue,
  MemoryRecordListItem,
} from '@/components/business'
```

Domain-specific imports are also allowed:

```ts
import {
  MemoryOverviewPanel,
  MemoryRecordDetail,
  MemoryRecordList,
} from '@/components/business/memory'
```

## Rules

- Pass view model controls, rows and detail sections into memory components; list rows include `sortTitle` / `sortUpdatedAt` for `DataTable` sorting.
- Reuse `MemoryFilterKind`, `MemoryListItem`, `MemoryDraft` and parser/format helpers from this domain when composing memory settings or future memory surfaces.
- Keep memory search, indexing, edit, archive and delete actions outside pure display components.
- Do not pass raw preload result objects into the list.
- Settings and feature hooks own localization and state transitions.
