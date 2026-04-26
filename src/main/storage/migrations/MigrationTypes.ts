export interface StorageMigration {
  version: number
  name: string
  upSql: string
}
