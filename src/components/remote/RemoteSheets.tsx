import React from 'react';
import { X, Send, CornerDownLeft, Volume2, VolumeX } from 'lucide-react';
import { RESOLUTION_MAP, ResolutionPreset, ScaleFilter, StreamSettings } from '../../types';

interface RemoteSheetsProps {
  activeSheet: 'none' | 'keyboard' | 'stream';
  onClose: () => void;
  quickText: string;
  setQuickText: (val: string) => void;
  onSendQuickText: (e?: React.FormEvent) => void;
  onKeyPress: (key: string) => void;
  streamSettings: StreamSettings;
  onResolutionSelect: (preset: ResolutionPreset) => void;
  onFpsSelect: (fps: number) => void;
  onScaleFilterSelect: (filter: ScaleFilter) => void;
  onToggleAudio: (enabled: boolean) => void;
  audioStatus: string;
  measuredFps: number | null;
  rttMs: number | null;
}

const SHORTCUT_KEYS = [
  { label: 'Win', key: 'win_key' },
  { label: 'Enter', key: 'enter' },
  { label: 'Bksp', key: 'backspace' },
  { label: 'Esc', key: 'esc' },
  { label: 'Tab', key: 'tab' },
  { label: 'Ctrl+C', key: 'copy' },
  { label: 'Ctrl+V', key: 'paste' },
  { label: 'Desktop', key: 'win_d' },
  { label: 'Alt+F4', key: 'alt_f4' },
  { label: 'TaskMgr', key: 'task_mgr' },
  { label: 'Up', key: 'up' },
  { label: 'Down', key: 'down' },
];

