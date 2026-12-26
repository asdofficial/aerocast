import React from 'react';
import { Lock, AlertTriangle, Sun, Moon } from 'lucide-react';
import { ConnectionState } from '../../types';

interface RemoteAuthGateProps {
  logoUrl: string;
  connectionState: ConnectionState;
  pinInput: string;
  setPinInput: (val: string) => void;
  liveHostUrl: string;
  setLiveHostUrl: (val: string) => void;
  showAdvancedUrl: boolean;
  setShowAdvancedUrl: React.Dispatch<React.SetStateAction<boolean>>;
  authError: string;
  onSubmit: (e: React.FormEvent) => void;
  onRetryNow: () => void;
  onCancelReconnect: () => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

export const RemoteAuthGate: React.FC<RemoteAuthGateProps> = ({
  logoUrl,
  connectionState,
  pinInput,
  setPinInput,
  liveHostUrl,
  setLiveHostUrl,
  showAdvancedUrl,
  setShowAdvancedUrl,
  authError,
  onSubmit,
  onRetryNow,
  onCancelReconnect,
  theme,
  onToggleTheme,
}) => {
  const isPlainHttp = window.location.protocol === 'http:' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1';

  if (connectionState === 'reconnecting') {
    return (
      <div
        data-ui-chrome="true"
        className="absolute inset-0 z-40 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      >
        <div className="w-full max-w-xs remote-glass rounded-xl p-5 text-center space-y-3.5 text-slate-100">
          <div className="w-9 h-9 mx-auto rounded-full border-2 border-sky-500/30 border-t-sky-500 animate-spin" />
          <div>
            <h2 className="text-sm font-semibold">Menyambung Ulang...</h2>
            <p className="text-xs text-slate-400 mt-1">
              Menghubungkan kembali ke laptop host secara otomatis.
            </p>
          </div>
          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              onClick={onRetryNow}
              className="w-full h-9 rounded-lg ac-btn-primary text-xs font-semibold cursor-pointer"
            >
              Sambung Ulang Sekarang
            </button>
            <button
              type="button"
              onClick={onCancelReconnect}
              className="w-full h-9 rounded-lg border border-white/12 text-slate-300 hover:bg-white/[0.06] text-xs font-medium cursor-pointer transition-colors"
            >
              Ganti PIN / Host
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-ui-chrome="true"
      className="absolute inset-0 z-40 ac-stage overflow-y-auto overscroll-contain"
    >
      <div className="min-h-full w-full flex items-center justify-center p-4 py-8">
        <div className="relative z-10 w-full max-w-sm ac-card rounded-xl p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3 mb-5">
            <div className="flex items-center gap-3 min-w-0">
              <img
                src={logoUrl}
                alt="AeroCast"
                className="w-9 h-9 rounded-full shrink-0"
              />
              <div className="min-w-0">
                <h1 className="text-sm font-semibold tracking-tight text-[var(--ac-text)] truncate">
                  AeroCast Remote
                </h1>
                <p className="text-xs text-[var(--ac-text-muted)] truncate">
                  ASD Open Source Project
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onToggleTheme}
              className="ac-btn w-8 h-8 rounded-lg inline-flex items-center justify-center shrink-0 cursor-pointer"
              title={theme === 'dark' ? 'Mode Terang' : 'Mode Gelap'}
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
          </div>

          {isPlainHttp && (
            <div className="mb-3.5 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 flex items-start gap-2 text-[11px] text-amber-600 dark:text-amber-400 leading-snug">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                Koneksi LAN via HTTP tanpa enkripsi TLS. Pastikan kamu berada di Wi-Fi pribadi yang terpercaya.
              </span>
            </div>
          )}

          <form onSubmit={onSubmit} className="space-y-3.5">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-medium text-[var(--ac-text-muted)]">
                  PIN Akses (6 digit)
                </label>
                <button
                  type="button"
                  onClick={() => setShowAdvancedUrl((v) => !v)}
                  className="text-[11px] text-[var(--ac-text-subtle)] hover:text-[var(--ac-text)] cursor-pointer"
                >
                  {showAdvancedUrl ? 'Sembunyikan URL' : 'Ubah URL'}
                </button>
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-[var(--ac-text-subtle)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={12}
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value)}
                  placeholder="Lihat PIN di layar laptop"
                  className="w-full h-10 pl-9 pr-3.5 rounded-lg ac-well text-sm font-mono tracking-[0.2em] placeholder:tracking-normal placeholder:text-xs placeholder:text-[var(--ac-text-subtle)] text-[var(--ac-text)] focus:outline-none focus:border-[var(--ac-accent)]"
                />
              </div>
            </div>

            {showAdvancedUrl && (
              <div>
                <label className="block text-xs font-medium text-[var(--ac-text-muted)] mb-1">
                  Alamat Host AeroCast
                </label>
                <input
                  type="text"
                  value={liveHostUrl}
                  onChange={(e) => setLiveHostUrl(e.target.value)}
                  placeholder="http://192.168.1.x:8765"
                  className="w-full h-9 px-3 rounded-lg ac-well text-xs font-mono text-[var(--ac-text)] placeholder:text-[var(--ac-text-subtle)] focus:outline-none focus:border-[var(--ac-accent)]"
                />
              </div>
            )}

            {authError && (
              <p className="text-xs text-red-500 leading-relaxed">{authError}</p>
            )}

            <button
              type="submit"
              disabled={connectionState === 'connecting'}
              className="w-full h-10 rounded-lg ac-btn-primary text-sm font-semibold disabled:opacity-60 cursor-pointer"
            >
              {connectionState === 'connecting' ? 'Menghubungkan...' : 'Hubungkan'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
