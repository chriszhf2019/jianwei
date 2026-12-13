import { CLAIM_MODALITY_VERSION, classifyClaimModality } from "../../utils/claimModality";
import { recordSchemaLedger } from "./schemaLedger";
import { ensureEntityTables, recountAllEntities, syncEventEntities } from "./entities";
import path from "node:path";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

const DEFAULT_DB_FILE = path.join(process.cwd(), "data", "corpus.db");

/**
 * 数据库路径必须每次调用时解析，不能定格成模块级常量。
 *
 * 之前是 `export const DB_FILE = process.env.JIANWEI_DB_FILE || 默认路径`，
 * 谁先 import 谁就把路径锁死。测试套件正是靠"先设 env 再动态 import"来切库的，
 * 于是导入顺序一变（本仓库 2026-12-12 真实发生过），整套数据库测试就会直接打在
 * 生产库上——库里至今还留着 actor='unit-test' 的审计行和 2026-10-19 建的
 * editor-test / admin-test 测试用户。改成函数后，任何时刻改 env 都生效，
 * 这类事故不再依赖模块加载顺序。
 */
export function databaseFile(): string {
  return process.env.JIANWEI_DB_FILE?.trim() || DEFAULT_DB_FILE;
}

/** 测试隔离守卫：单测运行时禁止落到仓库内的默认库。 */
function assertNotProductionDatabase(file: string): void {
  if (process.env.JIANWEI_UNIT_TEST !== "1") return;
  const resolved = path.resolve(file);
  if (resolved === path.resolve(DEFAULT_DB_FILE)) {
    throw new Error(
      `[db] 单测隔离被绕过：正在使用仓库内的默认语料库 ${resolved}。` +
        "请在测试入口设置 JIANWEI_DB_FILE 指向临时目录。"
    );
  }
}


let articleSearchFtsEnabled = false;

function ensureDirectory(): void {
  fs.mkdirSync(path.dirname(databaseFile()), { recursive: true });
}

function articleSearchBodyForMigration(article: any): string {
  return [
    article?.title || "",
    article?.subtitle || "",
    article?.summary || "",
    ...(Array.isArray(article?.tags) ? article.tags : []),
  ].join(" ");
}

