import { canonicalEntityName, entityAliases, entityIdentity } from './entityGraph';

/**
 * 实体词典（P2 第二阶段，确定性）。
 *
 * 目的：线上只有约 16% 的文章带实体标注，事件快照因此大面积没有主体。
 * 这里不再调用模型，只用三种确定性信号补齐：
 *   1) 词表：从已有实体标注（entityMentions、coreEntity、who）里提炼实体名，
 *      只做清洗和明确别名归并，不新造名字；
 *   2) 标题主体前缀：中文财经/公司新闻常见的「公司名：……」标题，冒号前即主体；
 *   3) regionSemantics 的静态常见主体（原有逻辑，保留）。
 * 全部按“提及”记录，带 confidence；不臆造、不推断关系。
 */

/** 实体名是否出现在标题里（英文按词边界，中文按子串）。 */
export function titleContainsEntity(title: unknown, name: string): boolean {
  const text = String(title || '');
  if (!text || !name) return false;
  return isAsciiTermLocal(name)
    ? containsAsciiWordLocal(text.toLowerCase(), name.toLowerCase())
    : text.includes(name);
}

/**
 * 事件主体：只取“出现在标题里”的第一个实体。
 * 只在摘要/正文提及的实体记「提及」，不当主体——避免把顺带提到的公司说成事件主体。
 */
export function pickTitleSubject(entities: string[], title: string): string {
  for (const name of entities || []) {
    if (titleContainsEntity(title, name)) return name;
  }
  return '';
}

function isAsciiTermLocal(value: string): boolean {
  return /^[\x20-\x7e]+$/.test(value);
}

