import React, { useState } from 'react';
import { EnhancedTopicDossier } from './TopicsView';
import { ArrowRight, GitFork, ShieldAlert, Zap } from 'lucide-react';
import { MethodBadge } from '../common/MethodBadge';

interface CausalNode {
  id: string;
  label: string;
  category: 'catalyst' | 'entity' | 'first_order' | 'second_order' | 'terminal';
  desc: string;
  weight: number; // 1-5
  evidence?: string;
}

interface CausalEdge {
  from: string;
  to: string;
  label: string;
  intensity: 'high' | 'medium' | 'critical';
}

interface TopicCausalGraphProps {
  topic: EnhancedTopicDossier;
}

const CATEGORY_STYLES: Record<CausalNode['category'], { label: string; bg: string; border: string; text: string; dot: string }> = {
  catalyst: {
    label: '始发动因 (Root Catalyst)',
    bg: 'bg-purple-50',
    border: 'border-purple-300',
    text: 'text-purple-950',
    dot: 'bg-purple-600',
  },
  entity: {
    label: '核心载体 (Core Entity & Action)',
    bg: 'bg-blue-50',
    border: 'border-blue-300',
    text: 'text-blue-950',
    dot: 'bg-blue-600',
  },
  first_order: {
    label: '一阶直接传导 (1st-Order Ripple)',
    bg: 'bg-amber-50',
    border: 'border-amber-300',
    text: 'text-amber-950',
    dot: 'bg-amber-600',
  },
  second_order: {
    label: '二阶级联扩散 (2nd-Order Cascade)',
    bg: 'bg-rose-50',
    border: 'border-rose-300',
    text: 'text-rose-950',
    dot: 'bg-rose-600',
  },
  terminal: {
    label: '终局格局重塑 (Terminal Impact)',
    bg: 'bg-emerald-50',
    border: 'border-emerald-300',
    text: 'text-emerald-950',
    dot: 'bg-emerald-600',
  },
};

