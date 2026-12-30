import type { DurableObjectStorage } from '@cloudflare/workers-types';
import type { SqlDb, SqlParam, SqlRow, SqlStatement } from '../../user/sql.js';

function bind(param: SqlParam): string | number | null | ArrayBuffer {
  if (param instanceof Uint8Array) {
    return param.buffer.slice(param.byteOffset, param.byteOffset + param.byteLength) as ArrayBuffer;
  }
  return typeof param === 'bigint' ? Number(param) : param;
}

function unbind(row: Record<string, unknown>): SqlRow {
  const out: SqlRow = {};
  for (const [name, value] of Object.entries(row)) out[name] = value instanceof ArrayBuffer ? new Uint8Array(value) : value;
  return out;
}

export function durableObjectSql(storage: DurableObjectStorage): SqlDb {
  const sql = storage.sql;
  const rowsOf = (query: string, params: SqlParam[]): SqlRow[] => sql.exec(query, ...params.map(bind)).toArray().map(unbind);
  return {
    prepare(query: string): SqlStatement {
      return {
        get: (...params) => rowsOf(query, params)[0],
        all: (...params) => rowsOf(query, params),
        run: (...params) => {
          rowsOf(query, params);
          const changes = sql.exec('SELECT changes() AS n').one().n;
          return { changes: Number(changes) };
        },
      };
    },
    exec: (query) => {
      sql.exec(query).toArray();
    },
    transaction: (work) => storage.transactionSync(work),
    close: () => undefined,
  };
}
