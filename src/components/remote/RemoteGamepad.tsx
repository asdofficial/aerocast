import React from 'react';

interface StickHandlers {
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => void;
}

interface RemoteGamepadProps {
  leftKnob: { x: number; y: number };
  rightKnob: { x: number; y: number };
  leftHandlers: StickHandlers;
  rightHandlers: StickHandlers;
  onMouseDown: (button: 'left' | 'right') => void;
  onMouseUp: (button: 'left' | 'right') => void;
  onMiddleClick: () => void;
}

export const RemoteGamepad: React.FC<RemoteGamepadProps> = ({
  leftKnob,
  rightKnob,
  leftHandlers,
  rightHandlers,
  onMouseDown,
  onMouseUp,
  onMiddleClick,
}) => {
  return (
    <div data-ui-chrome="true" className="absolute inset-0 z-20 pointer-events-none">
      <div className="pointer-events-auto absolute left-5 bottom-20 flex flex-col items-center gap-2">
        <span className="text-[10px] font-mono text-slate-400">Gerak</span>
        <div
          {...leftHandlers}
          className="w-28 h-28 rounded-full remote-glass relative flex items-center justify-center touch-none cursor-grab active:cursor-grabbing"
        >
          <div
            style={{ transform: `translate3d(${leftKnob.x}px, ${leftKnob.y}px, 0)` }}
            className="w-11 h-11 rounded-full bg-[#0EA5E9]/85 border border-sky-300/60 shadow-lg pointer-events-none"
          />
        </div>
      </div>

      <div className="pointer-events-auto absolute right-5 bottom-20 flex flex-col items-end gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onPointerDown={() => onMouseDown('left')}
            onPointerUp={() => onMouseUp('left')}
            className="w-11 h-11 rounded-full remote-glass border-emerald-500/50 text-xs font-mono font-semibold text-emerald-400 active:bg-emerald-500 active:text-black cursor-pointer"
          >
            L
          </button>
          <button
            type="button"
            onClick={onMiddleClick}
            className="w-11 h-11 rounded-full remote-glass text-xs font-mono font-semibold text-slate-300 active:bg-white/20 cursor-pointer"
          >
            M
          </button>
          <button
            type="button"
            onPointerDown={() => onMouseDown('right')}
            onPointerUp={() => onMouseUp('right')}
            className="w-11 h-11 rounded-full remote-glass border-red-500/50 text-xs font-mono font-semibold text-red-400 active:bg-red-500 active:text-white cursor-pointer"
          >
            R
          </button>
        </div>
        <div className="flex flex-col items-center gap-2">
          <span className="text-[10px] font-mono text-slate-400">Scroll</span>
          <div
            {...rightHandlers}
            className="w-28 h-28 rounded-full remote-glass relative flex items-center justify-center touch-none cursor-grab active:cursor-grabbing"
          >
            <div
              style={{ transform: `translate3d(${rightKnob.x}px, ${rightKnob.y}px, 0)` }}
              className="w-11 h-11 rounded-full bg-slate-700 border border-white/25 shadow-lg pointer-events-none"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
