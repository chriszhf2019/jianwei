// 事件地点词典（启发式代理）：在标题/摘要中找最早出现的国家或城市名。
// 局限：同一事件可能涉及多国，这里只给「主要涉事地点」；找不到就如实归入「未定位」。

export interface GeoPlace {
  id: string;
  name: string;
  region: string;
  lon: number;
  lat: number;
  keywords: string[];
}

export const WORLD_PLACES: GeoPlace[] = [
  { id: 'cn', name: '中国', region: '东亚', lon: 104, lat: 35, keywords: ['中国', '北京', '上海', '深圳', '杭州', '广州', '成都', '武汉', '南京', '苏州', '合肥', '天津', '重庆', '西安', '工信部', '央行', '发改委', '国务院', '证监会', '教育部'] },
  { id: 'jp', name: '日本', region: '东亚', lon: 138, lat: 37, keywords: ['日本', '东京', '大阪', '京都', '软银'] },
  { id: 'kr', name: '韩国', region: '东亚', lon: 127.5, lat: 36, keywords: ['韩国', '首尔', '三星', 'SK海力士', 'LG'] },
  { id: 'us', name: '美国', region: '北美', lon: -98, lat: 39, keywords: ['美国', '华盛顿', '白宫', '硅谷', '纽约', '加州', '得州', '美联储', '美股', '纳斯达克', '五角大楼', '国会'] },
  { id: 'ca', name: '加拿大', region: '北美', lon: -106, lat: 56, keywords: ['加拿大', '多伦多', '温哥华'] },
  { id: 'mx', name: '墨西哥', region: '拉美', lon: -102, lat: 23, keywords: ['墨西哥'] },
  { id: 'br', name: '巴西', region: '拉美', lon: -51, lat: -10, keywords: ['巴西'] },
  { id: 'ar', name: '阿根廷', region: '拉美', lon: -64, lat: -34, keywords: ['阿根廷'] },
  { id: 'uk', name: '英国', region: '欧洲', lon: -1.5, lat: 53, keywords: ['英国', '伦敦', '英格兰', '苏格兰'] },
  { id: 'fr', name: '法国', region: '欧洲', lon: 2.3, lat: 46.6, keywords: ['法国', '巴黎'] },
  { id: 'de', name: '德国', region: '欧洲', lon: 10, lat: 51, keywords: ['德国', '柏林', '慕尼黑'] },
  { id: 'eu', name: '欧盟', region: '欧洲', lon: 4.5, lat: 50.8, keywords: ['欧盟', '欧洲', '布鲁塞尔', '欧元区'] },
  { id: 'ru', name: '俄罗斯', region: '欧洲', lon: 40, lat: 56, keywords: ['俄罗斯', '莫斯科'] },
  { id: 'ua', name: '乌克兰', region: '欧洲', lon: 31, lat: 49, keywords: ['乌克兰', '基辅'] },
  { id: 'il', name: '以色列', region: '中东', lon: 35, lat: 31.5, keywords: ['以色列', '特拉维夫', '耶路撒冷'] },
  { id: 'ir', name: '伊朗', region: '中东', lon: 53, lat: 32, keywords: ['伊朗', '德黑兰'] },
  { id: 'sa', name: '沙特', region: '中东', lon: 45, lat: 24, keywords: ['沙特', '利雅得'] },
  { id: 'ae', name: '阿联酋', region: '中东', lon: 54.5, lat: 24, keywords: ['阿联酋', '迪拜', '阿布扎比'] },
  { id: 'in', name: '印度', region: '亚太', lon: 79, lat: 22, keywords: ['印度', '新德里', '班加罗尔'] },
  { id: 'sg', name: '新加坡', region: '亚太', lon: 103.8, lat: 1.35, keywords: ['新加坡'] },
  { id: 'vn', name: '越南', region: '亚太', lon: 106, lat: 16, keywords: ['越南'] },
  { id: 'id', name: '印尼', region: '亚太', lon: 113, lat: -2, keywords: ['印度尼西亚', '印尼', '雅加达'] },
  { id: 'th', name: '泰国', region: '亚太', lon: 101, lat: 15, keywords: ['泰国', '曼谷'] },
  { id: 'au', name: '澳大利亚', region: '亚太', lon: 134, lat: -25, keywords: ['澳大利亚', '悉尼', '墨尔本'] },
  { id: 'za', name: '南非', region: '非洲', lon: 24, lat: -29, keywords: ['南非'] },
  { id: 'ng', name: '尼日利亚', region: '非洲', lon: 8, lat: 9, keywords: ['尼日利亚'] },
  { id: 'eg', name: '埃及', region: '非洲', lon: 30, lat: 27, keywords: ['埃及', '开罗'] },
];

/** 找文本里最早出现的国家/城市；同位置取更长的关键词，避免「中国」压过「中国香港」这类。 */
export function locatePlace(text: string): GeoPlace | null {
  const lower = String(text || '').toLowerCase();
  if (!lower) return null;
  let best: { place: GeoPlace; index: number; length: number } | null = null;
  for (const place of WORLD_PLACES) {
    for (const keyword of place.keywords) {
      const index = lower.indexOf(keyword.toLowerCase());
      if (index < 0) continue;
      if (
        !best ||
        index < best.index ||
        (index === best.index && keyword.length > best.length)
      ) {
        best = { place, index, length: keyword.length };
      }
    }
  }
  return best ? best.place : null;
}
