import React from 'react';
import {
  MousePointerClick,
  Keyboard,
  Gamepad2,
  SlidersHorizontal,
  EyeOff,
  Eye,
  ZoomIn,
  ZoomOut,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';

interface RemoteBottomDockProps {
  chromeVisible: boolean;
  setChromeVisible: (visible: boolean) => void;
  activeSheet: 'none' | 'keyboard' | 'stream';
  setActiveSheet: React.Dispatch<React.SetStateAction<'none' | 'keyboard' | 'stream'>>;
  gamepadActive: boolean;
  setGamepadActive: React.Dispatch<React.SetStateAction<boolean>>;
  onLeftClick: () => void;
  onRightClick: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onScrollRailPointerDown: (e: React.PointerEvent) => void;
  onScrollRailPointerMove: (e: React.PointerEvent) => void;
  onScrollRailPointerUp: () => void;
}

export const RemoteBottomDock: React.FC<RemoteBottomDockProps> = ({
  chromeVisible,
  setChromeVisible,
  activeSheet,
  setActiveSheet,
  gamepadActive,
  setGamepadActive,
  onLeftClick,
  onRightClick,
  onZoomIn,
  onZoomOut,
  onScrollRailPointerDown,
  onScrollRailPointerMove,
  onScrollRailPointerUp,
}) => {
  return (
    <>
      {/* Right-Edge Tactile Scroll Rail */}
      <div
        data-ui-chrome="true"
        onPointerDown={onScrollRailPointerDown}
        onPointerMove={onScrollRailPointerMove}
        onPointerUp={onScrollRailPointerUp}
        onPointerCancel={onScrollRailPointerUp}
        title="Geser vertikal untuk scroll layar"
        className={`absolute right-2.5 top-1/2 -translate-y-1/2 z-20 w-7 h-24 rounded-full remote-glass flex flex-col items-center justify-between py-2 text-slate-400 hover:text-slate-100 cursor-ns-resize touch-none transition-opacity duration-150 ease-out ${
          chromeVisible && activeSheet === 'none' && !gamepadActive
            ? 'opacity-80'
            : 'opacity-0 pointer-events-none'
        }`}
      >
        <ArrowUp className="w-3 h-3" />
        <span className="text-[8px] font-mono tracking-wider">SCR</span>
        <ArrowDown className="w-3 h-3" />
      </div>

      {/* Bottom Ergonomic Control Dock (Symmetric Centered) */}
      <div
        data-ui-chrome="true"
        className={`absolute bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-20 flex items-center justify-center gap-0.5 sm:gap-1 p-1 rounded-xl remote-glass max-w-[calc(100vw-1.25rem)] transition-all duration-150 ease-out ${
          chromeVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-16 pointer-events-none'
        }`}
      >
        <button
          type="button"
          onClick={onLeftClick}
          className="h-9 px-2.5 sm:px-3 rounded-lg text-xs font-medium text-slate-200 hover:bg-white/[0.08] active:bg-[#0EA5E9] active:text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors duration-150"
        >
          <MousePointerClick className="w-4 h-4" />
          <span>Klik</span>
        </button>
        <button
          type="button"
          onClick={onRightClick}
          className="h-9 px-2.5 sm:px-3 rounded-lg text-xs font-medium text-slate-200 hover:bg-white/[0.08] active:bg-[#0EA5E9] active:text-white whitespace-nowrap cursor-pointer transition-colors duration-150"
        >
          Kanan
        </button>

        <div className="w-px h-5 bg-white/10 mx-0.5" />

        <button
          type="button"
          onClick={() => setActiveSheet((s) => (s === 'keyboard' ? 'none' : 'keyboard'))}
          className={`h-9 px-2.5 sm:px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors duration-150 ${
            activeSheet === 'keyboard'
              ? 'bg-[#0EA5E9] text-white'
              : 'text-slate-200 hover:bg-white/[0.08]'
          }`}
          title="Keyboard"
        >
          <Keyboard className="w-4 h-4" />
          <span className="hidden sm:inline">Keyboard</span>
        </button>

        <button
          type="button"
          onClick={() => setGamepadActive((v) => !v)}
          className={`h-9 px-2.5 sm:px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors duration-150 ${
            gamepadActive ? 'bg-[#0EA5E9] text-white' : 'text-slate-200 hover:bg-white/[0.08]'
          }`}
          title="Gamepad"
        >
          <Gamepad2 className="w-4 h-4" />
          <span className="hidden sm:inline">Gamepad</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSheet((s) => (s === 'stream' ? 'none' : 'stream'))}
          className={`h-9 px-2.5 sm:px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors duration-150 ${
            activeSheet === 'stream'
              ? 'bg-[#0EA5E9] text-white'
              : 'text-slate-200 hover:bg-white/[0.08]'
          }`}
          title="Stream & Audio"
        >
          <SlidersHorizontal className="w-4 h-4" />
          <span className="hidden sm:inline">Stream</span>
        </button>

        <div className="hidden md:flex items-center gap-0.5 pl-1 ml-0.5 border-l border-white/10">
          <button
            type="button"
            onClick={onZoomOut}
            className="w-8 h-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
            title="Zoom Out"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onZoomIn}
            className="w-8 h-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
            title="Zoom In"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
        </div>

        <div className="w-px h-5 bg-white/10 mx-0.5" />

        <button
          type="button"
          onClick={() => setChromeVisible(false)}
          title="Sembunyikan Kontrol"
          className="w-8 h-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-100 hover:bg-white/[0.08] cursor-pointer"
        >
          <EyeOff className="w-4 h-4" />
        </button>
      </div>

      {/* Corner Restore Toggle */}
      {!chromeVisible && (
        <button
          type="button"
          data-ui-chrome="true"
          onClick={() => setChromeVisible(true)}
          title="Tampilkan Kontrol"
          className="absolute bottom-[max(0.75rem,env(safe-area-inset-bottom))] right-3 z-30 w-10 h-10 rounded-full remote-glass opacity-75 hover:opacity-100 flex items-center justify-center text-slate-100 cursor-pointer transition-opacity duration-150"
        >
          <Eye className="w-4 h-4" />
        </button>
      )}
    </>
  );
};
