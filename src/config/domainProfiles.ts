/**
 * 跨学科应用：同一套认知链（事实 → 变化 → 判断 → 结算）在别的领域里只换定义，不换逻辑。
 * 每条都写清四件事的领域化版本；status 表示当前产品是否已经实现，未实现的标为"可移植"。
 */

export interface DomainProfile {
  id: string;
  domain: string;
  factUnit: string;
  changeSignal: string;
  judgmentForm: string;
  settlement: string;
  status: 'live' | 'portable';
}

export const CROSS_DOMAIN_INVARIANTS: Array<{ title: string; body: string }> = [
  {
    title: '事实必须有结构、可核对',
    body: '领域再变，事实都只取可回指具体来源的结构化陈述；自媒体评价与标题不进入事实层。',
  },
  {
    title: '变化只分三类',
    body: '新事实、相反证据、只多了报道。任何领域都不把"关注度上升"当作变化。',
  },
  {
    title: '判断必须可证伪',
    body: '输出永远是带日期与判定口径的命题；不给"可能""值得关注"这类无法结算的结论。',
  },
  {
    title: '结算后必须进入校准',
    body: '每个领域的判断都要能算 Brier 与可靠性；不允许只发判断、不回收结果。',
  },
];

export const DOMAIN_PROFILES: DomainProfile[] = [
  {
    id: 'news',
    domain: '时事与地缘（当前）',
    factUnit: '结构化事实：AI 一句话结论或七要素「发生了什么」',
    changeSignal: '按日新增事实、相反证据；报道量不计',
    judgmentForm: '事件在验证日前的走势命题（是/否）',
    settlement: '预测契约 + 双人复核 + Brier 校准',
    status: 'live',
  },
  {
    id: 'finance',
    domain: '金融市场',
    factUnit: '公司公告、监管文件、已披露财务数据中的可核对陈述',
    changeSignal: '同一标的的新披露、口径变更、指引修正',
    judgmentForm: '某标的在到期日的区间或方向命题',
    settlement: '以交易所收盘价或公告为准，按契约结算',
    status: 'portable',
  },
  {
    id: 'policy',
    domain: '公共政策',
    factUnit: '立法文本、预算文件、官方发布与会议纪要',
    changeSignal: '条文进入程序阶段、预算数额变动、官方措辞改变',
    judgmentForm: '某项政策在期限内是否落地/被修改的命题',
    settlement: '以正式文本生效或废止为准',
    status: 'portable',
  },
  {
    id: 'research',
    domain: '科研前沿',
    factUnit: '预印本、同行评议意见、复现报告中的可核对结论',
    changeSignal: '新预印本、审稿结论、独立复现（含失败复现）',
    judgmentForm: '某结论在期限内是否被独立复现的命题',
    settlement: '以复现论文或正式撤稿为准',
    status: 'portable',
  },
  {
    id: 'legal',
    domain: '法律与合规',
    factUnit: '判决书、起诉状、监管处罚决定中的认定事实',
    changeSignal: '程序节点推进、新证据被采纳、裁定结果',
    judgmentForm: '某案在期限内结果的命题（如是否上诉、是否和解）',
    settlement: '以生效裁判文书为准',
    status: 'portable',
  },
];
