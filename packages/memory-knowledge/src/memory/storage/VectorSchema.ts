/** LanceDB 当前使用的标量索引类型。 */
type ScalarIndexKind = 'btree' | 'bitmap'

/** LanceDB listIndices() 返回中本模块关心的索引描述。 */
interface ScalarIndexDescriptor {
  name: string
  indexType: string
  columns: string[]
}

/** 查找只覆盖单个指定列的索引。 */
export function findSingleColumnIndex(
  indices: ScalarIndexDescriptor[],
  column: string
): Nullable<ScalarIndexDescriptor> {
  return toNullable(indices.find((index) => index.columns.length === 1 && index.columns[0] === column))
}

/** 判断现有索引类型是否满足期望；LanceDB 返回值大小写可能不完全稳定。 */
export function isMatchingScalarIndexType(actual: string, expected: ScalarIndexKind): boolean {
  return actual.trim().toLowerCase() === (expected === 'btree' ? 'btree' : 'bitmap')
}

export type { ScalarIndexDescriptor, ScalarIndexKind }
