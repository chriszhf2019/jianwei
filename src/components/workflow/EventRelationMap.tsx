import React, { useMemo } from 'react';
import type { EventBundle } from '../../utils/decisionWorkflow';
import { buildEventRelations, type RelationNode, type RelationNodeType } from '../../utils/eventRelations';

interface EventRelationMapProps {
  bundle: EventBundle;
  /** 全库事件：用于找词面重合的过去事件 */
  history?: EventBundle[];
  onOpenEvent?: (eventId: string) => void;
}

const TYPE_META: Record<RelationNodeType, { label: string; color: string }> = {
  mechanism: { label: '机制', color: '#38bdf8' },
  place: { label: '地点', color: '#f59e0b' },
  impact: { label: '影响', color: '#a78bfa' },
  source: { label: '来源', color: '#34d399' },
  related: { label: '相关事件', color: '#f472b6' },
};

const WIDTH = 680;
const HEIGHT = 360;
const CENTER_X = WIDTH / 2;
const CENTER_Y = HEIGHT / 2;

function wrapTitle(title: string, perLine = 14): string[] {
  const clean = String(title || '').replace(/\s+/g, ' ').trim();
  const lines: string[] = [];
  for (let i = 0; i < clean.length && lines.length < 2; i += perLine) {
    lines.push(clean.slice(i, i + perLine));
  }
  if (clean.length > perLine * 2) lines[1] = `${lines[1].slice(0, perLine - 1)}…`;
  return lines;
}

function nodePosition(index: number, total: number): { x: number; y: number } {
  const angle = (Math.PI * 2 * index) / Math.max(1, total) - Math.PI / 2;
  return {
    x: CENTER_X + Math.cos(angle) * 255,
    y: CENTER_Y + Math.sin(angle) * 128,
  };
}

/** 事件关联图：中心事件 + 机制 / 地点 / 影响 / 来源 / 词面相关事件。只画站内字段，不画因果。 */
export const EventRelationMap: React.FC<EventRelationMapProps> = ({ bundle, history = [], onOpenEvent }) => {
  const nodes = useMemo(() => buildEventRelations(bundle, history), [bundle, history]);
  if (nodes.length === 0) return null;
  const titleLines = wrapTitle(bundle.event.canonicalTitle);

  return (
    <section aria-label="事件关联图" className="rounded-lg border border-stone-200 bg-white px-2.5 py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <h4 className="text-[12.5px] font-serif font-black text-stone-900">事件关联图</h4>
        <span className="text-[12px] text-stone-400">只连站内确有的字段：机制 / 地点 / 影响 / 来源 / 词面相关；不代表因果</span>
      </div>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="mt-1 w-full h-auto" role="img" aria-label="事件与机制、地点、影响、来源和相关事件的关系图">
        {nodes.map((node, index) => {
          const position = nodePosition(index, nodes.length);
          const meta = TYPE_META[node.type];
          return (
            <line
              key={`edge-${node.id}`}
              x1={CENTER_X}
              y1={CENTER_Y}
              x2={position.x}
              y2={position.y}
              stroke={meta.color}
              strokeOpacity={0.3}
              strokeWidth={1.2}
            />
          );
        })}

        {/* 中心：事件 */}
        <rect x={CENTER_X - 105} y={CENTER_Y - 36} width={210} height={72} rx={12} fill="#1c1917" />
        <text x={CENTER_X} y={CENTER_Y - 14} textAnchor="middle" fontSize={10} fill="#a8a29e" letterSpacing={1}>
          当前事件
        </text>
        {titleLines.map((line, index) => (
          <text
            key={`title-${index}`}
            x={CENTER_X}
            y={CENTER_Y + 2 + index * 14}
            textAnchor="middle"
            fontSize={12.5}
            fontWeight={700}
            fill="#fafaf9"
          >
            {line}
          </text>
        ))}

        {/* 周围节点 */}
        {nodes.map((node, index) => {
          const position = nodePosition(index, nodes.length);
          const meta = TYPE_META[node.type];
          const clickable = node.type === 'related' && node.eventId && onOpenEvent;
          return (
            <g
              key={node.id}
              className={clickable ? 'cursor-pointer' : undefined}
              onClick={clickable ? () => onOpenEvent?.(node.eventId as string) : undefined}
            >
              <rect
                x={position.x - 75}
                y={position.y - 19}
                width={150}
                height={38}
                rx={9}
                fill={`${meta.color}14`}
                stroke={`${meta.color}66`}
                strokeWidth={0.8}
              />
              <text x={position.x - 60} y={position.y - 6} fontSize={9} fill={meta.color}>
                {meta.label}
              </text>
              <text x={position.x} y={position.y + 7} textAnchor="middle" fontSize={11.5} fontWeight={700} fill="#292524">
                {node.label}
              </text>
              {node.detail && (
                <text x={position.x} y={position.y + 16} textAnchor="middle" fontSize={8.5} fill="#a8a29e">
                  {node.detail}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-stone-500">
        {(Object.keys(TYPE_META) as RelationNodeType[]).map((type) => (
          <span key={type} className="inline-flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: TYPE_META[type].color }} />
            {TYPE_META[type].label}
          </span>
        ))}
        {nodes.some((node) => node.type === 'related') && <span className="text-stone-400">点「相关事件」可进对方档案</span>}
      </div>
    </section>
  );
};

export type { RelationNode };
