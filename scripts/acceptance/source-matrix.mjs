#!/usr/bin/env node
/**
 * 3.0 G1 验收工具：信源接通矩阵。
 *
 * 从注册表读来源，对"启用"的来源在其真实运行环境里逐个探测，
 * 输出可复算的矩阵（JSON + Markdown）：每层注册/启用/探测/成功/失败、成功率、
 * 逾期来源、失败原因。默认不探测停用来源——它们没在采集，不该算进接通率。
 *
 * 用法：
 *   node scripts/acceptance/source-matrix.mjs --db /opt/jianwei/data/corpus.db \
 *     [--out /tmp/source-matrix.json] [--md /tmp/source-matrix.md]
 *     [--probe-all] [--timeout 15000] [--concurrency 4]
 *
 * 只读：不写数据库、不改采集配置。
 */
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

const args = process.argv.slice(2);
function arg(name, fallback = "") {
  const hit = args.find((item) => item === `--${name}` || item.startsWith(`--${name}=`));
  if (!hit) return fallback;
  if (hit.includes("=")) return hit.slice(hit.indexOf("=") + 1);
  const index = args.indexOf(hit);
  return args[index + 1] && !args[index + 1].startsWith("--") ? args[index + 1] : "true";
}

const dbPath = arg("db");
if (!dbPath || !fs.existsSync(dbPath)) {
  console.error("用法：node source-matrix.mjs --db <corpus.db> [--out out.json] [--md out.md]");
  process.exit(2);
}
const timeoutMs = Math.max(3000, Number(arg("timeout", "15000")) || 15000);
const concurrency = Math.max(1, Math.min(8, Number(arg("concurrency", "4")) || 4));
const probeAll = arg("probe-all", "") === "true";
const nowIso = new Date().toISOString();

const db = new DatabaseSync(dbPath, { readOnly: true });
const rows = db.prepare(
  `SELECT id, name, layer, source_type, country, language, url, enabled,
          update_frequency_min, last_success_at, last_failure_at
   FROM sources ORDER BY layer ASC, enabled DESC, name ASC`
).all();
db.close();

const LAYER_LABELS = {
  1: "国际权威通讯社与媒体",
  2: "区域权威媒体",
  3: "政府、监管与国际组织",
  4: "行业与专业研究",
  5: "企业与商业一手",
  6: "开放网络与新兴信号",
};

function health(row) {
  const success = row.last_success_at ? Date.parse(row.last_success_at) : NaN;
  const failure = row.last_failure_at ? Date.parse(row.last_failure_at) : NaN;
  const hasSuccess = Number.isFinite(success);
  const hasFailure = Number.isFinite(failure);
  if (!hasSuccess && !hasFailure) return "never_checked";
  if (hasFailure && (!hasSuccess || failure >= success)) return "failing";
  const ageDays = (Date.parse(nowIso) - success) / 86400000;
  return ageDays > 7 ? "stale" : "ok";
}

function overdue(row) {
  if (Number(row.enabled) !== 1 || !row.update_frequency_min || !row.last_success_at) return false;
  const minutes = (Date.parse(nowIso) - Date.parse(row.last_success_at)) / 60000;
  return Number.isFinite(minutes) && minutes > Number(row.update_frequency_min) * 3;
}

