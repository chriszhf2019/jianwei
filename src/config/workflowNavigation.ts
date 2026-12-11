import type { PrimaryNavTab } from '../types';

type CoreWorkflowTab = Extract<PrimaryNavTab, 'home' | 'changes' | 'my_focus'>;

export const CORE_WORKFLOW: ReadonlyArray<{
  id: CoreWorkflowTab;
  step: string;
  label: string;
  shortLabel: string;
  purpose: string;
}> = [
  {
    id: 'home',
    step: '01',
    label: '今天发生了什么',
    shortLabel: '今天',
    purpose: '先看今日变化与晨间简报，再决定要不要深入读一条新闻',
  },
  {
    id: 'changes',
    step: '02',
    label: '和我有什么关系',
    shortLabel: '关系',
    purpose: '按你的关注对象看相关进展与判断，变化和判断在同一份案卷里',
  },
  {
    id: 'my_focus',
    step: '03',
    label: '我要持续盯谁',
    shortLabel: '盯住',
    purpose: '把值得处理的变化写成预测、决策，并到期复盘',
  },
];

export type FocusWorkflowSection = 'watchlist' | 'contracts' | 'decisions';

export const FOCUS_WORKFLOW: ReadonlyArray<{
  id: 'follow' | 'predict' | 'decide' | 'review';
  section: FocusWorkflowSection;
  step: string;
  label: string;
  purpose: string;
}> = [
  {
    id: 'follow',
    section: 'watchlist',
    step: '01',
    label: '关注',
    purpose: '建立持续追踪的对象与事件',
  },
  {
    id: 'predict',
    section: 'contracts',
    step: '02',
    label: '预测',
    purpose: '把判断写成可证伪命题',
  },
  {
    id: 'decide',
    section: 'decisions',
    step: '03',
    label: '决策',
    purpose: '冻结证据并记录行动',
  },
  {
    id: 'review',
    section: 'decisions',
    step: '04',
    label: '复盘',
    purpose: '到期核对事实与判断',
  },
];
