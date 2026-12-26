import React from 'react';
import { Hand, Move, Maximize2, ArrowUpDown, X } from 'lucide-react';

interface GestureGuideOverlayProps {
  onDismiss: () => void;
}

export const GestureGuideOverlay: React.FC<GestureGuideOverlayProps> = ({ onDismiss }) => {
  return (
    <div
      data-ui-chrome="true"
      className="absolute inset-0 z-35 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-xs remote-glass rounded-xl p-5 text-slate-100 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Panduan Gestur Sentuh</h2>
            <p className="text-[11px] text-slate-400">Tampil satu kali untuk kontrol cepat di HP</p>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
            aria-label="Tutup panduan"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <ul className="space-y-2.5 text-xs">
          <li className="flex items-center gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-[#0EA5E9]/15 text-[#38BDF8] flex items-center justify-center shrink-0">
              <Hand className="w-3.5 h-3.5" />
            </span>
            <div>
              <div className="font-medium text-slate-100">Ketuk 1 kali</div>
              <div className="text-[11px] text-slate-400">Klik kiri di posisi kursor</div>
            </div>
          </li>
          <li className="flex items-center gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-[#0EA5E9]/15 text-[#38BDF8] flex items-center justify-center shrink-0">
              <Move className="w-3.5 h-3.5" />
            </span>
            <div>
              <div className="font-medium text-slate-100">Geser 1 jari</div>
              <div className="text-[11px] text-slate-400">Gerakkan kursor atau geser layar saat zoom</div>
            </div>
          </li>
          <li className="flex items-center gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-[#0EA5E9]/15 text-[#38BDF8] flex items-center justify-center shrink-0">
              <Maximize2 className="w-3.5 h-3.5" />
            </span>
            <div>
              <div className="font-medium text-slate-100">Cubit 2 jari</div>
              <div className="text-[11px] text-slate-400">Perbesar atau perkecil layar laptop</div>
            </div>
          </li>
          <li className="flex items-center gap-2.5">
            <span className="w-7 h-7 rounded-lg bg-[#0EA5E9]/15 text-[#38BDF8] flex items-center justify-center shrink-0">
              <ArrowUpDown className="w-3.5 h-3.5" />
            </span>
            <div>
              <div className="font-medium text-slate-100">Panel SCR di kanan</div>
              <div className="text-[11px] text-slate-400">Geser naik/turun untuk scroll halaman</div>
            </div>
          </li>
        </ul>

        <button
          type="button"
          onClick={onDismiss}
          className="w-full h-9 rounded-lg ac-btn-primary text-xs font-semibold cursor-pointer"
        >
          Mengerti, Mulai Remote
        </button>
      </div>
    </div>
  );
};
