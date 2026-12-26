import React from 'react';
import { Monitor, Layers, RotateCcw, Maximize2, Minimize2 } from 'lucide-react';
import { MonitorIndex, MonitorInfo } from '../../types';

interface RemoteTopBarProps {
  chromeVisible: boolean;
  monitors: MonitorInfo[];
  monitorIdx: MonitorIndex;
  onSwitchMonitor: (idx: MonitorIndex) => void;
  measuredFps: number | null;
  rttMs: number | null;
  scale: number;
  zoomScale: number;
  onResetZoom: () => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
}

export const RemoteTopBar: React.FC<RemoteTopBarProps> = ({
  chromeVisible,
  monitors,
  monitorIdx,
  onSwitchMonitor,
  measuredFps,
  rttMs,
  scale,
  zoomScale,
  onResetZoom,
  isFullscreen,
  onToggleFullscreen,
}) => {
  return (
    <div
      data-ui-chrome="true"
      className={`absolute top-[max(0.65rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-1.5 py-1 rounded-full remote-glass transition-all duration-150 ease-out max-w-[calc(100vw-1.25rem)] overflow-x-auto no-scrollbar ${
        chromeVisible ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-4 pointer-events-none'
      }`}
    >
      {monitors.map((mon) => (
        <button
          key={mon.index}
          type="button"
          onClick={() => onSwitchMonitor(mon.index)}
          className={`h-7 px-2.5 sm:px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
            monitorIdx === mon.index
              ? 'bg-[#0EA5E9]/20 text-[#38BDF8] border border-[#0EA5E9]/40'
              : 'text-slate-400 hover:text-slate-100'
          }`}
        >
          {mon.index === 0 ? <Layers className="w-3.5 h-3.5" /> : <Monitor className="w-3.5 h-3.5" />}
          {mon.name}
        </button>
      ))}

      <div className="flex items-center gap-1.5 pl-2 pr-2 ml-0.5 border-l border-white/10 text-[11px] font-mono text-slate-400 tabular-nums whitespace-nowrap shrink-0">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
        <span className="text-slate-100">{measuredFps !== null ? `${measuredFps} FPS` : '— FPS'}</span>
        <span aria-hidden="true">·</span>
        <span>{rttMs !== null ? `${rttMs} ms` : '—'}</span>
        <span className="hidden sm:inline" aria-hidden="true">·</span>
        <span className="hidden sm:inline">{Math.round(scale * 100)}%</span>
      </div>

      {zoomScale > 1.01 && (
        <button
          type="button"
          onClick={onResetZoom}
          className="h-7 px-2.5 rounded-full text-xs font-mono text-[#38BDF8] hover:bg-white/[0.08] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
          title="Reset Zoom"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          {Math.round(zoomScale * 100)}%
        </button>
      )}

      {Boolean(document.fullscreenEnabled) && (
        <button
          type="button"
          onClick={onToggleFullscreen}
          className="h-7 w-7 rounded-full text-slate-400 hover:text-slate-100 hover:bg-white/[0.08] inline-flex items-center justify-center shrink-0 cursor-pointer"
          title={isFullscreen ? 'Keluar Layar Penuh' : 'Layar Penuh'}
        >
          {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
        </button>
      )}
    </div>
  );
};
