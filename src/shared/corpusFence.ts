/**
 * 语料闸门的共享类型 —— 双端唯一来源。
 *
 * 服务端用它判断能不能落盘，管理端用它解释「为什么这个数字和库里对不上」。
 * 放在 shared 而不是 server 下，是为了让前端类型文件不会因此 import 到服务端模块。
 */

export interface CorpusFence {
  revision: number;
  /** 最后写入方，形如 server:54754 / script:source-retention */
  writer: string;
  at: string;
  /** claim 时刻本进程看到的条数；因为先抢占后写盘，可能比库里实际少最新一批 */
  articles: number;
}

export interface CorpusStaleness {
  /** 本进程自认为的修订号 */
  localRevision: number;
  remoteRevision: number;
  remoteWriter: string;
  remoteAt: string;
  remoteArticles: number;
  detectedAt: string;
  refusedWrites: number;
}

/** 闸门状态的短句说明，供状态条与日志共用同一措辞。 */
export function describeStaleness(staleness: CorpusStaleness | null | undefined): string {
  if (!staleness) return '';
  return (
    `库内语料已被 ${staleness.remoteWriter} 推进到修订 ${staleness.remoteRevision}` +
    `（本进程停在 ${staleness.localRevision}）· 已拒写 ${staleness.refusedWrites} 次`
  );
}
