#!/usr/bin/env python3
"""
见微 Genway 数据质量报告（只读）。

用法：
  sudo python3 scripts/quality-report.py                 # 生产库 /opt/jianwei/data/corpus.db
  python3 scripts/quality-report.py path/to/corpus.db    # 指定库文件

只读打开数据库，输出一张 Markdown 表；不做任何写入。
每个指标都写明口径，避免"看起来专业但互相解释不了"。
"""

import sqlite3
import sys

DB = sys.argv[1] if len(sys.argv) > 1 else "/opt/jianwei/data/corpus.db"
db = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
q = lambda s, *a: db.execute(s, a).fetchone()[0]

rows = []
def add(name, value, basis):
    rows.append((name, value, basis))

total = q("select count(*) from articles")
body = q("select count(*) from articles where length(coalesce(json_extract(payload,'$.content'),'')) >= 400")
add("正文覆盖率", f"{body}/{total}（{body*100.0/max(total,1):.1f}%）", "正文 ≥400 字的文章占比")

dup = q("""select count(*) from (
  select json_extract(payload,'$.sourceUrl') u, json_extract(payload,'$.title') t
  from articles where u is not null and u <> '' group by 1,2 having count(*)>1)""")
add("同 URL+同标题重复组", str(dup), "应为 0")

src_url = q("""select count(*) from articles
  where coalesce(json_extract(payload,'$.sourceUrl'),'') like 'http%'
    and coalesce(json_extract(payload,'$.sourceName'),'') <> ''""")
add("原始链接+来源识别率", f"{src_url}/{total}（{src_url*100.0/max(total,1):.1f}%）", "有原文链接且标注来源的文章")

ev_total = q("select count(*) from events where active=1")
ev_multi = q("select count(*) from events where active=1 and article_count>=2")
ev_indep2 = q("select count(*) from events where active=1 and independent_source_count>=2")
add("事件归档", f"{ev_total} 个活跃事件，其中多篇 {ev_multi}、双独立来源 {ev_indep2}", "events 表 active=1")

multi_ev_article = q("""select count(*) from (
  select ea.article_id from event_articles ea join events e on e.id=ea.event_id and e.active=1
  group by 1 having count(distinct ea.event_id)>1)""")
add("一篇文章挂多个活跃事件", str(multi_ev_article), "应为 0；已退役事件保留历史成员不算")

split_titles = q("""select count(*) from (
  select json_extract(a.payload,'$.title') t from articles a
  join event_articles ea on ea.article_id=a.id join events e on e.id=ea.event_id and e.active=1
  where coalesce(t,'')<>'' group by 1 having count(distinct ea.event_id)>1)""")
add("同标题散在多个活跃事件", str(split_titles), "潜在漏合并")

claims = q("select count(*) from claims where active=1")
claims_with_ev = q("select count(*) from claims where active=1 and evidence_count>0")
add("主张有证据比例", f"{claims_with_ev}/{claims}（{claims_with_ev*100.0/max(claims,1):.1f}%）", "claims.evidence_count>0")

evid = q("select count(*) from evidence where active=1")
evid_verified = q("select count(*) from evidence where active=1 and verification in ('quote_verified','verified')")
evid_url = q("select count(*) from evidence where active=1 and coalesce(source_url,'') like 'http%'")
add("证据条数", f"{evid} 条，其中逐字定位成功 {evid_verified} 条，带原文链接 {evid_url} 条", "evidence 表 active=1")

tl_rich = q("""select count(*) from (
  select event_id from event_timeline where active=1 group by 1 having count(distinct kind)>=3)""")
add("时间线完整率", f"{tl_rich}/{ev_total}（{tl_rich*100.0/max(ev_total,1):.1f}%）", "至少 3 种时间线类型的事件占比")

ai_claims = q("select count(*) from claims where active=1 and generated_by<>'deterministic'")
add("AI 生成主张", f"{ai_claims} 条（主张总数 {claims}）", "claims.generated_by 非 deterministic")
analyses = q("select count(*) from article_analyses")
add("文章 AI 分析", f"{analyses} 篇", "article_analyses 表")

sj = q("select count(*) from shadow_judgments")
add("用户判断（影子判断）", f"{sj} 条", "shadow_judgments 表；0 表示还没有用户产生判断")

src_enabled = q("select count(*) from sources where enabled=1")
src_never = q("select count(*) from sources where enabled=1 and last_success_at is null")
add("启用信源", f"{src_enabled} 个，从未成功 {src_never} 个", "sources 表")

print("| 指标 | 数值 | 口径 |")
print("| --- | --- | --- |")
for name, value, basis in rows:
    print(f"| {name} | {value} | {basis} |")
