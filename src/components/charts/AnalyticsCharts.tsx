import React from 'react';
import { formatCompactCurrency, formatCurrency } from '../../types/cms';

export interface BarSeriesPoint {
  label: string;
  periodKey?: string;
  revenue: number;
  expense: number;
}

export const RevenueExpenseChart: React.FC<{
  data: BarSeriesPoint[];
  selectedLabel?: string | null;
  onSelectPoint?: (point: BarSeriesPoint) => void;
}> = ({ data, selectedLabel, onSelectPoint }) => {
  const maxVal = Math.max(10000, ...data.flatMap((d) => [d.revenue, d.expense]));
  const chartHeight = 200;
  const chartWidth = 580;
  const paddingLeft = 78;
  const paddingBottom = 30;
  const paddingTop = 16;
  const innerHeight = chartHeight - paddingBottom - paddingTop;
  const innerWidth = chartWidth - paddingLeft - 14;
  const slotWidth = innerWidth / Math.max(1, data.length);
  const barWidth = Math.min(24, slotWidth * 0.31);

  const ticks = [0, 0.25, 0.5, 0.75, 1];

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${chartWidth} ${chartHeight}`}
        className="w-full h-56 select-none"
        role="img"
        aria-label="Revenue versus Expenses interactive trend chart"
      >
        {ticks.map((t) => {
          const y = paddingTop + innerHeight * (1 - t);
          return (
            <g key={t}>
              <line
                x1={paddingLeft}
                x2={chartWidth - 8}
                y1={y}
                y2={y}
                className="stroke-slate-200 dark:stroke-slate-800"
                strokeDasharray={t === 0 ? undefined : '3 3'}
                strokeWidth="1"
              />
              <text
                x={paddingLeft - 10}
                y={y + 3}
                textAnchor="end"
                className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono tabular-nums"
              >
                {formatCompactCurrency(maxVal * t)}
              </text>
            </g>
          );
        })}

        {data.map((d, idx) => {
          const cx = paddingLeft + idx * slotWidth + slotWidth / 2;
          const revH = (d.revenue / maxVal) * innerHeight;
          const expH = (d.expense / maxVal) * innerHeight;
          const baseY = paddingTop + innerHeight;
          const isSelected = selectedLabel === d.label;

          return (
            <g
              key={d.label}
              onClick={() => onSelectPoint?.(d)}
              className={onSelectPoint ? 'cursor-pointer group' : undefined}
            >
              {/* Interactive Column Hit Zone & Active Backdrop */}
              <rect
                x={paddingLeft + idx * slotWidth + 4}
                y={paddingTop - 4}
                width={Math.max(12, slotWidth - 8)}
                height={innerHeight + paddingBottom - 4}
                rx="6"
                className={
                  isSelected
                    ? 'fill-slate-100 dark:fill-slate-800/90 stroke-slate-300 dark:stroke-slate-700'
                    : 'fill-transparent group-hover:fill-slate-50 dark:group-hover:fill-slate-800/40 transition-colors'
                }
                strokeWidth={isSelected ? '1' : '0'}
              />
              <rect
                x={cx - barWidth - 2}
                y={baseY - revH}
                width={barWidth}
                height={Math.max(3, revH)}
                rx="3"
                className={
                  isSelected
                    ? 'fill-emerald-600 dark:fill-emerald-400'
                    : 'fill-slate-900 dark:fill-emerald-500 transition-opacity group-hover:opacity-85'
                }
              >
                <title>{`${d.label} Revenue: ${formatCurrency(d.revenue)} (Click to drill down)`}</title>
              </rect>
              <rect
                x={cx + 2}
                y={baseY - expH}
                width={barWidth}
                height={Math.max(3, expH)}
                rx="3"
                className={
                  isSelected
                    ? 'fill-amber-500 dark:fill-amber-400'
                    : 'fill-slate-300 dark:fill-slate-600 transition-opacity group-hover:opacity-85'
                }
              >
                <title>{`${d.label} Expense: ${formatCurrency(d.expense)} (Click to drill down)`}</title>
              </rect>
              <text
                x={cx}
                y={chartHeight - 9}
                textAnchor="middle"
                className={
                  isSelected
                    ? 'fill-slate-900 dark:fill-slate-100 text-[11px] font-semibold'
                    : 'fill-slate-500 dark:fill-slate-400 text-[11px] font-medium'
                }
              >
                {d.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

export interface TierSegment {
  tier: 'Gold' | 'Silver' | 'Bronze';
  count: number;
  revenue: number;
}

export const TierBreakdownBars: React.FC<{
  segments: TierSegment[];
  selectedTier?: TierSegment['tier'] | null;
  onSelectTier?: (tier: TierSegment['tier']) => void;
}> = ({ segments, selectedTier, onSelectTier }) => {
  const totalRev = Math.max(1, segments.reduce((s, x) => s + x.revenue, 0));

  const barColor: Record<TierSegment['tier'], string> = {
    Gold: 'bg-amber-500',
    Silver: 'bg-slate-400 dark:bg-slate-500',
    Bronze: 'bg-orange-700/75 dark:bg-orange-500/75',
  };

  return (
    <div className="space-y-2.5">
      {segments.map((seg) => {
        const pct = Math.round((seg.revenue / totalRev) * 100);
        const isSelected = selectedTier === seg.tier;
        return (
          <button
            key={seg.tier}
            type="button"
            onClick={() => onSelectTier?.(seg.tier)}
            className={`w-full text-left p-2.5 rounded-lg border transition-colors ${
              isSelected
                ? 'border-slate-900 dark:border-slate-200 bg-slate-50 dark:bg-slate-800/70'
                : 'border-transparent hover:border-slate-200 dark:hover:border-slate-800 hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
            }`}
          >
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="font-medium text-slate-800 dark:text-slate-200">
                {seg.tier} Tier{' '}
                <span className="text-slate-400 dark:text-slate-500 font-normal">· {seg.count} accounts</span>
              </span>
              <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                {formatCurrency(seg.revenue)} ({pct}%)
              </span>
            </div>
            <div className="h-2 w-full bg-slate-100 dark:bg-slate-800 rounded-sm overflow-hidden">
              <div
                className={`h-full ${barColor[seg.tier]} transition-all duration-300`}
                style={{ width: `${Math.max(4, pct)}%` }}
              />
            </div>
          </button>
        );
      })}
    </div>
  );
};

