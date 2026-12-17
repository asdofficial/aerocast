import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Copy,
  Check,
  Eye,
  EyeOff,
  CheckCircle2,
  Laptop,
  Smartphone,
  Power,
  ShieldCheck,
} from 'lucide-react';
import {
  ConnectedDevice,
  HostConfig,
  ResolutionPreset,
  StreamSettings,
} from '../types';

interface HostConsoleViewProps {
  hostConfig: HostConfig;
  onUpdateHostConfig: (partial: Partial<HostConfig>) => void;
  streamSettings: StreamSettings;
  onUpdateSettings: (partial: Partial<StreamSettings>) => void;
  devices: ConnectedDevice[];
  onDisconnectDevice: (id: string) => void;
}

const QUALITY_OPTIONS: { id: ResolutionPreset; label: string; scale: number; hint: string }[] = [
  { id: 'low', label: 'Hemat', scale: 0.35, hint: 'Irit kuota (35%)' },
  { id: 'sd', label: 'Cepat', scale: 0.5, hint: 'Ringan & responsif (50%)' },
  { id: 'hd', label: 'HD', scale: 0.75, hint: 'Seimbang & tajam (75%)' },
  { id: 'full', label: 'Penuh', scale: 1.0, hint: 'Resolusi asli (100%)' },
];

const FPS_OPTIONS: { value: number; label: string }[] = [
  { value: 15, label: '15 FPS' },
  { value: 30, label: '30 FPS' },
  { value: 45, label: '45 FPS' },
  { value: 60, label: '60 FPS' },
];

