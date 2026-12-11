INSERT OR IGNORE INTO evidence (
  id, event_id, claim_id, article_id, relation, source_type, source_name,
  source_url, published_at, quote, verification, matched_offset, content_hash,
  independence_group, note, active, payload, created_at, updated_at, superseded_by
)
SELECT 'evd_qr_short_1', event_id, claim_id, article_id, relation, source_type, source_name,
  source_url, published_at, '一人犯错，全员受罚。', 'quote_too_short', NULL, content_hash,
  independence_group, '短句（少于12字），页面正文逐字存在；不做机器判定。', 1,
  '{"manual":true,"origin":"quote_repair","supersedes":"evd_1fs68ex"}',
  strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), NULL
FROM evidence WHERE id = 'evd_1fs68ex';

UPDATE evidence SET active = 0, superseded_by = 'evd_qr_short_1',
  note = COALESCE(note,'') || ' 引文已按原文更正，旧引句保留在修订记录。',
  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE id = 'evd_1fs68ex';

INSERT OR IGNORE INTO claim_evidence (claim_id, evidence_id, added_at)
SELECT claim_id, 'evd_qr_short_1', strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM evidence WHERE id = 'evd_1fs68ex';

INSERT OR IGNORE INTO evidence_revisions (
  id, event_id, evidence_id, supersedes_id, field, old_value, new_value, note, actor, created_at
)
SELECT 'rev_qr_short_1', event_id, 'evd_qr_short_1', 'evd_1fs68ex', '引文', quote, '一人犯错，全员受罚。',
  '按来源页面正文更正引句；旧引句完整保留。', 'quote-repair', strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM evidence WHERE id = 'evd_1fs68ex';

INSERT OR IGNORE INTO evidence (
  id, event_id, claim_id, article_id, relation, source_type, source_name,
  source_url, published_at, quote, verification, matched_offset, content_hash,
  independence_group, note, active, payload, created_at, updated_at, superseded_by
)
SELECT 'evd_qr_short_2', event_id, claim_id, article_id, relation, source_type, source_name,
  source_url, published_at, '触屏不是她的全部', 'quote_too_short', NULL, content_hash,
  independence_group, '短句（少于12字），页面元描述逐字存在；不做机器判定。', 1,
  '{"manual":true,"origin":"quote_repair","supersedes":"evd_n83vrw"}',
  strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'), NULL
FROM evidence WHERE id = 'evd_n83vrw';

UPDATE evidence SET active = 0, superseded_by = 'evd_qr_short_2',
  note = COALESCE(note,'') || ' 引文已按原文更正，旧引句保留在修订记录。',
  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE id = 'evd_n83vrw';

INSERT OR IGNORE INTO claim_evidence (claim_id, evidence_id, added_at)
SELECT claim_id, 'evd_qr_short_2', strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM evidence WHERE id = 'evd_n83vrw';

INSERT OR IGNORE INTO evidence_revisions (
  id, event_id, evidence_id, supersedes_id, field, old_value, new_value, note, actor, created_at
)
SELECT 'rev_qr_short_2', event_id, 'evd_qr_short_2', 'evd_n83vrw', '引文', quote, '触屏不是她的全部',
  '按来源页面元描述更正引句；旧引句完整保留。', 'quote-repair', strftime('%Y-%m-%dT%H:%M:%fZ','now')
FROM evidence WHERE id = 'evd_n83vrw';

UPDATE claims SET evidence_count = (
  SELECT COUNT(*) FROM claim_evidence ce JOIN evidence e ON e.id = ce.evidence_id
  WHERE ce.claim_id = claims.id AND e.active = 1
), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE id IN (SELECT claim_id FROM evidence WHERE id IN ('evd_1fs68ex','evd_n83vrw'));