async function probe(url) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        "user-agent": "Mozilla/5.0 (compatible; JianweiBot/3.0; +https://new.velolabs.top)",
        accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
      },
    });
    const body = await response.text();
    const items = (body.match(/<(item|entry)[\s>]/g) || []).length;
    return {
      ok: response.ok && items > 0,
      status: response.status,
      contentType: response.headers.get("content-type") || "",
      bytes: body.length,
      items,
      durationMs: Date.now() - started,
      error: response.ok ? (items > 0 ? null : "no_items_parsed") : `http_${response.status}`,
    };
  } catch (error) {
    return {
      ok: false,
      status: null,
      contentType: "",
      bytes: 0,
      items: 0,
      durationMs: Date.now() - started,
      error: String(error?.name === "AbortError" ? "timeout" : error?.message || error).slice(0, 200),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function mapWithConcurrency(list, limit, fn) {
  const results = new Array(list.length);
  let cursor = 0;
  async function worker() {
    while (cursor < list.length) {
      const index = cursor++;
      results[index] = await fn(list[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker));
  return results;
}

const targets = rows.filter((row) => probeAll || Number(row.enabled) === 1);
const results = await mapWithConcurrency(targets, concurrency, async (row) => ({
  id: row.id,
  name: row.name,
  layer: Number(row.layer),
  sourceType: row.source_type,
  country: row.country,
  language: row.language,
  enabled: Number(row.enabled) === 1,
  url: row.url,
  dbHealth: health(row),
  overdue: overdue(row),
  lastSuccessAt: row.last_success_at || null,
  probe: await probe(row.url),
}));

const byLayer = {};
for (const layer of [1, 2, 3, 4, 5, 6]) {
  const registered = rows.filter((row) => Number(row.layer) === layer);
  const enabled = registered.filter((row) => Number(row.enabled) === 1);
  const probed = results.filter((row) => row.layer === layer);
  const success = probed.filter((row) => row.probe.ok);
  byLayer[layer] = {
    label: LAYER_LABELS[layer],
    registered: registered.length,
    enabled: enabled.length,
    probed: probed.length,
    success: success.length,
    fail: probed.length - success.length,
    successRate: probed.length ? Math.round((success.length / probed.length) * 1000) / 10 : null,
  };
}

const probed = results;
const failures = probed.filter((row) => !row.probe.ok);
const report = {
  generatedAt: nowIso,
  db: dbPath,
  probeAll: probeAll,
  totals: {
    registered: rows.length,
    enabled: rows.filter((row) => Number(row.enabled) === 1).length,
    probed: probed.length,
    success: probed.filter((row) => row.probe.ok).length,
    fail: failures.length,
    successRate: probed.length
      ? Math.round((probed.filter((row) => row.probe.ok).length / probed.length) * 1000) / 10
      : null,
    overdue: results.filter((row) => row.overdue).length,
  },
  byLayer,
  failures: failures.map((row) => ({
    name: row.name,
    layer: row.layer,
    status: row.probe.status,
    error: row.probe.error,
    durationMs: row.probe.durationMs,
  })),
  results,
};

const outPath = arg("out");
if (outPath) fs.writeFileSync(outPath, JSON.stringify(report, null, 2));

const mdPath = arg("md");
if (mdPath) {
  const lines = [];
  lines.push(`# 信源接通矩阵（G1）· ${nowIso}`);
  lines.push("");
  lines.push(`数据库：\`${dbPath}\`　探测范围：${probeAll ? "全部注册来源" : "仅启用来源"}`);
  lines.push("");
  lines.push("| 层 | 名称 | 注册 | 启用 | 探测 | 成功 | 失败 | 成功率 |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const layer of [1, 2, 3, 4, 5, 6]) {
    const item = byLayer[layer];
    lines.push(
      `| L${layer} | ${item.label} | ${item.registered} | ${item.enabled} | ${item.probed} | ${item.success} | ${item.fail} | ${item.successRate === null ? "—" : `${item.successRate}%`} |`
    );
  }
  lines.push("");
  lines.push(`合计：注册 ${report.totals.registered}，启用 ${report.totals.enabled}，探测 ${report.totals.probed}，成功 ${report.totals.success}，失败 ${report.totals.fail}，成功率 ${report.totals.successRate === null ? "—" : `${report.totals.successRate}%`}，逾期 ${report.totals.overdue}。`);
  if (failures.length) {
    lines.push("");
    lines.push("## 失败明细");
    lines.push("");
    lines.push("| 来源 | 层 | HTTP | 原因 | 耗时 |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const row of failures) {
      lines.push(`| ${row.name} | L${row.layer} | ${row.probe.status ?? "—"} | ${row.probe.error || "—"} | ${row.probe.durationMs}ms |`);
    }
  }
  fs.writeFileSync(mdPath, lines.join("\n") + "\n");
}

console.log(JSON.stringify({ totals: report.totals, byLayer }, null, 2));
if (failures.length) {
  console.log("FAILURES:");
  for (const row of failures) {
    console.log(`- L${row.layer} ${row.name}: ${row.probe.status ?? "—"} ${row.probe.error} (${row.probe.durationMs}ms)`);
  }
}
