import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

/**
 * 结构变更台账。
 *
 * connection.ts 里有 17 处「先 PRAGMA table_info 自查、再 ALTER TABLE」的迁移：
 * 幂等，但没有记账。真出问题时回答不了「这一列是哪次启动加的、上一版长什么样、
 * 这台机器的库和另一台是否同构」——而这正是私有化部署最容易踩的坑。
 *
 * 本模块只记账、不改变任何既有行为：每次启动把「表(列…)」清单压成指纹，
 * 与上一次不同就把差异写进 schema_ledger，并把 PRAGMA user_version 同步成台账条数，
 * 便于外部脚本一眼看出库的结构版本。任何失败都不得阻断启动，调用方负责 try/catch。
 */

export interface SchemaLedgerResult {
  changed: boolean;
  /** 台账里此前没有任何记录（首次建立基线，此时的 added/removed 无意义） */
  firstRun: boolean;
  fingerprint: string;
  tables: number;
  columns: number;
  added: string[];
  removed: string[];
  members: string[];
}

function quoteTable(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** 表名 + 列名清单，按字典序，保证同一结构在任何机器上得到同一指纹。 */
export function readSchemaSnapshot(db: DatabaseSync): { fingerprint: string; tables: number; columns: number; members: string[] } {
  const tables = (
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
      )
      .all() as Array<{ name: string }>
  ).map((row) => row.name);

  const members: string[] = [];
  let columnCount = 0;
  for (const table of tables) {
    const columns = (
      db.prepare(`PRAGMA table_info(${quoteTable(table)})`).all() as Array<{ name: string }>
    ).map((column) => column.name);
    columnCount += columns.length;
    members.push(`${table}(${columns.join(",")})`);
  }
  const fingerprint = crypto.createHash("sha256").update(members.join("|")).digest("hex").slice(0, 16);
  return { fingerprint, tables: tables.length, columns: columnCount, members };
}

/** 以「表.列」为单位求差集，忽略列顺序变化。 */
export function diffColumns(before: string[], after: string[]): { added: string[]; removed: string[] } {
  const flatten = (members: string[]) => {
    const out = new Set<string>();
    for (const member of members) {
      const index = member.indexOf("(");
      const table = member.slice(0, index);
      for (const column of member.slice(index + 1, -1).split(",")) {
        if (column) out.add(`${table}.${column}`);
      }
    }
    return out;
  };
  const beforeSet = flatten(before);
  const afterSet = flatten(after);
  return {
    added: [...afterSet].filter((item) => !beforeSet.has(item)).sort(),
    removed: [...beforeSet].filter((item) => !afterSet.has(item)).sort(),
  };
}

export function recordSchemaLedger(db: DatabaseSync, now = new Date().toISOString()): SchemaLedgerResult {
  db.exec(
    `CREATE TABLE IF NOT EXISTS schema_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fingerprint TEXT NOT NULL,
      tables INTEGER NOT NULL,
      columns INTEGER NOT NULL,
      added TEXT,
      removed TEXT,
      members TEXT,
      recorded_at TEXT NOT NULL
    )`
  );

  // 旧库里的台账表可能建在没有 members 列的版本上：先补列，再读取，否则 SELECT 会直接报错。
  const ledgerColumns = (db.prepare("PRAGMA table_info(schema_ledger)").all() as Array<{ name: string }>).map(
    (column) => column.name
  );
  if (!ledgerColumns.includes("members")) {
    db.exec("ALTER TABLE schema_ledger ADD COLUMN members TEXT");
  }

  const snapshot = readSchemaSnapshot(db);
  const previous = db
    .prepare("SELECT fingerprint, members FROM schema_ledger ORDER BY id DESC LIMIT 1")
    .get() as { fingerprint: string; members?: string } | undefined;

  if (previous?.fingerprint === snapshot.fingerprint) {
    db.exec(`PRAGMA user_version = ${(db.prepare("SELECT COUNT(*) AS c FROM schema_ledger").get() as any).c}`);
    return { ...snapshot, changed: false, firstRun: false, added: [], removed: [] };
  }

  const firstRun = !previous;
  const beforeMembers = previous?.members ? JSON.parse(previous.members) : [];
  // 首次建立基线时没有可比较的上一版，diff 留空，避免把整库结构说成「新增」。
  const { added, removed } = firstRun
    ? { added: [] as string[], removed: [] as string[] }
    : diffColumns(beforeMembers, snapshot.members);
  db.prepare(
    `INSERT INTO schema_ledger (fingerprint, tables, columns, added, removed, members, recorded_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    snapshot.fingerprint,
    snapshot.tables,
    snapshot.columns,
    added.join(","),
    removed.join(","),
    JSON.stringify(snapshot.members),
    now
  );
  const rows = Number((db.prepare("SELECT COUNT(*) AS c FROM schema_ledger").get() as any)?.c || 0);
  db.exec(`PRAGMA user_version = ${rows}`);
  return { ...snapshot, changed: true, firstRun, added, removed };
}
