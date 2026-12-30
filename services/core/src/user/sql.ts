export type SqlParam = string | number | bigint | null | Uint8Array;

export type SqlRow = Record<string, unknown>;

export interface SqlStatement {
  get(...params: SqlParam[]): SqlRow | undefined;
  all(...params: SqlParam[]): SqlRow[];
  run(...params: SqlParam[]): { changes: number | bigint };
}

export interface SqlDb {
  prepare(sql: string): SqlStatement;
  exec(sql: string): void;
  transaction<T>(work: () => T): T;
  close(): void;
}
