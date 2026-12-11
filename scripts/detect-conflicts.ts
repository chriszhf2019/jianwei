import { openDatabase } from "../src/server/database/connection";
import { detectEventConflicts } from "../src/server/database/claimConflicts";

/**
 * 批量登记冲突候选（只登记，不判定）。
 * 默认只看独立来源 ≥2 的事件；--all 才扫描全部活跃事件。
 */
function argValue(name: string, fallback = ""): string {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

const LIMIT = Number(argValue("limit", "200")) || 200;
const MIN_SOURCES = Number(argValue("min-sources", "2")) || 0;
const EVENT = argValue("event", "").trim();
const ALL = process.argv.includes("--all");

const db = openDatabase();
const where = ["active = 1", "article_count >= 2"];
const params: any[] = [];
if (EVENT) {
  where.push("id = ?");
  params.push(EVENT);
} else if (!ALL && MIN_SOURCES > 0) {
  where.push("independent_source_count >= ?");
  params.push(MIN_SOURCES);
}
const events = db
  .prepare(
    `SELECT id, title, article_count, independent_source_count
     FROM events WHERE ${where.join(" AND ")}
     ORDER BY independent_source_count DESC, article_count DESC, last_changed_at DESC
     LIMIT ?`,
  )
  .all(...params, LIMIT) as any[];
db.close();

const out: Array<{ eventId: string; title: string; detected: number; created: number }> = [];
for (const event of events) {
  const result = detectEventConflicts(String(event.id));
  out.push({
    eventId: String(event.id),
    title: String(event.title || ""),
    detected: result.detected,
    created: result.created,
  });
}

console.log(
  JSON.stringify(
    {
      ok: true,
      scanned: events.length,
      withCandidates: out.filter((item) => item.detected > 0).length,
      created: out.reduce((sum, item) => sum + item.created, 0),
      events: out.filter((item) => item.detected > 0),
    },
    null,
    2,
  ),
);