export const TopicCausalGraph: React.FC<TopicCausalGraphProps> = ({ topic }) => {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  // 已有专题使用编辑假设链，其余专题从自身档案字段生成，避免套用无关模板。
  const causalData: { nodes: CausalNode[]; edges: CausalEdge[] } = React.useMemo(() => {
    if (topic.id.includes('compute')) {
      return {
        nodes: [
          { id: 'n1', label: '大模型 MoE 与上下文爆发', category: 'catalyst', desc: '单次推理 Token 算力需求与集群吞吐呈指数级激增', weight: 5, evidence: 'DeepSeek / OpenAI 算力集群调研报告' },
          { id: 'n2', label: 'NVIDIA GPU 晶圆封测 CoWoS 瓶颈', category: 'entity', desc: '先进封装良品率爬坡与产能分配受限', weight: 5, evidence: '台积电月度营运数据指引' },
          { id: 'n3', label: '数据中心物理电力接入荒', category: 'first_order', desc: '超高压变压器与变电站排期延长至 3-4 年', weight: 4, evidence: '北美特种电网设备订单积压公报' },
          { id: 'n4', label: 'CPO 光电共封装与硅光互连破局', category: 'second_order', desc: '光电直接集成绕过传统铜互连散热天花板', weight: 4, evidence: 'CPO 交换机实测能耗比降低 30%' },
          { id: 'n5', label: '端侧推理轻量化重塑应用成本', category: 'terminal', desc: '模型蒸馏与端侧 AI 挤压单纯重资产算力中心溢价', weight: 5, evidence: '高通/苹果端侧 NPU 本地推理性能跃升' },
        ],
        edges: [
          { from: 'n1', to: 'n2', label: '倒逼先进制程封装', intensity: 'critical' },
          { from: 'n2', to: 'n3', label: '单机架功耗突破 120kW', intensity: 'high' },
          { from: 'n3', to: 'n4', label: '驱动光学低功耗互联', intensity: 'high' },
          { from: 'n4', to: 'n5', label: '算力成本传导至终端', intensity: 'medium' },
        ],
      };
    } else if (topic.id.includes('battery')) {
      return {
        nodes: [
          { id: 'n1', label: '液态电池能量密度与安全瓶颈', category: 'catalyst', desc: '300Wh/kg 触及物理天花板，热失控自燃顾虑尚存', weight: 4, evidence: '车规动力电池行业白皮书' },
          { id: 'n2', label: '全固态硫化物电解质攻坚', category: 'entity', desc: '宁德时代/丰田加速中试线纯固态界面阻抗优化', weight: 5, evidence: '高纯硫化锂工业提纯专利公开' },
          { id: 'n3', label: '制造公差与超干法电极工艺', category: 'first_order', desc: '极片微米级压实密度与批量良品率挑战', weight: 4, evidence: '中试线极片良品率爬坡数据' },
          { id: 'n4', label: '整车 1000km 续航与极寒衰减归零', category: 'second_order', desc: '解决北方极寒掉电与高空快充失效率', weight: 5, evidence: '实车道路低温实测' },
          { id: 'n5', label: '全球汽车动力总成权力格局重组', category: 'terminal', desc: '日韩车企借固态弯道超车 vs 中国成熟供应链守擂', weight: 5, evidence: '跨国车企全固态 2027 装车规划表' },
        ],
        edges: [
          { from: 'n1', to: 'n2', label: '倒逼技术路线跃迁', intensity: 'critical' },
          { from: 'n2', to: 'n3', label: '工程制造门槛转化', intensity: 'high' },
          { from: 'n3', to: 'n4', label: '性能指标实质突破', intensity: 'high' },
          { from: 'n4', to: 'n5', label: '颠覆产业链定价权', intensity: 'critical' },
        ],
      };
    } else {
      const stakeholders = topic.stakeholders || [];
      return {
        nodes: [
          { id: 'n1', label: topic.coreConflict, category: 'catalyst', desc: topic.subtitle, weight: 4, evidence: '编辑档案：专题核心矛盾' },
          { id: 'n2', label: stakeholders[0]?.camp || topic.category, category: 'entity', desc: stakeholders[0]?.coreDemand || '等待从公开材料补充关键主体与诉求', weight: 4, evidence: '编辑档案：利益相关方假设' },
          { id: 'n3', label: stakeholders[1]?.camp || '一阶影响待核验', category: 'first_order', desc: stakeholders[1]?.coreDemand || '需要补充与该专题直接相关的首批影响证据', weight: 3, evidence: '待核验线索，尚未绑定具体文章' },
          { id: 'n4', label: stakeholders[2]?.camp || '二阶传导待核验', category: 'second_order', desc: stakeholders[2]?.coreDemand || '需要补充跨主体或跨环节的传导证据', weight: 3, evidence: '待核验线索，尚未绑定具体文章' },
          { id: 'n5', label: '判断失效边界', category: 'terminal', desc: topic.invalidationTrigger, weight: 5, evidence: '编辑档案：证伪条件' },
        ],
        edges: [
          { from: 'n1', to: 'n2', label: '编辑假设：核心矛盾影响关键主体', intensity: 'high' },
          { from: 'n2', to: 'n3', label: '编辑假设：主体行动产生一阶影响', intensity: 'medium' },
          { from: 'n3', to: 'n4', label: '编辑假设：影响继续扩散', intensity: 'medium' },
          { from: 'n4', to: 'n5', label: '编辑假设：证伪条件检验判断', intensity: 'high' },
        ],
      };
    }
  }, [topic]);

  const selectedNode = causalData.nodes.find((n) => n.id === selectedNodeId) || causalData.nodes[0];

  return (
    <div className="bg-white border-2 border-stone-900 rounded-2xl p-6 sm:p-7 space-y-6 shadow-xs font-sans">
      {/* 头部说明与图例 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-stone-200 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-serif font-bold text-[#E3120B] uppercase tracking-wider mb-1">
            <GitFork className="w-4 h-4" />
            <span>专题因果假设拓扑（编辑种子）</span>
            <MethodBadge methodId="editorial_template" compact />
          </div>
          <h3 className="text-base sm:text-lg font-serif font-black text-stone-950">
            从核心矛盾到证伪边界的 5 阶假设链
          </h3>
          <p className="text-xs text-stone-500 mt-0.5">
            点击节点查看编辑假设、待核验线索和编辑权重；这不是实时因果发现或概率。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {Object.entries(CATEGORY_STYLES).map(([key, style]) => (
            <span key={key} className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${style.bg} ${style.border} ${style.text}`}>
              {style.label.split(' ')[0]}
            </span>
          ))}
        </div>
      </div>

      {/* 动态可交互因果传导轴布局 (Interactive Flow Nodes Layout) */}
      <div className="grid grid-cols-1 md:grid-cols-5 gap-3 relative">
        {causalData.nodes.map((node, idx) => {
          const isSelected = selectedNode?.id === node.id;
          const style = CATEGORY_STYLES[node.category];

          return (
            <div
              key={node.id}
              onClick={() => setSelectedNodeId(node.id)}
              className={`p-4 rounded-xl border-2 transition-all cursor-pointer flex flex-col justify-between space-y-3 relative group ${
                isSelected
                  ? 'border-stone-950 bg-stone-900 text-white shadow-md ring-2 ring-amber-400'
                  : `${style.bg} ${style.border} hover:border-stone-800 text-stone-900 shadow-2xs`
              }`}
            >
              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className={`text-[10px] font-mono font-bold px-1.5 py-0.2 rounded ${
                    isSelected ? 'bg-stone-800 text-amber-300' : 'bg-white/80 text-stone-700'
                  }`}>
                    阶段 0{idx + 1}
                  </span>
                  <span className={`w-2 h-2 rounded-full ${style.dot}`} />
                </div>

                <h4 className="text-xs sm:text-sm font-serif font-black leading-snug mb-1">
                  {node.label}
                </h4>
                <p className={`text-[11px] leading-relaxed line-clamp-3 ${
                  isSelected ? 'text-stone-300' : 'text-stone-600'
                }`}>
                  {node.desc}
                </p>
              </div>

              <div className="pt-2 border-t border-stone-200/40 flex items-center justify-between text-[10px] font-mono">
                <span className={isSelected ? 'text-stone-400' : 'text-stone-500'}>
                  编辑权重: {'★'.repeat(node.weight)}
                </span>
                {idx < causalData.nodes.length - 1 && (
                  <ArrowRight className={`w-3.5 h-3.5 hidden md:block ${isSelected ? 'text-amber-400' : 'text-stone-400'}`} />
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* 选中节点的深度穿透解析卡片 (Selected Node In-Depth Inspection Card) */}
      {selectedNode && (
        <div className="bg-[#FAF8F5] border-2 border-stone-900 rounded-xl p-5 space-y-3 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-2.5">
            <div className="flex items-center space-x-2">
              <span className={`w-3 h-3 rounded-full ${CATEGORY_STYLES[selectedNode.category].dot}`} />
              <h4 className="text-sm sm:text-base font-serif font-black text-stone-950">
                节点剖析：【{selectedNode.label}】
              </h4>
              <span className={`text-[10px] font-mono px-2 py-0.5 rounded border ${CATEGORY_STYLES[selectedNode.category].bg} ${CATEGORY_STYLES[selectedNode.category].border}`}>
                {CATEGORY_STYLES[selectedNode.category].label}
              </span>
            </div>

            <span className="text-xs font-mono text-stone-500">
              编辑假设 · 非校准概率
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-sans">
            <div className="space-y-1.5 p-3.5 bg-white rounded-lg border border-stone-200">
              <strong className="text-stone-900 font-serif flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-amber-600" />
                <span>机制阐释与物理阻尼：</span>
              </strong>
              <p className="text-stone-600 leading-relaxed">
                {selectedNode.desc}。这是编辑框架提出的传导假设；是否存在该机制、影响幅度多大，仍需用同一事件链中的事实逐条核验。
              </p>
            </div>

            <div className="space-y-1.5 p-3.5 bg-white rounded-lg border border-stone-200">
              <strong className="text-stone-900 font-serif flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                <span>待核验线索（编辑种子）：</span>
              </strong>
              <p className="text-stone-600 leading-relaxed font-mono">
                📑 {selectedNode.evidence || '尚未配置具体核验线索'} · 未与当前语料逐条绑定
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
