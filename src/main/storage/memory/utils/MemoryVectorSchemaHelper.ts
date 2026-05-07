type ScalarIndexKind = 'btree' | 'bitmap'

interface ScalarIndexDescriptor {
  name: string
  indexType: string
  columns: string[]
}

function findSingleColumnIndex(
  indices: ScalarIndexDescriptor[],
  column: string,
): ScalarIndexDescriptor | null {
  return indices.find((index) => index.columns.length === 1 && index.columns[0] === column) ?? null
}

function isMatchingScalarIndexType(
  actual: string,
  expected: ScalarIndexKind,
): boolean {
  return actual.trim().toLowerCase() === (expected === 'btree' ? 'btree' : 'bitmap')
}

export {
  findSingleColumnIndex,
  isMatchingScalarIndexType,
}
export type { ScalarIndexDescriptor, ScalarIndexKind }