function containsAsciiWordLocal(haystack: string, needle: string): boolean {
  let from = 0;
  while (from <= haystack.length) {
    const index = haystack.indexOf(needle, from);
    if (index < 0) return false;
    const before = index > 0 ? haystack.charCodeAt(index - 1) : 0;
    const afterIndex = index + needle.length;
    const after = afterIndex < haystack.length ? haystack.charCodeAt(afterIndex) : 0;
    const isAlnum = (code: number) =>
      (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
    if (!isAlnum(before) && !isAlnum(after)) return true;
    from = index + 1;
  }
  return false;
}

export interface EntityMentionSeed {
  name: string;
  type: string;
  confidence: number;
}

export interface EntitySourceArticle {
  title?: string;
  summary?: string;
  sourceName?: string;
  entityMentions?: Array<{ name?: string; type?: string; confidence?: number }>;
  dehydratedItems?: { coreEntity?: string };
  sevenElements?: { who?: string };
}

export interface LexiconTerm {
  /** 用来在文本里匹配的字面（可能是别名） */
  surface: string;
  /** 归一后的实体名 */
  name: string;
  type: string;
  ascii: boolean;
}

export interface EntityLexicon {
  terms: LexiconTerm[];
  /** 语料里至少出现两次的标题前缀（「科安达：…」这类无后缀公司名靠它保留）。 */
  frequentTitlePrefixes: Set<string>;
  builtFrom: number;
}

/** 媒体/信源品牌不是实体，避免“IT之家”之类占据图谱中心。 */
export const MEDIA_ENTITY_NAMES = new Set([
  'IT之家', '快科技', '彭博社', '路透社', '新华社', '财联社', '36氪', '钛媒体', '量子位',
  '雷峰网', '爱范儿', '品玩', '新浪科技', '腾讯科技', '华尔街见闻', '第一财经', '界面新闻',
  '每日经济新闻', '证券时报', '上海证券报', '中国证券报', '21世纪经济报道', '经济观察报',
  '虎嗅', '极客公园', '触乐', '游研社', 'TechCrunch', 'The Verge', 'Reuters', 'Bloomberg',
  'IGN', 'IEEE', 'arXiv', 'CNBC', 'Solidot', '奇客', 'Solidot奇客', 'IEEE Spectrum',
  'MIT News', 'ScienceDaily', 'Inside Higher Ed', 'Semiconductor Engineering',
]);

/** 名字里出现这些词，说明是句子/主体描述而不是实体名。 */
const BAD_NAME_PATTERN =
  /[；;，,、（）()《》「」“”"':：]|及其|发起方|发布方|主体为|开发商|开发者|原告|被告|研究方|涉及|创始人|董事长|负责人|记者|编辑|用户|团队|社区|项目|部门|旗下|持股|投资方|的|与|和|等|系列|智能体|产品|机型|平台/;

const LABEL_PREFIX = /^(发起方|发布方|主体|原告|被告|研究方|开发商|开发者|涉及|总部位于|报道方)[:：为是]?/;

/**
 * 人工维护的知名机构名录：只收写法固定、不歧义的名字（不收“大众/现代/长城”这类普通词）。
 * 与数据提炼的词表合并使用；别名只在词典内归并，不改全局实体别名表。
 */
const CURATED_ENTITY_TERMS: Array<{ name: string; type: string; aliases?: string[] }> = [
  { name: '宝马', type: '汽车制造', aliases: ['BMW'] },
  { name: '奔驰', type: '汽车制造', aliases: ['梅赛德斯-奔驰', 'Mercedes-Benz'] },
  { name: '奥迪', type: '汽车制造', aliases: ['Audi'] },
  { name: '丰田', type: '汽车制造', aliases: ['Toyota'] },
  { name: '本田', type: '汽车制造', aliases: ['Honda'] },
  { name: '现代汽车', type: '汽车制造' },
  { name: '起亚', type: '汽车制造', aliases: ['Kia'] },
  { name: '福特', type: '汽车制造', aliases: ['Ford'] },
  { name: '通用汽车', type: '汽车制造', aliases: ['General Motors'] },
  { name: '沃尔沃', type: '汽车制造', aliases: ['Volvo'] },
  { name: '保时捷', type: '汽车制造', aliases: ['Porsche'] },
  { name: '蔚来', type: '新能源汽车', aliases: ['NIO'] },
  { name: '小鹏', type: '新能源汽车', aliases: ['小鹏汽车', 'XPeng'] },
  { name: '零跑', type: '新能源汽车', aliases: ['零跑汽车', 'Leapmotor'] },
  { name: '极氪', type: '新能源汽车', aliases: ['Zeekr'] },
  { name: '阿维塔', type: '新能源汽车', aliases: ['Avatr'] },
  { name: '赛力斯', type: '新能源汽车', aliases: ['Seres'] },
  { name: '岚图', type: '新能源汽车', aliases: ['Voyah'] },
  { name: '智己', type: '新能源汽车', aliases: ['智己汽车', 'IM Motors'] },
  { name: '深蓝汽车', type: '新能源汽车', aliases: ['Deepal'] },
  { name: '上汽集团', type: '汽车制造', aliases: ['上汽', 'SAIC'] },
  { name: '一汽集团', type: '汽车制造', aliases: ['一汽', 'FAW'] },
  { name: '东风汽车', type: '汽车制造' },
  { name: '广汽集团', type: '汽车制造', aliases: ['广汽', 'GAC'] },
  { name: '北汽集团', type: '汽车制造', aliases: ['北汽', 'BAIC'] },
  { name: '长安汽车', type: '汽车制造', aliases: ['Changan'] },
  { name: '江淮汽车', type: '汽车制造', aliases: ['JAC'] },
  { name: 'OPPO', type: '消费电子' },
  { name: 'vivo', type: '消费电子' },
  { name: '真我', type: '消费电子', aliases: ['realme'] },
  { name: '魅族', type: '消费电子', aliases: ['Meizu'] },
  { name: 'TCL', type: '消费电子' },
  { name: '海尔', type: '家电', aliases: ['Haier'] },
  { name: '美的', type: '家电', aliases: ['Midea'] },
  { name: '格力', type: '家电', aliases: ['格力电器', 'Gree'] },
  { name: '创维', type: '家电', aliases: ['Skyworth'] },
  { name: '中芯国际', type: '半导体/代工', aliases: ['SMIC'] },
  { name: '华虹', type: '半导体/代工', aliases: ['华虹半导体', 'Hua Hong'] },
  { name: '长江存储', type: '存储芯片', aliases: ['YMTC'] },
  { name: '长鑫存储', type: '存储芯片', aliases: ['CXMT'] },
  { name: '寒武纪', type: '芯片/算力', aliases: ['Cambricon'] },
  { name: '地平线', type: '芯片/算力', aliases: ['地平线机器人', 'Horizon Robotics'] },
  { name: '摩尔线程', type: '芯片/算力', aliases: ['Moore Threads'] },
  { name: '壁仞科技', type: '芯片/算力', aliases: ['Biren'] },
  { name: '燧原科技', type: '芯片/算力', aliases: ['Enflame'] },
  { name: '兆易创新', type: '半导体', aliases: ['GigaDevice'] },
  { name: '韦尔股份', type: '半导体', aliases: ['Will Semiconductor'] },
  { name: '立讯精密', type: '电子制造', aliases: ['Luxshare'] },
  { name: '工业富联', type: '电子制造', aliases: ['Foxconn Industrial Internet'] },
  { name: '京东方', type: '显示面板', aliases: ['BOE'] },
  { name: '博通', type: '半导体', aliases: ['Broadcom'] },
  { name: '德州仪器', type: '半导体', aliases: ['TI'] },
  { name: '联发科', type: '半导体', aliases: ['MediaTek'] },
  { name: '富士康', type: '电子制造', aliases: ['Foxconn'] },
  { name: '鸿海', type: '电子制造', aliases: ['Hon Hai'] },
  { name: '和硕', type: '电子制造', aliases: ['Pegatron'] },
  { name: '纬创', type: '电子制造', aliases: ['Wistron'] },
  { name: 'ARM', type: '半导体' },
  { name: '长电科技', type: '半导体', aliases: ['JCET'] },
  { name: '北方华创', type: '半导体设备', aliases: ['Naura'] },
  { name: '中微公司', type: '半导体设备', aliases: ['AMEC'] },
  { name: '拼多多', type: '互联网平台', aliases: ['PDD'] },
  { name: '快手', type: '互联网平台', aliases: ['Kuaishou'] },
  { name: '滴滴', type: '互联网平台', aliases: ['DiDi'] },
  { name: '小红书', type: '互联网平台', aliases: ['Xiaohongshu'] },
  { name: '哔哩哔哩', type: '互联网平台', aliases: ['B站', 'Bilibili'] },
  { name: '知乎', type: '互联网平台', aliases: ['Zhihu'] },
  { name: '携程', type: '互联网平台', aliases: ['Ctrip'] },
  { name: '唯品会', type: '互联网平台', aliases: ['Vipshop'] },
  { name: '商汤', type: 'AI', aliases: ['商汤科技', 'SenseTime'] },
  { name: '科大讯飞', type: 'AI', aliases: ['iFlytek'] },
  { name: '智谱', type: 'AI', aliases: ['智谱AI', 'Zhipu'] },
  { name: '月之暗面', type: 'AI', aliases: ['Moonshot'] },
  { name: 'MiniMax', type: 'AI' },
  { name: '百川智能', type: 'AI', aliases: ['Baichuan'] },
  { name: '零一万物', type: 'AI', aliases: ['01.AI'] },
  { name: '阶跃星辰', type: 'AI', aliases: ['StepFun'] },
  { name: '西门子', type: '工业', aliases: ['Siemens'] },
  { name: '博世', type: '工业', aliases: ['Bosch'] },
  { name: '松下', type: '电子', aliases: ['Panasonic'] },
  { name: '任天堂', type: '游戏', aliases: ['Nintendo'] },
  { name: '世嘉', type: '游戏', aliases: ['Sega'] },
  { name: '育碧', type: '游戏', aliases: ['Ubisoft'] },
  { name: '动视暴雪', type: '游戏', aliases: ['Activision Blizzard'] },
  { name: 'EA', type: '游戏', aliases: ['Electronic Arts'] },
  { name: '蓝色起源', type: '航天', aliases: ['Blue Origin'] },
  { name: 'Rivian', type: '新能源汽车' },
  { name: 'Lucid', type: '新能源汽车' },
  { name: '法拉第未来', type: '新能源汽车', aliases: ['Faraday Future'] },
  { name: '摩根大通', type: '金融', aliases: ['JPMorgan'] },
  { name: '高盛', type: '金融', aliases: ['Goldman Sachs'] },
  { name: '摩根士丹利', type: '金融', aliases: ['Morgan Stanley'] },
  { name: '花旗集团', type: '金融', aliases: ['Citigroup'] },
  { name: '汇丰', type: '金融', aliases: ['HSBC'] },
  { name: '瑞银', type: '金融', aliases: ['UBS'] },
  { name: '巴克莱', type: '金融', aliases: ['Barclays'] },
  { name: '德意志银行', type: '金融', aliases: ['Deutsche Bank'] },
  { name: '富国银行', type: '金融', aliases: ['Wells Fargo'] },
  { name: '美国银行', type: '金融', aliases: ['Bank of America'] },
  { name: '波音', type: '航天', aliases: ['Boeing'] },
  { name: '空客', type: '航天', aliases: ['空中客车', 'Airbus'] },
  { name: '沙特阿美', type: '能源', aliases: ['Aramco'] },
  { name: '壳牌', type: '能源', aliases: ['Shell'] },
  { name: '道达尔', type: '能源', aliases: ['TotalEnergies'] },
  { name: '埃克森美孚', type: '能源', aliases: ['ExxonMobil'] },
  { name: '雪佛龙', type: '能源', aliases: ['Chevron'] },
  { name: '辉瑞', type: '医药', aliases: ['Pfizer'] },
  { name: '诺和诺德', type: '医药', aliases: ['Novo Nordisk'] },
  { name: '礼来', type: '医药', aliases: ['Eli Lilly'] },
  { name: '默沙东', type: '医药', aliases: ['MSD'] },
  { name: '阿斯利康', type: '医药', aliases: ['AstraZeneca'] },
  { name: '罗氏', type: '医药', aliases: ['Roche'] },
  { name: '诺华', type: '医药', aliases: ['Novartis'] },
  { name: '赛诺菲', type: '医药', aliases: ['Sanofi'] },
  { name: '拜耳', type: '医药', aliases: ['Bayer'] },
  { name: '沃尔玛', type: '零售', aliases: ['Walmart'] },
  { name: '开市客', type: '零售', aliases: ['Costco'] },
  { name: '国家电网', type: '能源', aliases: ['State Grid'] },
  { name: '中国移动', type: '运营商', aliases: ['China Mobile'] },
  { name: '中国电信', type: '运营商', aliases: ['China Telecom'] },
  { name: '中国联通', type: '运营商', aliases: ['China Unicom'] },
  { name: '中国石油', type: '能源', aliases: ['PetroChina'] },
  { name: '中国石化', type: '能源', aliases: ['Sinopec'] },
  { name: '中海油', type: '能源', aliases: ['CNOOC'] },
  { name: '中国商飞', type: '航天', aliases: ['COMAC'] },
  { name: '中国中车', type: '装备制造', aliases: ['CRRC'] },
  { name: '工信部', type: '政府机构', aliases: ['工业和信息化部'] },
  { name: '财政部', type: '政府机构' },
  { name: '中国人民银行', type: '中央银行', aliases: ['央行'] },
  { name: '证监会', type: '政府机构', aliases: ['中国证监会'] },
  { name: '国家发改委', type: '政府机构', aliases: ['发改委', '国家发展改革委'] },
  { name: '市场监管总局', type: '政府机构' },
  { name: '国家医保局', type: '政府机构' },
  { name: '国家数据局', type: '政府机构' },
  { name: '国家网信办', type: '政府机构' },
  { name: '外交部', type: '政府机构' },
  { name: '国防部', type: '政府机构' },
  { name: '国务院', type: '政府机构' },
];

/** 清理一个候选实体名；不合法或像句子时返回 null。 */
export function cleanEntityName(value: unknown): string | null {
  let name = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!name) return null;
  name = name.replace(LABEL_PREFIX, '').trim();
  if (name.length < 2 || name.length > 18) return null;
  if (BAD_NAME_PATTERN.test(name)) return null;
  // 中英混排的产品名（苹果 iPhone Duo、小米 REDMI 等）不当实体
  if (/\s/.test(name) && /[一-鿿]/.test(name)) return null;
  if (/^[A-Za-z0-9 .&+-]+$/.test(name) && name.length < 3) return null;
  if (/[!@#$%^*_=<>]/.test(name)) return null;
  if (MEDIA_ENTITY_NAMES.has(name)) return null;
  const identity = entityIdentity(name);
  if (!identity) return null;
  return identity.name;
}

function firstSegment(value: unknown): string {
  return String(value ?? '').split(/[/,，、；（(：:；;]/)[0].trim();
}

function isAsciiTerm(term: string): boolean {
  return /^[\x20-\x7e]+$/.test(term);
}

/**
 * 从文章 payload 里提炼实体词典。
 * 只接受三类来源：entityMentions（非“核心主体”）、dehydratedItems.coreEntity、sevenElements.who。
 */
export function buildEntityLexicon(payloads: unknown[]): EntityLexicon {
  const byName = new Map<string, { name: string; type: string }>();
  const curatedAliases = new Map<string, string[]>();
  for (const item of CURATED_ENTITY_TERMS) {
    byName.set(item.name, { name: item.name, type: item.type });
    if (item.aliases?.length) curatedAliases.set(item.name, item.aliases);
  }
  const add = (raw: unknown, type: string) => {
    const name = cleanEntityName(raw);
    if (!name) return;
    if (!byName.has(name)) byName.set(name, { name, type: type || '其他' });
  };
  for (const raw of payloads) {
    if (!raw || typeof raw !== 'object') continue;
    const payload = raw as EntitySourceArticle;
    for (const mention of Array.isArray(payload.entityMentions) ? payload.entityMentions : []) {
      if (!mention || typeof mention !== 'object') continue;
      if (String(mention.type || '') === '核心主体') continue;
      add(mention.name, String(mention.type || '其他').trim().slice(0, 20) || '其他');
    }
    if (payload.dehydratedItems?.coreEntity) {
      add(firstSegment(payload.dehydratedItems.coreEntity), '核心主体');
    }
    if (payload.sevenElements?.who) {
      add(firstSegment(payload.sevenElements.who), '核心主体');
    }
  }
  const seenSurface = new Set<string>();
  const terms: LexiconTerm[] = [];
  for (const item of byName.values()) {
    const surfaces = new Set<string>([...entityAliases(item.name), ...(curatedAliases.get(item.name) || [])]);
    for (const surface of surfaces) {
      const key = surface.toLowerCase();
      if (seenSurface.has(key)) continue;
      if (surface.length < 2) continue;
      seenSurface.add(key);
      terms.push({ surface, name: item.name, type: item.type, ascii: isAsciiTerm(surface) });
    }
  }
  // 长词优先，避免“苹果”抢先于“苹果公司”这类更具体的词
  terms.sort((left, right) => right.surface.length - left.surface.length);
  const prefixCounts = new Map<string, number>();
  for (const raw of payloads) {
    if (!raw || typeof raw !== 'object') continue;
    const title = String((raw as EntitySourceArticle).title || '').trim();
    const match = /^([^：:]{2,12})[：:]/.exec(title);
    if (!match) continue;
    const prefix = match[1].trim().replace(REPORT_SUFFIX, '').replace(/Q[1-4]$/i, '').trim();
    if (prefix) prefixCounts.set(prefix, (prefixCounts.get(prefix) || 0) + 1);
  }
  const frequentTitlePrefixes = new Set(
    [...prefixCounts.entries()].filter(([, count]) => count >= 2).map(([prefix]) => prefix),
  );
  return { terms, frequentTitlePrefixes, builtFrom: payloads.length };
}

function containsAsciiWord(haystack: string, needle: string): boolean {
  let from = 0;
  while (from <= haystack.length) {
    const index = haystack.indexOf(needle, from);
    if (index < 0) return false;
    const before = index > 0 ? haystack.charCodeAt(index - 1) : 0;
    const afterIndex = index + needle.length;
    const after = afterIndex < haystack.length ? haystack.charCodeAt(afterIndex) : 0;
    const isAlnum = (code: number) =>
      (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
    if (!isAlnum(before) && !isAlnum(after)) return true;
    from = index + 1;
  }
  return false;
}

/**
 * 用词典在标题+摘要里找实体提及。
 * 英文名按词边界匹配（不区分大小写），中文名按子串匹配。
 */
export function matchLexiconMentions(
  article: Pick<EntitySourceArticle, 'title' | 'summary'>,
  lexicon: EntityLexicon,
  max = 6,
): EntityMentionSeed[] {
  if (!lexicon.terms.length) return [];
  const text = `${article.title || ''} ${article.summary || ''}`;
  if (!text.trim()) return [];
  const lower = text.toLowerCase();
  const out: EntityMentionSeed[] = [];
  const seen = new Set<string>();
  for (const term of lexicon.terms) {
    if (out.length >= max) break;
    const hit = term.ascii ? containsAsciiWord(lower, term.surface.toLowerCase()) : text.includes(term.surface);
    if (!hit) continue;
    const name = canonicalEntityName(term.name);
    if (seen.has(name)) continue;
    seen.add(name);
    out.push({ name, type: term.type, confidence: 0.75 });
  }
  return out;
}

const GENERIC_TITLE_PREFIX = new Set([
  '消息', '快讯', '独家', '重磅', '公告', '美股', 'A股', '港股', '盘前', '盘中', '收盘',
  '研报', '观察', '评论', '解读', '机构', '行业', '公司', '政策', '观点', '数据', '财报',
  '业绩', '市场', '今日', '早报', '晚报', '午报', '午间', '晚间', '新闻', '提示', '提醒',
  '突发', '传闻', '辟谣', '官宣', 'Report', 'Update', 'Opinion', 'Analysis', 'Explainer',
  'News', 'Exclusive', 'Breaking', 'Review', 'Editorial', 'Letter', 'Op-Ed', 'Podcast',
]);

const ORG_SUFFIX = /(公司|集团|控股|股份|科技|技术|汽车|电子|半导体|智能|数据|网络|通信|软件|银行|证券|保险|基金|医药|药业|生物|能源|电力|电池|材料|化工|机械|重工|航空|航天|物流|传媒|教育|医疗|健康|环保|装备|工业|矿业|资源|地产|置业|电器|家居|食品|乳业|酒业|服装|零售|商贸|建设|工程|水务|燃气|钢铁|有色|新材|微电|光电|传感|机器人|芯片|存储|显示|游戏|文化|旅游|酒店|联合会|协会|学会|研究院|研究所|交易所|委员会|管理局|总局|大学|学院|医院|基金会)$/;

const BAD_TITLE_PREFIX_START = /^(实测|盘点|观察|评论|解读|图解|一图|视频|直播|早报|晚报|快讯|突发|独家|深度|专题|调查|评测|体验|教程|攻略|分享|汇总|复盘|回顾|前瞻|猜想|数读|榜单)/;

const BAD_TITLE_PREFIX_BODY = /申请|发布|推出|宣布|成立|召回|起诉|回应|辟谣|澄清|财报|业绩|消息|传闻|政策|新规|新法|法案|故事|专利|草案|报告|方案|规划|指数|榜单|盘点|汇总/;

/** 「金山云Q3财报：…」「美团业绩会：…」这类前缀，先剥掉财报/业绩后缀再判断主体。 */
const REPORT_SUFFIX = /(?:Q[1-4])?(财报电话会|财报|业绩说明会|业绩会|业绩|季报|年报|公告|IPO)$/i;

/**
 * 标题里的「主体：……」前缀。中文财经稿的高置信信号：
 * 「晶泰控股：董事会主席增持」「唯品会：第三季度营收……」。
 * 只接受短前缀；带动词/泛词的（「奥迪申请新专利：…」）一律拒绝。
 */
export function titleSubjectMention(
  title: unknown,
  sourceName?: string,
  frequentPrefixes?: Set<string>,
): EntityMentionSeed | null {
  const text = String(title || '').trim();
  const match = /^([^：:]{2,12})[：:]/.exec(text);
  if (!match) return null;
  const raw = match[1].trim().replace(REPORT_SUFFIX, '').replace(/Q[1-4]$/i, '').trim();
  if (!raw || /\s/.test(raw) || raw.length > 8) return null;
  if (GENERIC_TITLE_PREFIX.has(raw)) return null;
  if (BAD_TITLE_PREFIX_START.test(raw) || BAD_TITLE_PREFIX_BODY.test(raw)) return null;
  if (/^[0-9]+$/.test(raw)) return null;
  const asciiOnly = /^[A-Za-z0-9 .&+-]+$/.test(raw);
  if (asciiOnly) {
    // arXiv 等论文标题的「缩写: 论文名」不是主体
    if (/arxiv\.org$/i.test(String(sourceName || ''))) return null;
    if (!/[A-Za-z]{2}/.test(raw)) return null;
  } else {
    // 非英文前缀必须像机构名：带公司类后缀，或在本语料里反复出现。
    const orgLike = ORG_SUFFIX.test(raw) || (frequentPrefixes?.has(raw) ?? false);
    if (!orgLike) return null;
  }
  const name = cleanEntityName(raw);
  if (!name) return null;
  return { name, type: '主体', confidence: 0.8 };
}

/** 合并多个来源的提及，按归一名字去重，保留最高置信度。 */
export function mergeEntitySeeds(...groups: EntityMentionSeed[][]): EntityMentionSeed[] {
  const merged = new Map<string, EntityMentionSeed>();
  for (const group of groups) {
    for (const seed of group) {
      const name = canonicalEntityName(seed.name);
      if (!name || name.length < 2) continue;
      const current = merged.get(name);
      if (!current || seed.confidence > current.confidence) {
        merged.set(name, { name, type: seed.type || current?.type || '其他', confidence: seed.confidence });
      }
    }
  }
  return [...merged.values()].sort((left, right) => right.confidence - left.confidence);
}

/**
 * 事件快照用的统一入口：静态常见主体 + 词典匹配 + 标题主体前缀。
 * 不调用模型；全部是确定性规则。
 */
export function inferEntityMentionsWithLexicon(
  article: EntitySourceArticle,
  lexicon: EntityLexicon | null,
  staticFallback: (article: EntitySourceArticle) => EntityMentionSeed[],
  max = 6,
): EntityMentionSeed[] {
  const statics = staticFallback(article) || [];
  const fromLexicon = lexicon ? matchLexiconMentions(article, lexicon, max) : [];
  let fromTitle = titleSubjectMention(article.title, article.sourceName, lexicon?.frequentTitlePrefixes);
  // 「小米卢伟冰：…」这类“公司+人名”的组合前缀不当实体：
  // 若前缀以词典里的实体名开头且更长，丢弃前缀，只保留词典命中。
  if (fromTitle && lexicon) {
    const composite = lexicon.terms.some(
      (term) => term.name.length >= 2 && fromTitle!.name !== term.name && fromTitle!.name.startsWith(term.name),
    );
    if (composite) fromTitle = null;
  }
  return mergeEntitySeeds(fromLexicon, fromTitle ? [fromTitle] : [], statics).slice(0, max);
}
