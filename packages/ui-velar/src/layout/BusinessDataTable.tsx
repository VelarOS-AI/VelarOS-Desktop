import { type ReactElement } from 'react'

import { DataTable, type DataTableProps } from '@velaros/ui-foundation/layout/DataTable'

/**
 * Settings / business lists: borderless table chrome by default (`DataTable` `borderless`).
 * Prefer this over raw `DataTable` in settings and inspect flows so visual updates stay centralized.
 */
export function BusinessDataTable<T>(props: DataTableProps<T>): ReactElement {
  const { borderless = true, ...rest } = props
  return <DataTable borderless={borderless} {...rest} />
}

BusinessDataTable.displayName = 'BusinessDataTable'