export const RemoteSheets: React.FC<RemoteSheetsProps> = ({
  activeSheet,
  onClose,
  quickText,
  setQuickText,
  onSendQuickText,
  onKeyPress,
  streamSettings,
  onResolutionSelect,
  onFpsSelect,
  onScaleFilterSelect,
  onToggleAudio,
  audioStatus,
  measuredFps,
  rttMs,
}) => {
  if (activeSheet === 'none') return null;

  return (
    <>
      <div
        data-ui-chrome="true"
        onClick={onClose}
        className="absolute inset-0 z-25 bg-black/50"
      />

      {activeSheet === 'keyboard' && (
        <div
          data-ui-chrome="true"
          className="absolute bottom-0 left-1/2 -translate-x-1/2 z-30 w-full max-w-lg remote-glass rounded-t-2xl p-4 sm:p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] max-h-[82dvh] overflow-y-auto text-slate-100"
        >
          <div className="w-10 h-1 rounded-full bg-white/15 mx-auto mb-3.5" />
          <div className="flex items-center justify-between mb-3.5">
            <h2 className="text-sm font-semibold">Keyboard & Pintasan</h2>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-4 gap-2 mb-4">
            {SHORTCUT_KEYS.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => onKeyPress(item.key)}
                className="h-9 rounded-lg bg-[#161B22] border border-white/10 text-xs font-mono text-slate-200 hover:bg-[#1F2631] active:bg-[#0EA5E9] active:text-white transition-colors duration-150 cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </div>

          <form onSubmit={onSendQuickText} className="flex items-center gap-2">
            <input
              type="text"
              value={quickText}
              onChange={(e) => setQuickText(e.target.value)}
              placeholder="Ketik teks untuk dikirim ke laptop..."
              className="flex-1 h-10 px-3 rounded-lg bg-[#0E1117] border border-white/12 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#0EA5E9]"
            />
            <button
              type="submit"
              className="h-10 px-3.5 rounded-lg bg-[#0EA5E9] hover:bg-[#38BDF8] text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors duration-150"
            >
              <Send className="w-3.5 h-3.5" />
              Kirim
            </button>
            <button
              type="button"
              onClick={() => onKeyPress('enter')}
              title="Kirim Enter"
              className="h-10 w-10 rounded-lg bg-[#161B22] border border-white/10 text-slate-300 hover:text-white flex items-center justify-center cursor-pointer"
            >
              <CornerDownLeft className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}

      {activeSheet === 'stream' && (
        <div
          data-ui-chrome="true"
          className="absolute bottom-0 left-1/2 -translate-x-1/2 z-30 w-full max-w-lg remote-glass rounded-t-2xl p-4 sm:p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] max-h-[82dvh] overflow-y-auto text-slate-100"
        >
          <div className="w-10 h-1 rounded-full bg-white/15 mx-auto mb-3.5" />
          <div className="flex items-center justify-between mb-3.5">
            <h2 className="text-sm font-semibold">Kualitas Stream & Audio</h2>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <span className="text-slate-400">Skala Resolusi</span>
                <span className="font-mono text-slate-200 tabular-nums">
                  {RESOLUTION_MAP[streamSettings.preset].label} · {RESOLUTION_MAP[streamSettings.preset].percent}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {(['low', 'sd', 'hd', 'full'] as ResolutionPreset[]).map((preset) => {
                  const cfg = RESOLUTION_MAP[preset];
                  const active = streamSettings.preset === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => onResolutionSelect(preset)}
                      className={`py-2 px-2 rounded-lg border text-center transition-colors duration-150 cursor-pointer ${
                        active
                          ? 'bg-[#0EA5E9]/15 border-[#0EA5E9] text-white'
                          : 'bg-[#161B22] border-white/10 text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      <div className="text-xs font-semibold">{cfg.label}</div>
                      <div className="text-[11px] font-mono opacity-75 mt-0.5 tabular-nums">{cfg.percent}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <span className="text-slate-400">Target FPS</span>
                <span className="font-mono text-slate-200 tabular-nums">{streamSettings.fps} FPS</span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {[15, 30, 45, 60].map((fpsVal) => {
                  const active = streamSettings.fps === fpsVal;
                  return (
                    <button
                      key={fpsVal}
                      type="button"
                      onClick={() => onFpsSelect(fpsVal)}
                      className={`py-2 px-2 rounded-lg border text-xs font-semibold tabular-nums transition-colors duration-150 cursor-pointer ${
                        active
                          ? 'bg-[#0EA5E9]/15 border-[#0EA5E9] text-white'
                          : 'bg-[#161B22] border-white/10 text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {fpsVal} FPS
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-400">Filter Skala</span>
              <div className="grid grid-cols-2 gap-1.5 w-40">
                {([
                  { id: 'nearest', label: 'Cepat' },
                  { id: 'sharp', label: 'Tajam' },
                ] as { id: ScaleFilter; label: string }[]).map((opt) => {
                  const active = streamSettings.scaleFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onScaleFilterSelect(opt.id)}
                      className={`h-8 rounded-lg border text-xs font-medium transition-colors duration-150 cursor-pointer ${
                        active
                          ? 'bg-[#0EA5E9]/15 border-[#0EA5E9] text-white'
                          : 'bg-[#161B22] border-white/10 text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between py-3 border-t border-white/10">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-[#161B22] border border-white/10 flex items-center justify-center text-slate-300">
                  {streamSettings.audioEnabled ? (
                    <Volume2 className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <VolumeX className="w-4 h-4 text-slate-500" />
                  )}
                </div>
                <div>
                  <div className="text-sm font-medium">Audio Laptop (WASAPI)</div>
                  <div className="text-xs text-slate-400">{audioStatus}</div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={streamSettings.audioEnabled}
                onClick={() => onToggleAudio(!streamSettings.audioEnabled)}
                className={`w-10 h-6 rounded-full transition-colors duration-150 p-0.5 cursor-pointer ${
                  streamSettings.audioEnabled ? 'bg-emerald-500' : 'bg-white/15'
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full bg-white transition-transform duration-150 ${
                    streamSettings.audioEnabled ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <p className="text-xs text-slate-500 tabular-nums">
              Per-Monitor DPI v2 aktif · Aktual {measuredFps !== null ? `${measuredFps} FPS` : '—'} ·{' '}
              {rttMs !== null ? `${rttMs} ms` : '—'}
            </p>
          </div>
        </div>
      )}
    </>
  );
};
