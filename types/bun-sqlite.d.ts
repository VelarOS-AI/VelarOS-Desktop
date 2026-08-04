declare module 'bun:sqlite' {
  export interface DatabaseOptions {
    readonly?: boolean
    create?: boolean
    readwrite?: boolean
  }

  export interface Statement {
    all(...bindings: unknown[]): unknown[]
    get(...bindings: unknown[]): unknown
    run(...bindings: unknown[]): { changes: number; lastInsertRowid: number | bigint }
  }

  export class Database {
    public constructor(filename?: string, options?: DatabaseOptions | number)
    public prepare(sql: string): Statement
    public exec(sql: string): unknown
    public close(throwOnError?: boolean): void
  }
}