export const HostConsoleView: React.FC<HostConsoleViewProps> = ({
  hostConfig,
  onUpdateHostConfig,
  streamSettings,
  onUpdateSettings,
  devices,
  onDisconnectDevice,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showPin, setShowPin] = useState<boolean>(false);
  const [pinDraft, setPinDraft] = useState<string>(hostConfig.pin);

  useEffect(() => {
    setPinDraft(hostConfig.pin);
  }, [hostConfig.pin]);

  const lanUrl = `http://${hostConfig.localIp}:${hostConfig.port}`;
  const hasTunnel = Boolean(hostConfig.tunnelUrl);
  const activeUrl = hasTunnel ? hostConfig.tunnelUrl : lanUrl;

  useEffect(() => {
    let mounted = true;
    QRCode.toDataURL(activeUrl, {
      width: 176,
      margin: 1,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then((url) => {
        if (mounted) setQrDataUrl(url);
      })
      .catch(() => {
        if (mounted) setQrDataUrl('');
      });
    return () => {
      mounted = false;
    };
  }, [activeUrl]);

  const copyText = (key: string, value: string) => {
    if (!value) return;
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleSavePin = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = pinDraft.trim();
    if (cleaned.length >= 4) {
      onUpdateHostConfig({ pin: cleaned });
      setCopiedKey('pin-saved');
      window.setTimeout(() => setCopiedKey(null), 1800);
    }
  };

  const currentQualityHint =
    QUALITY_OPTIONS.find((q) => q.id === streamSettings.preset)?.hint || 'Seimbang';

  return (
    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
      {/* Kolom Kiri: Auto-Connect */}
      <section className="sm:col-span-6 glass-panel rounded-2xl p-3.5 flex flex-col justify-between gap-3">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#F3F4F6]">Auto-Connect</h2>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${
                hasTunnel
                  ? 'bg-[#22C55E]/15 text-[#4ADE80] border-[#22C55E]/30'
                  : 'bg-[#EAB308]/15 text-[#FACC15] border-[#EAB308]/30'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  hasTunnel ? 'bg-[#22C55E]' : 'bg-[#EAB308]'
                }`}
              />
              {hasTunnel ? 'Semua Jaringan' : 'Wi-Fi Lokal · Menyiapkan...'}
            </span>
          </div>

          {/* QR Code */}
          <div className="glass-well rounded-xl p-2.5 flex flex-col items-center text-center">
            <div className="bg-white/95 p-1.5 rounded-xl shadow-[0_10px_28px_-8px_rgba(0,240,255,0.28)]">
              {qrDataUrl ? (
                <img src={qrDataUrl} alt="QR AeroCast" className="w-32 h-32 block" />
              ) : (
                <div className="w-32 h-32 flex items-center justify-center text-xs text-slate-500">
                  Membuat QR...
                </div>
              )}
            </div>
            <p className="text-[11px] text-[#9CA3AF] mt-2">
              {hasTunnel
                ? 'Wi-Fi kos, data seluler, atau jaringan mana saja'
                : 'Wi-Fi lokal aktif sambil menyiapkan akses internet...'}
            </p>
          </div>

          {/* Link Aktif + Tombol Salin */}
          <div>
            <div className="flex items-center gap-2">
              <div className="flex-1 min-w-0 h-9 px-3 rounded-lg glass-well flex items-center">
                <span className="text-xs font-mono text-[#93C5FD] truncate">
                  {activeUrl || 'Menyiapkan link...'}
                </span>
              </div>
              <button
                type="button"
                disabled={!activeUrl}
                onClick={() => copyText('link', activeUrl)}
                className="glass-btn-primary h-9 px-3 rounded-lg disabled:opacity-50 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                {copiedKey === 'link' ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Tersalin
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Salin
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* PIN Masuk */}
        <form onSubmit={handleSavePin} className="pt-3 border-t border-white/[0.08]">
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-xs text-[#9CA3AF]">PIN Masuk</label>
            {copiedKey === 'pin-saved' && (
              <span className="text-[11px] text-[#4ADE80] inline-flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" />
                Tersimpan
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <input
                type={showPin ? 'text' : 'password'}
                value={pinDraft}
                onChange={(e) => setPinDraft(e.target.value)}
                maxLength={8}
                className="w-full h-9 pl-3 pr-8 rounded-lg glass-well text-sm font-mono tracking-widest text-white focus:outline-none focus:border-[#00F0FF]/50"
              />
              <button
                type="button"
                onClick={() => setShowPin((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-white cursor-pointer"
                aria-label="Lihat atau sembunyikan PIN"
              >
                {showPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
            <button
              type="submit"
              className="glass-pill h-9 px-3.5 rounded-lg text-xs font-medium shrink-0 cursor-pointer"
            >
              Simpan
            </button>
          </div>
        </form>
      </section>

      {/* Kolom Kanan: Pengaturan Stream + Perangkat Aktif */}
      <div className="sm:col-span-6 flex flex-col gap-3">
        {/* Pengaturan Stream */}
        <section className="glass-panel rounded-2xl p-3.5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-[#F3F4F6]">Pengaturan Stream</h2>
            <span className="text-[11px] text-[#9CA3AF]">{currentQualityHint}</span>
          </div>

          <div className="space-y-3">
            <div>
              <div className="text-xs text-[#9CA3AF] mb-1.5">Kejernihan</div>
              <div className="grid grid-cols-4 gap-1.5">
                {QUALITY_OPTIONS.map((q) => {
                  const active = streamSettings.preset === q.id;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => onUpdateSettings({ preset: q.id, scale: q.scale })}
                      className={`py-1.5 px-2 rounded-lg text-xs font-medium cursor-pointer ${
                        active ? 'glass-pill-active' : 'glass-pill'
                      }`}
                    >
                      {q.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-xs text-[#9CA3AF] mb-1.5">FPS</div>
              <div className="grid grid-cols-4 gap-1.5">
                {FPS_OPTIONS.map((f) => {
                  const active = streamSettings.fps === f.value;
                  return (
                    <button
                      key={f.value}
                      type="button"
                      onClick={() => onUpdateSettings({ fps: f.value })}
                      className={`py-1.5 px-2 rounded-lg text-xs font-medium cursor-pointer ${
                        active ? 'glass-pill-active' : 'glass-pill'
                      }`}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="mt-3 pt-2.5 border-t border-white/[0.08] flex items-center justify-between gap-2 text-[11px]">
            <button
              type="button"
              onClick={() => onUpdateSettings({ antiSleep: !streamSettings.antiSleep })}
              className={`inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                streamSettings.antiSleep ? 'text-[#4ADE80]' : 'text-[#6B7280]'
              }`}
              title="Cegah laptop tidur saat AeroCast aktif"
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Anti-Sleep {streamSettings.antiSleep ? 'Aktif' : 'Mati'}</span>
            </button>
            <button
              type="button"
              onClick={() => onUpdateSettings({ dirtyFrameSkip: !streamSettings.dirtyFrameSkip })}
              className={`px-2 py-0.5 rounded-md cursor-pointer transition-colors ${
                streamSettings.dirtyFrameSkip
                  ? 'bg-[#00F0FF]/15 text-[#67E8F9] border border-[#00F0FF]/30'
                  : 'bg-white/[0.04] text-[#6B7280] border border-white/[0.08]'
              }`}
              title="Lewati frame yang tidak berubah untuk hemat kuota"
            >
              Hemat Kuota: {streamSettings.dirtyFrameSkip ? 'ON' : 'OFF'}
            </button>
          </div>
        </section>

        {/* Perangkat Aktif */}
        <section className="glass-panel rounded-2xl p-3.5 flex-1 flex flex-col">
          <div className="flex items-center justify-between mb-2.5">
            <h2 className="text-sm font-semibold text-[#F3F4F6]">Perangkat Aktif</h2>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-medium glass-pill">
              {devices.length} aktif
            </span>
          </div>

          {devices.length === 0 ? (
            <div className="glass-well rounded-xl py-3.5 px-3 flex items-center justify-center gap-2 text-xs text-[#6B7280]">
              <Smartphone className="w-4 h-4 text-[#4B5563] shrink-0" />
              <span>Belum ada perangkat terhubung</span>
            </div>
          ) : (
            <div className="space-y-2 max-h-[112px] overflow-y-auto pr-1">
              {devices.map((dev) => (
                <div
                  key={dev.id}
                  className="glass-well rounded-xl px-3 py-2 flex items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-white/[0.06] border border-white/[0.08] flex items-center justify-center text-[#93C5FD] shrink-0">
                      {/iphone|android|mobile/i.test(dev.device) ? (
                        <Smartphone className="w-3.5 h-3.5" />
                      ) : (
                        <Laptop className="w-3.5 h-3.5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#F3F4F6] truncate">{dev.device}</div>
                      <div className="text-[11px] text-[#9CA3AF] truncate">
                        {dev.route === 'Cloudflare Tunnel' ? 'Internet' : 'Wi-Fi'} · {dev.ip}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDisconnectDevice(dev.id)}
                    className="h-7 px-2.5 rounded-lg bg-[#DC2626]/15 hover:bg-[#DC2626] text-[#F87171] hover:text-white border border-[#DC2626]/30 text-[11px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                  >
                    <Power className="w-3 h-3" />
                    Putus
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
