import React from 'react';
import {
  Activity,
  BookOpen,
  Crosshair,
  ClipboardCheck,
  Eye,
  FileText,
  Link2Off,
  LogIn,
  Radio,
  Sparkles,
  UserCheck,
} from 'lucide-react';

// Format Action Type to Chinese Label & Color Badge
export function formatActionBadge(action: string) {
  const act = action.toLowerCase();
  if (act.startsWith('decision.')) {
    if (act === 'decision.open') {
      return {
        label: '打开决策档案',
        colorClass: 'bg-rose-100 text-rose-800 border-rose-300',
        icon: <ClipboardCheck className="w-3 h-3" />,
      };
    }
    return {
      label: act.includes('review') ? '决策复盘' : act.includes('confirm') ? '决策确认' : '决策档案',
      colorClass: 'bg-rose-100 text-rose-800 border-rose-300',
      icon: <ClipboardCheck className="w-3 h-3" />,
    };
  }
  if (act.startsWith('event.') || act.startsWith('change.') || act.startsWith('brief.')) {
    if (act === 'event.forecast_started') {
      return {
        label: '进入事件预测',
        colorClass: 'bg-teal-100 text-teal-800 border-teal-300',
        icon: <Crosshair className="w-3 h-3" />,
      };
    }
    if (act === 'event.decision_started') {
      return {
        label: '进入事件决策',
        colorClass: 'bg-teal-100 text-teal-800 border-teal-300',
        icon: <ClipboardCheck className="w-3 h-3" />,
      };
    }
    if (act === 'change.batch_acknowledged') {
      return {
        label: '变化批量已读',
        colorClass: 'bg-teal-100 text-teal-800 border-teal-300',
        icon: <Eye className="w-3 h-3" />,
      };
    }
    if (act === 'change.item_acknowledged') {
      return {
        label: '单条变化已读',
        colorClass: 'bg-teal-100 text-teal-800 border-teal-300',
        icon: <Eye className="w-3 h-3" />,
      };
    }
    if (act === 'change.marked_irrelevant') {
      return {
        label: '变化标记无关',
        colorClass: 'bg-amber-100 text-amber-900 border-amber-300',
        icon: <Link2Off className="w-3 h-3" />,
      };
    }
    if (act === 'change.judgment_started') {
      return {
        label: '进入变化判断',
        colorClass: 'bg-teal-100 text-teal-800 border-teal-300',
        icon: <ClipboardCheck className="w-3 h-3" />,
      };
    }
    if (act === 'change.summary_viewed') {
      return {
        label: '查看变化简报',
        colorClass: 'bg-teal-100 text-teal-800 border-teal-300',
        icon: <Eye className="w-3 h-3" />,
      };
    }
    return {
      label: act.includes('acknowledged') ? '事件进展已核对' : act.includes('unfollow') ? '取消关注事件' : '关注事件',
      colorClass: 'bg-teal-100 text-teal-800 border-teal-300',
      icon: <Eye className="w-3 h-3" />,
    };
  }
  if (act.startsWith('watchlist.')) {
    return {
      label: '关注对象管理',
      colorClass: 'bg-cyan-100 text-cyan-800 border-cyan-300',
      icon: <Radio className="w-3 h-3" />,
    };
  }
  if (act.startsWith('navigation.')) {
    return {
      label: '失效导航目标',
      colorClass: 'bg-amber-100 text-amber-900 border-amber-300',
      icon: <Link2Off className="w-3 h-3" />,
    };
  }
  if (act.includes('register')) {
    return {
      label: '注册申请',
      colorClass: 'bg-emerald-100 text-emerald-800 border-emerald-300',
      icon: <UserCheck className="w-3 h-3" />,
    };
  }
  if (act.includes('knowledge') || act.includes('deposit')) {
    return {
      label: '知识库添加',
      colorClass: 'bg-purple-100 text-purple-800 border-purple-300',
      icon: <BookOpen className="w-3 h-3" />,
    };
  }
  if (act.includes('enrich') || act.includes('ai') || act.includes('analysis')) {
    return {
      label: '深度解读调用',
      colorClass: 'bg-amber-100 text-amber-900 border-amber-300',
      icon: <Sparkles className="w-3 h-3" />,
    };
  }
  if (act.includes('predict') || act.includes('contract')) {
    return {
      label: '前瞻预测契约',
      colorClass: 'bg-blue-100 text-blue-800 border-blue-300',
      icon: <Crosshair className="w-3 h-3" />,
    };
  }
  if (act.includes('login') || act.includes('auth')) {
    return {
      label: '用户登录',
      colorClass: 'bg-sky-100 text-sky-800 border-sky-300',
      icon: <LogIn className="w-3 h-3" />,
    };
  }
  if (act.includes('read') || act.includes('article') || act.includes('view')) {
    return {
      label: '情报阅读',
      colorClass: 'bg-stone-100 text-stone-800 border-stone-300',
      icon: <FileText className="w-3 h-3" />,
    };
  }
  return {
    label: action,
    colorClass: 'bg-stone-100 text-stone-700 border-stone-200',
    icon: <Activity className="w-3 h-3" />,
  };
}