/** 探测并创建 FTS5 检索表；当前 Node 未编入 fts5 时降级，全文检索改走 LIKE。 */
function ensureArticleSearchFts(db: DatabaseSync): boolean {
  try {
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS article_search USING fts5(
        article_id UNINDEXED,
        body,
        tokenize='trigram'
      );
    `);
    return true;
  } catch (error: any) {
    const reason = String(error?.message || error);
    if (/no such module:\s*fts5/i.test(reason)) {
      console.warn("SQLite FTS5 unavailable; article search falls back to LIKE.");
      return false;
    }
    throw error;
  }
}

export function articleSearchEnabled(): boolean {
  return articleSearchFtsEnabled;
}

export function openDatabase(): DatabaseSync {
  const file = databaseFile();
  assertNotProductionDatabase(file);
  ensureDirectory();
  const db = new DatabaseSync(file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    /* 某些文件系统不支持 POSIX 权限。 */
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS articles (
      id TEXT PRIMARY KEY,
      sort_time INTEGER NOT NULL DEFAULT 0,
      source_name TEXT NOT NULL DEFAULT '',
      published_at TEXT,
      is_external INTEGER NOT NULL DEFAULT 0,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_articles_sort_time ON articles(sort_time DESC);
    CREATE INDEX IF NOT EXISTS idx_articles_source ON articles(source_name);
    CREATE INDEX IF NOT EXISTS idx_articles_source_sort ON articles(source_name, sort_time DESC);
    CREATE INDEX IF NOT EXISTS idx_articles_external_sort ON articles(is_external, sort_time DESC);

    CREATE TABLE IF NOT EXISTS article_regions (
      article_id TEXT NOT NULL,
      region TEXT NOT NULL,
      PRIMARY KEY (article_id, region)
    );
    CREATE INDEX IF NOT EXISTS idx_article_regions_region ON article_regions(region, article_id);

    CREATE TABLE IF NOT EXISTS source_checks (
      check_key TEXT PRIMARY KEY,
      source_url TEXT NOT NULL,
      status TEXT NOT NULL,
      content_hash TEXT,
      checked_at TEXT NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_source_checks_checked_at ON source_checks(checked_at DESC);

    -- 信源注册表（3.0 P1）：把"feed URL 列表"升级为可管理的来源条目。
    -- 只新增表，不改 source_checks / articles；last_success_at / last_failure_at
    -- 由后续采集任务回填，未回填前如实显示"未检查"。
    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      domain TEXT NOT NULL DEFAULT '',
      layer INTEGER NOT NULL DEFAULT 2,
      authority TEXT NOT NULL DEFAULT 'professional',
      country TEXT NOT NULL DEFAULT '',
      region TEXT NOT NULL DEFAULT '',
      language TEXT NOT NULL DEFAULT '',
      source_type TEXT NOT NULL DEFAULT 'media',
      independence_group TEXT NOT NULL DEFAULT '',
      access_method TEXT NOT NULL DEFAULT 'rss',
      url TEXT NOT NULL DEFAULT '',
      license_status TEXT NOT NULL DEFAULT 'public',
      enabled INTEGER NOT NULL DEFAULT 1,
      update_frequency_min INTEGER,
      last_success_at TEXT,
      last_failure_at TEXT,
      payload TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sources_layer ON sources(layer);
    CREATE INDEX IF NOT EXISTS idx_sources_enabled ON sources(enabled);
    CREATE INDEX IF NOT EXISTS idx_sources_country ON sources(country);

    -- 事件（3.0 P2）：派生聚类落库后的稳定快照。id 来自派生时的锚点文章，
    -- 人工合并/拆分（P2-2）通过 event_edits 留痕，不静默改写。
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL DEFAULT 'new',
      first_seen_at TEXT NOT NULL,
      last_changed_at TEXT NOT NULL,
      article_count INTEGER NOT NULL DEFAULT 0,
      source_count INTEGER NOT NULL DEFAULT 0,
      independent_source_count INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      payload TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_events_active ON events(active);
    CREATE INDEX IF NOT EXISTS idx_events_last_changed ON events(last_changed_at);

    CREATE TABLE IF NOT EXISTS event_articles (
      event_id TEXT NOT NULL,
      article_id TEXT NOT NULL,
      added_at TEXT NOT NULL,
      PRIMARY KEY (event_id, article_id)
    );
    CREATE INDEX IF NOT EXISTS idx_event_articles_article ON event_articles(article_id);

    CREATE TABLE IF NOT EXISTS event_edits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at TEXT NOT NULL,
      event_id TEXT NOT NULL,
      action TEXT NOT NULL,
      actor TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_event_edits_event ON event_edits(event_id);

    -- 人工合并/拆分决定：重建时先按派生聚类再应用，人工决定不被静默丢弃。
    CREATE TABLE IF NOT EXISTS event_overrides (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      payload TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      actor TEXT NOT NULL,
      created_at TEXT NOT NULL,
      deactivated_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_event_overrides_active ON event_overrides(active);

    -- 主张与证据（3.0 P3）：直接落库既有派生结果（claim 文本、verdict、证据引用），
    -- 不额外生成内容；证据保留原文引文、核验状态与独立性分组，便于逐条回溯。
    CREATE TABLE IF NOT EXISTS claims (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      text TEXT NOT NULL,
      verdict TEXT NOT NULL,
      confidence REAL,
      generated_by TEXT NOT NULL,
      evidence_count INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      payload TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_claims_event ON claims(event_id, active);

    CREATE TABLE IF NOT EXISTS evidence (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      claim_id TEXT,
      article_id TEXT,
      relation TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_name TEXT NOT NULL DEFAULT '',
      source_url TEXT,
      published_at TEXT,
      quote TEXT,
      verification TEXT NOT NULL DEFAULT 'unverified',
      matched_offset INTEGER,
      content_hash TEXT,
      independence_group TEXT,
      note TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      payload TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_evidence_event ON evidence(event_id, active);
    CREATE INDEX IF NOT EXISTS idx_evidence_claim ON evidence(claim_id);

    CREATE TABLE IF NOT EXISTS claim_evidence (
      claim_id TEXT NOT NULL,
      evidence_id TEXT NOT NULL,
      added_at TEXT NOT NULL,
      PRIMARY KEY (claim_id, evidence_id)
    );
    CREATE INDEX IF NOT EXISTS idx_claim_evidence_evidence ON claim_evidence(evidence_id);

    -- 冲突（3.0 验收 A-EVD-05）：两条独立来源的说法并列留存。
    -- candidate 只表示"系统发现数值不一致"，不代表系统判定谁对；
    -- 只有人工 confirmed 后才在页面上标为"已确认的冲突"。
    CREATE TABLE IF NOT EXISTS claim_conflicts (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      left_claim_id TEXT NOT NULL,
      right_claim_id TEXT NOT NULL,
      left_evidence_id TEXT,
      right_evidence_id TEXT,
      field TEXT NOT NULL DEFAULT '',
      left_value TEXT NOT NULL DEFAULT '',
      right_value TEXT NOT NULL DEFAULT '',
      reason TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'candidate',
      detected_by TEXT NOT NULL DEFAULT 'deterministic',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_claim_conflicts_event ON claim_conflicts(event_id, status);

    -- 修订（A-EVD-05）：旧值与新值两行并存，旧证据只标记 superseded，不删除、不覆盖。
    CREATE TABLE IF NOT EXISTS evidence_revisions (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      evidence_id TEXT NOT NULL,
      supersedes_id TEXT,
      field TEXT NOT NULL DEFAULT '',
      old_value TEXT NOT NULL DEFAULT '',
      new_value TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      actor TEXT NOT NULL DEFAULT 'system',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_evidence_revisions_event ON evidence_revisions(event_id, created_at);

    -- 时间线（3.0 P4）：每条记录带明确的"时间来源"kind，绝不把发布时间当事件时间。
    -- kind：published_at=原文发布时间，ingested_at=首次入库时间，event_first_seen=事件首次出现，
    -- snapshot_written=快照写入时间，event_time=原文明确给出的事件发生时间（无则为空，不猜）。
    CREATE TABLE IF NOT EXISTS event_timeline (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      at TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      source_name TEXT,
      article_id TEXT,
      source_url TEXT,
      payload TEXT NOT NULL DEFAULT '{}',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_event_timeline_event ON event_timeline(event_id, at);
    CREATE INDEX IF NOT EXISTS idx_event_timeline_kind ON event_timeline(kind);

    -- 覆盖日快照：每天一行，供 7 天观察期与验收复算；只增不改，历史不可编辑。
    CREATE TABLE IF NOT EXISTS source_coverage_daily (
      day TEXT PRIMARY KEY,
      registered INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 0,
      checked INTEGER NOT NULL DEFAULT 0,
      ok INTEGER NOT NULL DEFAULT 0,
      stale INTEGER NOT NULL DEFAULT 0,
      failing INTEGER NOT NULL DEFAULT 0,
      never_checked INTEGER NOT NULL DEFAULT 0,
      corpus_sources INTEGER NOT NULL DEFAULT 0,
      articles_total INTEGER NOT NULL DEFAULT 0,
      top1_share REAL NOT NULL DEFAULT 0,
      hhi REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_usage_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at TEXT NOT NULL,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      prompt_chars INTEGER NOT NULL DEFAULT 0,
      output_chars INTEGER NOT NULL DEFAULT 0,
      prompt_tokens INTEGER,
      output_tokens INTEGER,
      total_tokens INTEGER,
      operation TEXT,
      status TEXT NOT NULL DEFAULT 'success',
      error TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ai_usage_at ON ai_usage_events(at DESC);

    CREATE TABLE IF NOT EXISTS audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at TEXT NOT NULL,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT,
      entity_id TEXT,
      status TEXT NOT NULL DEFAULT 'success',
      metadata TEXT,
      previous_hash TEXT,
      integrity_hash TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_events_at ON audit_events(at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_events_action ON audit_events(action, at DESC);

    CREATE TABLE IF NOT EXISTS article_analyses (
      analysis_key TEXT PRIMARY KEY,
      article_id TEXT,
      title TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '科技前沿',
      provider TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      hit_count INTEGER NOT NULL DEFAULT 1,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_article_analyses_article_id ON article_analyses(article_id);
    CREATE INDEX IF NOT EXISTS idx_article_analyses_updated ON article_analyses(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_article_analyses_category ON article_analyses(category);

    -- 正文补抓失败台账（3.0.6）：记录每篇最近一次抓取结果，
    -- 失败的文章在冷却期内不再重复尝试，避免每轮都去打同一个死链。
    CREATE TABLE IF NOT EXISTS processing_retries (
      article_id TEXT PRIMARY KEY,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_reason TEXT NOT NULL DEFAULT '',
      last_ok INTEGER NOT NULL DEFAULT 0,
      last_attempt_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_processing_retries_at ON processing_retries(last_attempt_at DESC);

    -- 正文统计快照（3.0.7）：七级处理状态只需要每篇的正文字数、正文来源、
    -- 是否有七要素。原来每次统计都逐行 json_extract(payload)，14k 篇要读
    -- 250MB 的 payload；写库时顺手存一份小的，统计时只查这张表。
    CREATE TABLE IF NOT EXISTS article_content_stats (
      article_id TEXT PRIMARY KEY,
      payload_hash TEXT NOT NULL DEFAULT '',
      content_length INTEGER NOT NULL DEFAULT 0,
      content_basis TEXT NOT NULL DEFAULT '',
      has_seven INTEGER NOT NULL DEFAULT 0,
      sort_time INTEGER NOT NULL DEFAULT 0,
      source_name TEXT NOT NULL DEFAULT '',
      published_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      must_change_password INTEGER NOT NULL DEFAULT 0,
      approval_status TEXT NOT NULL DEFAULT 'approved',
      approved_at TEXT,
      approved_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS user_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id, expires_at);

    CREATE TABLE IF NOT EXISTS user_preferences (
      user_id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wechat_reminder_handoffs (
      code TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      decision_id TEXT NOT NULL,
      title TEXT NOT NULL,
      due_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wechat_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      openid TEXT NOT NULL,
      template_id TEXT NOT NULL,
      decision_id TEXT NOT NULL,
      title TEXT NOT NULL,
      due_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      sent_at TEXT,
      UNIQUE(openid, decision_id)
    );
    CREATE INDEX IF NOT EXISTS idx_wechat_subscriptions_due
      ON wechat_subscriptions(status, due_at, attempts);

    CREATE TABLE IF NOT EXISTS guest_usage (
      guest_id TEXT PRIMARY KEY,
      deep_reads INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_guest_usage_updated ON guest_usage(updated_at DESC);

    CREATE TABLE IF NOT EXISTS evaluation_annotations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task TEXT NOT NULL,
      sample_key TEXT NOT NULL,
      annotator TEXT NOT NULL,
      label TEXT NOT NULL,
      payload TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(task, sample_key, annotator)
    );
    CREATE INDEX IF NOT EXISTS idx_evaluation_task ON evaluation_annotations(task, sample_key);

    CREATE TABLE IF NOT EXISTS evaluation_adjudications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task TEXT NOT NULL,
      sample_key TEXT NOT NULL,
      adjudicator TEXT NOT NULL,
      label TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(task, sample_key)
    );
    CREATE INDEX IF NOT EXISTS idx_adjudications_task ON evaluation_adjudications(task, sample_key);

    CREATE TABLE IF NOT EXISTS evaluation_gold_sets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task TEXT NOT NULL,
      version TEXT NOT NULL,
      sample_count INTEGER NOT NULL,
      data_hash TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(task, version)
    );
    CREATE INDEX IF NOT EXISTS idx_gold_sets_task ON evaluation_gold_sets(task, created_at DESC);

    CREATE TABLE IF NOT EXISTS prediction_contracts (
      id TEXT PRIMARY KEY,
      article_id TEXT NOT NULL,
      question TEXT NOT NULL,
      created_at TEXT NOT NULL,
      target_verification_date TEXT NOT NULL,
      status TEXT NOT NULL,
      resolved_at TEXT,
      payload TEXT NOT NULL,
      integrity_hash TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_prediction_contracts_status
      ON prediction_contracts(status, target_verification_date);

    CREATE TABLE IF NOT EXISTS prediction_outcome_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      contract_id TEXT NOT NULL,
      reviewer TEXT NOT NULL,
      decision TEXT NOT NULL,
      notes TEXT,
      payload TEXT NOT NULL,
      integrity_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(contract_id, reviewer)
    );
    CREATE INDEX IF NOT EXISTS idx_prediction_reviews_contract
      ON prediction_outcome_reviews(contract_id, created_at);

    CREATE TABLE IF NOT EXISTS event_outcome_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL,
      owner_user_id TEXT NOT NULL DEFAULT 'local',
      reviewer TEXT NOT NULL,
      verdict TEXT NOT NULL,
      title TEXT,
      basis TEXT,
      source_url TEXT,
      grade TEXT,
      snapshot_timing TEXT,
      caliber_version TEXT,
      payload TEXT NOT NULL,
      integrity_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(event_id, owner_user_id, reviewer)
    );
    CREATE INDEX IF NOT EXISTS idx_event_outcome_reviews_owner
      ON event_outcome_reviews(owner_user_id, event_id, created_at);

    CREATE TABLE IF NOT EXISTS shadow_judgments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL,
      owner_user_id TEXT NOT NULL DEFAULT 'local',
      kind TEXT NOT NULL,
      probability REAL,
      rationale TEXT,
      title TEXT,
      grade TEXT,
      deadline_at TEXT,
      payload TEXT NOT NULL,
      integrity_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(event_id, owner_user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_shadow_judgments_owner
      ON shadow_judgments(owner_user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS error_attributions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      contract_id TEXT NOT NULL,
      owner_user_id TEXT NOT NULL DEFAULT 'local',
      stages TEXT NOT NULL,
      note TEXT,
      payload TEXT NOT NULL,
      integrity_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(contract_id, owner_user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_error_attributions_owner
      ON error_attributions(owner_user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS after_action_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      contract_id TEXT NOT NULL,
      owner_user_id TEXT NOT NULL DEFAULT 'local',
      surprise TEXT NOT NULL,
      why TEXT NOT NULL,
      keep TEXT NOT NULL,
      improve TEXT NOT NULL,
      payload TEXT NOT NULL,
      integrity_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(contract_id, owner_user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_after_action_reviews_owner
      ON after_action_reviews(owner_user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS prediction_ledger_snapshots (
      version TEXT NOT NULL,
      owner_user_id TEXT NOT NULL DEFAULT 'local',
      contract_count INTEGER NOT NULL,
      review_count INTEGER NOT NULL,
      data_hash TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (owner_user_id, version)
    );
    CREATE INDEX IF NOT EXISTS idx_prediction_snapshots_created
      ON prediction_ledger_snapshots(created_at DESC);

    CREATE TABLE IF NOT EXISTS causal_node_feedback (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      article_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      node_label TEXT NOT NULL,
      verdict TEXT NOT NULL,
      note TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, article_id, node_id)
    );
    CREATE INDEX IF NOT EXISTS idx_causal_feedback_article
      ON causal_node_feedback(article_id, updated_at DESC);

    -- 运行时可调配置（如首页排序权重），默认值仍以代码为准
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    -- 通用纠偏反馈：只收集供人工复核，不即时改变线上分类/监控匹配结果
    CREATE TABLE IF NOT EXISTS user_feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      from_value TEXT,
      to_value TEXT,
      note TEXT,
      payload TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      processed_at TEXT,
      processed_by TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_user_feedback_kind
      ON user_feedback(kind, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_user_feedback_user
      ON user_feedback(user_id, created_at DESC);

    -- 批量生成埋点：记录成功/失败/耗时与中止原因，供管理端评估真实使用效果
    CREATE TABLE IF NOT EXISTS batch_run_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      skill TEXT NOT NULL,
      total INTEGER NOT NULL,
      succeeded INTEGER NOT NULL,
      failed INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL,
      stopped_reason TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_batch_run_skill
      ON batch_run_events(skill, created_at DESC);
  `);
  const predictionColumns = db.prepare("PRAGMA table_info(prediction_contracts)").all() as Array<{ name: string }>;
  if (!predictionColumns.some((column) => column.name === "owner_user_id")) {
    db.exec("ALTER TABLE prediction_contracts ADD COLUMN owner_user_id TEXT NOT NULL DEFAULT 'local'");
  }
  const predictionSnapshotColumns = db.prepare("PRAGMA table_info(prediction_ledger_snapshots)").all() as Array<{ name: string; pk: number }>;
  if (!predictionSnapshotColumns.some((column) => column.name === "owner_user_id")) {
    db.exec("ALTER TABLE prediction_ledger_snapshots ADD COLUMN owner_user_id TEXT NOT NULL DEFAULT 'local'");
  }
  const snapshotKeyColumns = db.prepare("PRAGMA table_info(prediction_ledger_snapshots)").all() as Array<{ name: string; pk: number }>;
  const hasCompositeSnapshotKey =
    snapshotKeyColumns.some((column) => column.name === "owner_user_id" && column.pk > 0)
    && snapshotKeyColumns.some((column) => column.name === "version" && column.pk > 0);
  if (!hasCompositeSnapshotKey) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`
        DROP TABLE IF EXISTS prediction_ledger_snapshots_v2;
        CREATE TABLE prediction_ledger_snapshots_v2 (
          version TEXT NOT NULL,
          owner_user_id TEXT NOT NULL DEFAULT 'local',
          contract_count INTEGER NOT NULL,
          review_count INTEGER NOT NULL,
          data_hash TEXT NOT NULL,
          payload TEXT NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (owner_user_id, version)
        );
        INSERT INTO prediction_ledger_snapshots_v2 (
          version, owner_user_id, contract_count, review_count, data_hash, payload, created_at
        )
        SELECT version, owner_user_id, contract_count, review_count, data_hash, payload, created_at
        FROM prediction_ledger_snapshots;
        DROP TABLE prediction_ledger_snapshots;
        ALTER TABLE prediction_ledger_snapshots_v2 RENAME TO prediction_ledger_snapshots;
      `);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_prediction_snapshots_created
      ON prediction_ledger_snapshots(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_prediction_snapshots_owner
      ON prediction_ledger_snapshots(owner_user_id, created_at DESC)
  `);
  const userColumns = db.prepare("PRAGMA table_info(users)").all() as Array<{ name: string }>;
  if (!userColumns.some((column) => column.name === "must_change_password")) {
    db.exec("ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0");
  }
  if (!userColumns.some((column) => column.name === "approval_status")) {
    db.exec("ALTER TABLE users ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'approved'");
  }
  if (!userColumns.some((column) => column.name === "approved_at")) {
    db.exec("ALTER TABLE users ADD COLUMN approved_at TEXT");
  }
  if (!userColumns.some((column) => column.name === "approved_by")) {
    db.exec("ALTER TABLE users ADD COLUMN approved_by TEXT");
  }
  // 3.0 P4：首次入库时间单独留存，与发布时间严格分开；历史行留空，不用写入时间冒充。
  const articleTimelineColumns = db.prepare("PRAGMA table_info(articles)").all() as Array<{ name: string }>;
  if (!articleTimelineColumns.some((column) => column.name === "first_ingested_at")) {
    db.exec("ALTER TABLE articles ADD COLUMN first_ingested_at TEXT");
  }
  // 3.0.7：article_content_stats 从「正文三列」扩成处理状态所需的完整小表；
  // 旧版少列时直接重建（表是派生数据，ensureContentStats 会按需补齐）。
  const contentStatsColumns = db.prepare("PRAGMA table_info(article_content_stats)").all() as Array<{ name: string }>;
  if (contentStatsColumns.length > 0 && !contentStatsColumns.some((column) => column.name === "sort_time")) {
    db.exec("DROP TABLE article_content_stats");
    db.exec(`
      CREATE TABLE article_content_stats (
        article_id TEXT PRIMARY KEY,
        payload_hash TEXT NOT NULL DEFAULT '',
        content_length INTEGER NOT NULL DEFAULT 0,
        content_basis TEXT NOT NULL DEFAULT '',
        has_seven INTEGER NOT NULL DEFAULT 0,
        sort_time INTEGER NOT NULL DEFAULT 0,
        source_name TEXT NOT NULL DEFAULT '',
        published_at TEXT,
        updated_at TEXT NOT NULL
      );
    `);
  }
  const evidenceColumns = db.prepare("PRAGMA table_info(evidence)").all() as Array<{ name: string }>;
  if (evidenceColumns.length > 0 && !evidenceColumns.some((column) => column.name === "superseded_by")) {
    db.exec("ALTER TABLE evidence ADD COLUMN superseded_by TEXT");
  }
  // P1：主张口径与证据独立性（加列不删列；旧行先给默认值，再按规则回填）。
  const claimColumns = db.prepare("PRAGMA table_info(claims)").all() as Array<{ name: string }>;
  const ensureClaimColumn = (name: string, ddl: string) => {
    if (claimColumns.length > 0 && !claimColumns.some((column) => column.name === name)) {
      db.exec(`ALTER TABLE claims ADD COLUMN ${ddl}`);
    }
  };
  ensureClaimColumn("claim_type", "claim_type TEXT NOT NULL DEFAULT 'unknown'");
  ensureClaimColumn("claim_status", "claim_status TEXT NOT NULL DEFAULT 'unknown'");
  ensureClaimColumn("modality_method", "modality_method TEXT NOT NULL DEFAULT ''");
  ensureClaimColumn("modality_confidence", "modality_confidence REAL");
  ensureClaimColumn("asserted_at", "asserted_at TEXT");
  ensureClaimColumn("confirmed_at", "confirmed_at TEXT");
  ensureClaimColumn("valid_from", "valid_from TEXT");
  ensureClaimColumn("valid_to", "valid_to TEXT");
  const evidenceIndependenceColumns = db.prepare("PRAGMA table_info(evidence)").all() as Array<{ name: string }>;
  if (evidenceIndependenceColumns.length > 0 && !evidenceIndependenceColumns.some((column) => column.name === "independence")) {
    db.exec("ALTER TABLE evidence ADD COLUMN independence TEXT NOT NULL DEFAULT 'unknown'");
  }
  if (evidenceIndependenceColumns.length > 0 && !evidenceIndependenceColumns.some((column) => column.name === "extraction")) {
    db.exec("ALTER TABLE evidence ADD COLUMN extraction TEXT NOT NULL DEFAULT 'derived'");
  }
  // 一次性回填：只处理还没有口径的旧主张（新主张在事件落库时已写入口径）。
  try {
    const pendingClaims = db
      .prepare(
        "SELECT id, text, created_at, payload FROM claims WHERE modality_method IS NULL OR modality_method = '' OR modality_method <> ?",
      )
      .all(CLAIM_MODALITY_VERSION) as Array<{ id: string; text: string; created_at: string; payload: string }>;
    if (pendingClaims.length > 0) {
      const update = db.prepare(
        `UPDATE claims SET claim_type = ?, claim_status = ?, modality_method = ?,
          modality_confidence = ?, asserted_at = COALESCE(asserted_at, created_at), payload = ?
         WHERE id = ?`
      );
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const row of pendingClaims) {
          const modality = classifyClaimModality(String(row.text || ""));
          let payload: Record<string, unknown> = {};
          try {
            const parsed = JSON.parse(String(row.payload || "{}"));
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) payload = parsed;
          } catch {
            payload = {};
          }
          update.run(
            modality.claimType,
            modality.claimStatus,
            modality.method,
            modality.confidence,
            JSON.stringify({ ...payload, modality, modalityBackfilled: true }),
            row.id,
          );
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }
    db.exec(`
      UPDATE evidence SET independence = CASE
        WHEN source_type IN ('official_statement', 'primary_document') THEN 'primary'
        WHEN source_type IN ('reported_media', 'wire', 'secondary') THEN 'secondary'
        ELSE 'unknown' END
      WHERE independence = 'unknown' AND source_type <> ''
    `);
  } catch {
    // 迁移失败不阻断启动：列已加好，事件下次落库会重新写入。
  }
  // P2：实体索引（只从事件快照的 subject/entities 派生，不调用模型）。
  // 只补还没有实体提及的事件；新事件在落库时同步，别名归并只走 entityGraph 的明确别名表。
  try {
    ensureEntityTables(db);
    const pendingEvents = db
      .prepare(
        `SELECT e.id, e.payload, e.first_seen_at FROM events e
         WHERE NOT EXISTS (SELECT 1 FROM entity_mentions m WHERE m.event_id = e.id)`,
      )
      .all() as Array<{ id: string; payload: string; first_seen_at: string | null }>;
    if (pendingEvents.length > 0) {
      const nowIso = new Date().toISOString();
      db.exec("BEGIN IMMEDIATE");
      try {
        for (const row of pendingEvents) {
          let payload: Record<string, unknown> = {};
          try {
            const parsed = JSON.parse(String(row.payload || "{}"));
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) payload = parsed;
          } catch {
            payload = {};
          }
          const entities = Array.isArray(payload.entities) ? payload.entities.map(String) : [];
          syncEventEntities(
            db,
            String(row.id),
            String(payload.subject || ""),
            entities,
            String(row.first_seen_at || ""),
            nowIso,
            { recount: false },
          );
        }
        recountAllEntities(db, nowIso);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }
  } catch {
    // 实体索引失败不阻断启动：下次启动会补，事件落库时也会同步。
  }
  const sourceColumns = db.prepare("PRAGMA table_info(source_checks)").all() as Array<{ name: string }>;
  if (!sourceColumns.some((column) => column.name === "page_text")) {
    db.exec("ALTER TABLE source_checks ADD COLUMN page_text TEXT");
  }
  const feedbackColumns = db.prepare("PRAGMA table_info(user_feedback)").all() as Array<{ name: string }>;
  if (!feedbackColumns.some((column) => column.name === "status")) {
    db.exec("ALTER TABLE user_feedback ADD COLUMN status TEXT NOT NULL DEFAULT 'pending'");
  }
  if (!feedbackColumns.some((column) => column.name === "processed_at")) {
    db.exec("ALTER TABLE user_feedback ADD COLUMN processed_at TEXT");
  }
  if (!feedbackColumns.some((column) => column.name === "processed_by")) {
    db.exec("ALTER TABLE user_feedback ADD COLUMN processed_by TEXT");
  }
  // 旧版逐引句结论没有正文快照，无法复核；清除后由当前证据和页面快照重新生成。
  db.prepare(
    "DELETE FROM source_checks WHERE page_text IS NULL AND status IN ('verified_quote', 'quote_not_found', 'quote_too_short')"
  ).run();
  const articleColumns = db.prepare("PRAGMA table_info(articles)").all() as Array<{ name: string }>;
  if (!articleColumns.some((column) => column.name === "payload_hash")) {
    db.exec("ALTER TABLE articles ADD COLUMN payload_hash TEXT");
  }
  const articleCount = Number((db.prepare("SELECT COUNT(*) AS count FROM articles").get() as any)?.count || 0);
  const regionCount = Number((db.prepare("SELECT COUNT(*) AS count FROM article_regions").get() as any)?.count || 0);
  articleSearchFtsEnabled = ensureArticleSearchFts(db);

  // 结构台账：只记录，不改变上面的迁移行为；失败不得阻断启动。
  try {
    const ledger = recordSchemaLedger(db);
    if (ledger.changed) {
      const detail = [
        ledger.added.length ? `新增 ${ledger.added.slice(0, 6).join(", ")}${ledger.added.length > 6 ? " …" : ""}` : "",
        ledger.removed.length ? `移除 ${ledger.removed.slice(0, 6).join(", ")}${ledger.removed.length > 6 ? " …" : ""}` : "",
      ].filter(Boolean).join("；");
      console.log(
        `[schema] ${ledger.tables} 表 / ${ledger.columns} 列 · ${
          ledger.firstRun ? "首次建立结构基线" : detail || "结构指纹变化"
        } (${ledger.fingerprint})`
      );
    }
  } catch (error) {
    console.warn("[schema] 结构台账写入失败（不影响启动）:", error);
  }

  const searchCount = articleSearchFtsEnabled
    ? Number((db.prepare("SELECT COUNT(*) AS count FROM article_search").get() as any)?.count || 0)
    : 0;
  if (articleCount > 0 && (regionCount === 0 || (articleSearchFtsEnabled && searchCount === 0))) {
    const rows = db.prepare("SELECT id, payload FROM articles").all() as Array<{ id: string; payload: string }>;
    const insertRegion = db.prepare("INSERT OR IGNORE INTO article_regions (article_id, region) VALUES (?, ?)");
    const deleteSearch = articleSearchFtsEnabled
      ? db.prepare("DELETE FROM article_search WHERE article_id = ?")
      : null;
    const insertSearch = articleSearchFtsEnabled
      ? db.prepare("INSERT INTO article_search (article_id, body) VALUES (?, ?)")
      : null;
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const row of rows) {
        try {
          const article = JSON.parse(row.payload);
          const regions = new Set<string>(
            (Array.isArray(article?.regionMentions) ? article.regionMentions : [])
              .map((item: any) => String(item?.region || "").trim())
              .filter(Boolean)
          );
          for (const region of regions) insertRegion.run(row.id, region);
          if (deleteSearch && insertSearch) {
            deleteSearch.run(row.id);
            insertSearch.run(row.id, articleSearchBodyForMigration(article));
          }
        } catch {
          /* 单条损坏数据不阻断索引迁移。 */
        }
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return db;
}
