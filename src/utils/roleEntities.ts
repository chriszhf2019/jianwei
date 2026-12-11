/**
 * 角色实体预扫描：在调用模型前，从标题/正文中确定性地找出
 * 导演、编剧/原著、主演、制片等人物与机构，作为 Prompt 的硬约束。
 *
 * 这不是 NER 模型，只是可复核的正则启发式；命中结果必须由原文逐字支撑。
 * 目的：防止模型在原文已点名导演/原作者时，仍输出“材料未披露”。
 */

export interface RoleEntityHint {
  name: string;
  role?: string;
  /** 同一实体的其他写法（如中文名对应的英文名）。 */
  aliases?: string[];
}

const GENERIC_NAMES = /^(电影|影片|本片|该片|项目|作品|公司|工作室|媒体|报道|消息|原文|材料|导演|主演|编剧|制片|监制)$/;

function normalizeName(value: string): string {
  return String(value || '')
    .trim()
    .replace(/^[，。；：、\s"'“”‘’]+|[，。；：、\s"'“”‘’]+$/g, '')
    .replace(/\s+/g, ' ');
}

export function extractRoleEntities(text: string): RoleEntityHint[] {
  const source = String(text || '');
  if (!source.trim()) return [];
  const found = new Map<string, RoleEntityHint>();
  const aliasIndex = new Map<string, string>();

  const add = (name: string, role?: string, aliases: string[] = []) => {
    let clean = normalizeName(name);
    // 正则的“无由”分支可能把介词一起吞进来（如“由亚历克斯·加兰”），这里统一剥掉。
    clean = clean.replace(/^(?:由|将|把|被|让|向|对|与|和|及)\s*/, '');
    if (clean.length < 2 || clean.length > 40) return;
    if (GENERIC_NAMES.test(clean)) return;
    const cleanAliases = aliases
      .map(normalizeName)
      .filter((alias) => alias.length >= 2 && alias !== clean && !GENERIC_NAMES.test(alias));

    const primary = aliasIndex.get(clean.toLowerCase());
    if (primary) {
      const existing = found.get(primary);
      if (existing) {
        if (role && !existing.role) existing.role = role;
        existing.aliases = Array.from(new Set([...(existing.aliases || []), clean]));
      }
      return;
    }

    const existing = found.get(clean);
    if (existing) {
      if (role && !existing.role) existing.role = role;
      if (cleanAliases.length > 0) {
        existing.aliases = Array.from(new Set([...(existing.aliases || []), ...cleanAliases]));
        for (const alias of cleanAliases) aliasIndex.set(alias.toLowerCase(), clean);
      }
      return;
    }

    found.set(clean, {
      name: clean,
      ...(role ? { role } : {}),
      ...(cleanAliases.length ? { aliases: cleanAliases } : {}),
    });
    for (const alias of cleanAliases) aliasIndex.set(alias.toLowerCase(), clean);
  };

  const namePart = String.raw`[一-龥A-Za-z·.\-]{2,24}`;
  const parenthetical = String.raw`(?:[（(][^）)]{1,40}[）)])?`;

  // 中文：由 X（英文名）执导 / X 主演 / X 编剧 / X 制片
  const beforeRole: Array<{ role: string; re: RegExp }> = [
    { role: '导演', re: new RegExp(String.raw`由\s*(${namePart})\s*${parenthetical}\s*(?:执导|担任导演|导演此片)`, 'g') },
    { role: '编剧/原著', re: new RegExp(String.raw`由\s*(${namePart})\s*${parenthetical}\s*(?:编剧|执笔|原著|创作|参与创作|共同创作)`, 'g') },
    { role: '主演', re: new RegExp(String.raw`由\s*(${namePart})\s*${parenthetical}\s*(?:主演|出演|领衔主演)`, 'g') },
    { role: '制片/监制', re: new RegExp(String.raw`由\s*(${namePart})\s*${parenthetical}\s*(?:制片|监制)`, 'g') },
    // 无“由”的短名（2-8 个汉字）直接接角色词
    { role: '导演', re: new RegExp(String.raw`([一-龥·]{2,8})\s*${parenthetical}\s*(?:执导|担任导演)`, 'g') },
    { role: '主演', re: new RegExp(String.raw`([一-龥·]{2,8})\s*${parenthetical}\s*(?:主演|领衔主演)`, 'g') },
    { role: '编剧/原著', re: new RegExp(String.raw`(${namePart})\s*(?:参与创作|共同创作|担任编剧|担任原著)`, 'g') },
  ];

  // 中文：角色词在前，如“导演：X”“原著作者：X”
  const afterRole: Array<{ role: string; re: RegExp }> = [
    { role: '导演', re: /(?:导演|执导)[：:\s]+([一-龥A-Za-z·.\-]{2,24})/g },
    { role: '编剧/原著', re: /(?:编剧|原著作者|原著|作者|创作者)[：:\s]+([一-龥A-Za-z·.\-]{2,24})/g },
    { role: '主演', re: /(?:主演|领衔主演)[：:\s]+([一-龥A-Za-z·.\-]{2,24})/g },
    { role: '制片/监制', re: /(?:制片人|监制)[：:\s]+([一-龥A-Za-z·.\-]{2,24})/g },
  ];

  for (const { role, re } of [...beforeRole, ...afterRole]) {
    for (const match of source.matchAll(re)) add(match[1], role);
  }

  // 中文名（English Name）成对出现：合并为一个实体，英文名作为别名
  for (const match of source.matchAll(/([一-龥·]{2,12})\s*[（(]([A-Z][A-Za-z.'\- ]{1,40})[）)]/g)) {
    add(match[1], undefined, [match[2]]);
  }

  // 英文：directed by / starring / written by / creator
  const english: Array<{ role: string; re: RegExp }> = [
    { role: 'director', re: /directed by\s+([A-Z][A-Za-z.'\-]+(?:\s+[A-Z][A-Za-z.'\-]+)*)/gi },
    { role: 'starring', re: /starring\s+([A-Z][A-Za-z.'\-]+(?:\s+[A-Z][A-Za-z.'\-]+)*)/gi },
    { role: 'writer', re: /written by\s+([A-Z][A-Za-z.'\-]+(?:\s+[A-Z][A-Za-z.'\-]+)*)/gi },
    { role: 'creator', re: /(?:creator|created by)\s*[:：]?\s*([A-Z][A-Za-z.'\-]+(?:\s+[A-Z][A-Za-z.'\-]+)*)/gi },
  ];
  for (const { role, re } of english) {
    for (const match of source.matchAll(re)) add(match[1], role);
  }

  return [...found.values()].slice(0, 12);
}

/** 把角色实体格式化为 Prompt 提示行；没有命中时返回空字符串。 */
export function formatRoleEntityHints(text: string): string {
  const entities = extractRoleEntities(text);
  if (entities.length === 0) return '';
  const lines = entities.map((entity) => {
    const nameText = entity.aliases?.length ? `${entity.name}（${entity.aliases.join('、')}）` : entity.name;
    return entity.role ? `${entity.role}：${nameText}` : nameText;
  });
  return lines.join('；');
}
