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
  Globe,
  Wifi,
  AlertTriangle,
} from 'lucide-react';
import {
  ConnectedDevice,
  HostConfig,
  ResolutionPreset,
  ScaleFilter,
  StreamSettings,
} from '../types';

interface HostConsoleViewProps {
  hostConfig: HostConfig;
  onUpdateHostConfig: (partial: Partial<HostConfig>) => Promise<string | null>;
  onToggleTunnel: (enable: boolean) => Promise<void>;
  tunnelBusy: boolean;
  streamSettings: StreamSettings;
  onUpdateSettings: (partial: Partial<StreamSettings>) => void;
  devices: ConnectedDevice[];
  onDisconnectDevice: (id: string) => void;
}

const QUALITY_OPTIONS: { id: ResolutionPreset; label: string; scale: number; hint: string }[] = [
  { id: 'low', label: 'Hemat', scale: 0.35, hint: 'Irit data (35%)' },
  { id: 'sd', label: 'Cepat', scale: 0.5, hint: 'Ringan (50%)' },
  { id: 'hd', label: 'HD', scale: 0.75, hint: 'Seimbang (75%)' },
  { id: 'full', label: 'Penuh', scale: 1.0, hint: 'Asli (100%)' },
];

const FPS_OPTIONS: { value: number; label: string }[] = [
  { value: 15, label: '15 FPS' },
  { value: 30, label: '30 FPS' },
  { value: 45, label: '45 FPS' },
  { value: 60, label: '60 FPS' },
];

const FILTER_OPTIONS: { id: ScaleFilter; label: string }[] = [
  { id: 'nearest', label: 'Cepat' },
  { id: 'sharp', label: 'Tajam' },
];

export const HostConsoleView: React.FC<HostConsoleViewProps> = ({
  hostConfig,
  onUpdateHostConfig,
  onToggleTunnel,
  tunnelBusy,
  streamSettings,
  onUpdateSettings,
  devices,
  onDisconnectDevice,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  // Tampilkan PIN secara default agar pengguna baru langsung paham; bisa disembunyikan untuk streamer
  const [showPin, setShowPin] = useState<boolean>(true);
  const [pinDraft, setPinDraft] = useState<string>(hostConfig.pin);
  const [pinError, setPinError] = useState<string>('');

  useEffect(() => {
    setPinDraft(hostConfig.pin);
  }, [hostConfig.pin]);

  const lanUrl = `${hostConfig.lanScheme}://${hostConfig.localIp}:${hostConfig.port}`;
  const tunnelReady = hostConfig.tunnelEnabled && Boolean(hostConfig.tunnelUrl);
  const activeUrl = tunnelReady ? hostConfig.tunnelUrl : lanUrl;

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

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = pinDraft.trim();
    if (cleaned.length < 6) {
      setPinError('PIN minimal 6 karakter.');
      return;
    }
    setPinError('');
    const err = await onUpdateHostConfig({ pin: cleaned });
    if (err) {
      setPinError(err);
      return;
    }
    setCopiedKey('pin-saved');
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  const currentQualityHint =
    QUALITY_OPTIONS.find((q) => q.id === streamSettings.preset)?.hint || 'Seimbang';

  const statusMeta = tunnelReady
    ? { label: 'Tunnel Aktif', dot: 'bg-emerald-500', badge: 'text-emerald-500 bg-emerald-500/10 border-emerald-500/25' }
    : hostConfig.tunnelEnabled && hostConfig.tunnelStatus === 'starting'
    ? { label: 'Menyiapkan Tunnel...', dot: 'bg-amber-500', badge: 'text-amber-500 bg-amber-500/10 border-amber-500/25' }
    : { label: 'Wi-Fi Lokal (LAN)', dot: 'bg-emerald-500', badge: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/25' };

  return (
    <div className="grid grid-cols-1 md:grid-cols-12 gap-3 w-full">
      {/* Kolom Kiri: Koneksi, QR, Tunnel Opt-In, & PIN */}
      <section className="md:col-span-6 ac-card rounded-xl p-3.5 flex flex-col justify-between gap-3">
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[13px] font-semibold text-[var(--ac-text)]">Koneksi Perangkat</h2>
            <span
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium border ${statusMeta.badge}`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dot}`} />
              {statusMeta.label}
            </span>
          </div>

          {/* QR Code */}
          <div className="ac-well rounded-lg p-2.5 flex flex-col items-center text-center">
            <div className="bg-white p-1.5 rounded-lg border border-slate-200/80 shadow-xs">
              {qrDataUrl ? (
                <img src={qrDataUrl} alt="QR AeroCast" className="w-28 h-28 block" />
              ) : (
                <div className="w-28 h-28 flex items-center justify-center text-xs text-slate-500">
                  Membuat QR...
                </div>
              )}
            </div>
            <p className="text-[11px] text-[var(--ac-text-muted)] mt-2">
              {tunnelReady
                ? 'Scan QR untuk terhubung lewat internet (Cloudflare Tunnel)'
                : 'Scan QR dari HP pada jaringan Wi-Fi yang sama'}
            </p>
          </div>

          {/* Link Aktif + Salin */}
          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0 h-8 px-2.5 rounded-lg ac-well flex items-center">
              <span className="text-xs font-mono text-[var(--ac-accent)] truncate">
                {activeUrl}
              </span>
            </div>
            <button
              type="button"
              disabled={!activeUrl}
              onClick={() => copyText('link', activeUrl)}
              className="ac-btn-primary h-8 px-3 rounded-lg disabled:opacity-50 text-xs font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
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

          {/* Opt-In Internet Tunnel Toggle */}
          <div className="ac-well rounded-lg px-2.5 py-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {hostConfig.tunnelEnabled ? (
                  <Globe className="w-3.5 h-3.5 text-[var(--ac-accent)] shrink-0" />
                ) : (
                  <Wifi className="w-3.5 h-3.5 text-[var(--ac-text-muted)] shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[var(--ac-text)] truncate">
                    Akses Internet (Tunnel)
                  </div>
                  <div className="text-[10px] text-[var(--ac-text-subtle)] truncate">
                    {hostConfig.tunnelEnabled
                      ? 'Aktif — bisa diakses dari luar Wi-Fi lokal'
                      : 'Nonaktif (default aman: Wi-Fi lokal saja)'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                disabled={tunnelBusy}
                aria-checked={hostConfig.tunnelEnabled}
                onClick={() => onToggleTunnel(!hostConfig.tunnelEnabled)}
                className={`w-9 h-5 rounded-full p-0.5 transition-colors duration-150 shrink-0 cursor-pointer disabled:opacity-60 ${
                  hostConfig.tunnelEnabled
                    ? 'bg-[var(--ac-accent)]'
                    : 'bg-slate-400/35 dark:bg-white/15'
                }`}
              >
                <div
                  className={`w-4 h-4 rounded-full bg-white shadow-xs transition-transform duration-150 ${
                    hostConfig.tunnelEnabled ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {hostConfig.tunnelEnabled ? (
              <div className="flex items-start gap-1.5 text-[10px] text-amber-600 dark:text-amber-400 leading-snug">
                <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                <span>
                  Layar dan kontrol keyboard/mouse dapat diakses via internet. Pastikan PIN minimal 6 digit dan matikan tunnel bila selesai.
                </span>
              </div>
            ) : hostConfig.lanScheme === 'http' ? (
              <div className="text-[10px] text-[var(--ac-text-subtle)] leading-snug">
                Mode LAN berjalan lewat HTTP — gunakan hanya di Wi-Fi pribadi yang terpercaya.
              </div>
            ) : null}

            {hostConfig.tunnelError && (
              <div className="text-[10px] text-red-500 leading-snug">{hostConfig.tunnelError}</div>
            )}
          </div>
        </div>

        {/* PIN Masuk */}
        <form onSubmit={handleSavePin} className="pt-2.5 border-t border-[var(--ac-border)] space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-medium text-[var(--ac-text-muted)]">
              PIN Sesi (6+ digit)
            </label>
            {copiedKey === 'pin-saved' ? (
              <span className="text-[11px] text-emerald-500 inline-flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" />
                Tersimpan
              </span>
            ) : copiedKey === 'pin-copy' ? (
              <span className="text-[11px] text-[var(--ac-accent)]">PIN disalin</span>
            ) : (
              <span className="text-[10px] text-[var(--ac-text-subtle)]">
                Ganti PIN memutus sesi lama
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <input
                type={showPin ? 'text' : 'password'}
                value={pinDraft}
                onChange={(e) => {
                  setPinDraft(e.target.value);
                  if (pinError) setPinError('');
                }}
                maxLength={12}
                aria-label="PIN Masuk"
                className="w-full h-8 pl-2.5 pr-14 rounded-lg ac-well text-sm font-mono tracking-[0.2em] text-[var(--ac-text)] focus:outline-none focus:border-[var(--ac-accent)]"
              />
              <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => copyText('pin-copy', hostConfig.pin)}
                  className="p-1 rounded text-[var(--ac-text-muted)] hover:text-[var(--ac-text)] cursor-pointer"
                  title="Salin PIN"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowPin((v) => !v)}
                  className="p-1 rounded text-[var(--ac-text-muted)] hover:text-[var(--ac-text)] cursor-pointer"
                  title={showPin ? 'Sembunyikan PIN (mode streamer)' : 'Tampilkan PIN'}
                >
                  {showPin ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
            <button
              type="submit"
              className="ac-btn h-8 px-3 rounded-lg text-xs font-medium shrink-0 cursor-pointer"
            >
              Simpan
            </button>
          </div>
          {pinError && <p className="text-[11px] text-red-500">{pinError}</p>}
        </form>
      </section>

      {/* Kolom Kanan: Pengaturan Stream + Perangkat Aktif */}
      <div className="md:col-span-6 flex flex-col gap-3">
        {/* Pengaturan Stream */}
        <section className="ac-card rounded-xl p-3.5">
          <div className="flex items-center justify-between mb-2.5">
            <h2 className="text-[13px] font-semibold text-[var(--ac-text)]">Pengaturan Stream</h2>
            <span className="text-[11px] text-[var(--ac-text-muted)]">{currentQualityHint}</span>
          </div>

          <div className="space-y-2.5">
            <div>
              <div className="text-[11px] font-medium text-[var(--ac-text-muted)] mb-1">Kejernihan</div>
              <div className="grid grid-cols-4 gap-1.5">
                {QUALITY_OPTIONS.map((q) => {
                  const active = streamSettings.preset === q.id;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => onUpdateSettings({ preset: q.id, scale: q.scale })}
                      className={`h-8 px-2 rounded-lg text-xs cursor-pointer ${
                        active ? 'ac-btn-active' : 'ac-btn'
                      }`}
                    >
                      {q.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-medium text-[var(--ac-text-muted)] mb-1">FPS</div>
              <div className="grid grid-cols-4 gap-1.5">
                {FPS_OPTIONS.map((f) => {
                  const active = streamSettings.fps === f.value;
                  return (
                    <button
                      key={f.value}
                      type="button"
                      onClick={() => onUpdateSettings({ fps: f.value })}
                      className={`h-8 px-2 rounded-lg text-xs tabular-nums cursor-pointer ${
                        active ? 'ac-btn-active' : 'ac-btn'
                      }`}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-[11px] font-medium text-[var(--ac-text-muted)]">Filter Skala</span>
              <div className="grid grid-cols-2 gap-1 w-36">
                {FILTER_OPTIONS.map((opt) => {
                  const active = streamSettings.scaleFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onUpdateSettings({ scaleFilter: opt.id })}
                      className={`h-7 px-2 rounded-md text-[11px] cursor-pointer ${
                        active ? 'ac-btn-active' : 'ac-btn'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="mt-3 pt-2.5 border-t border-[var(--ac-border)] flex items-center justify-between gap-2 text-[11px]">
            <button
              type="button"
              onClick={() => onUpdateSettings({ antiSleep: !streamSettings.antiSleep })}
              className={`inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                streamSettings.antiSleep
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-[var(--ac-text-subtle)]'
              }`}
              title="Cegah laptop tidur saat AeroCast aktif"
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Anti-Sleep {streamSettings.antiSleep ? 'Aktif' : 'Mati'}</span>
            </button>
            <button
              type="button"
              onClick={() => onUpdateSettings({ dirtyFrameSkip: !streamSettings.dirtyFrameSkip })}
              className={`px-2 py-0.5 rounded-md cursor-pointer text-[11px] ${
                streamSettings.dirtyFrameSkip ? 'ac-btn-active' : 'ac-btn'
              }`}
              title="Lewati frame yang tidak berubah untuk hemat kuota"
            >
              Hemat Kuota: {streamSettings.dirtyFrameSkip ? 'ON' : 'OFF'}
            </button>
          </div>
        </section>

        {/* Perangkat Aktif */}
        <section className="ac-card rounded-xl p-3.5 flex-1 flex flex-col">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-[13px] font-semibold text-[var(--ac-text)]">Perangkat Aktif</h2>
            <span className="px-2 py-0.5 rounded-md text-[11px] font-medium ac-well text-[var(--ac-text-muted)] tabular-nums">
              {devices.length} aktif
            </span>
          </div>

          {devices.length === 0 ? (
            <div className="ac-well rounded-lg flex-1 min-h-[76px] px-3 flex items-center justify-center gap-2 text-xs text-[var(--ac-text-subtle)]">
              <Smartphone className="w-4 h-4 shrink-0 opacity-70" />
              <span>Belum ada perangkat terhubung</span>
            </div>
          ) : (
            <div className="space-y-1.5 max-h-[150px] overflow-y-auto pr-1">
              {devices.map((dev) => (
                <div
                  key={dev.id}
                  className="ac-well rounded-lg px-2.5 py-2 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-md bg-[var(--ac-accent-soft)] text-[var(--ac-accent)] flex items-center justify-center shrink-0">
                      {/iphone|android|mobile/i.test(dev.device) ? (
                        <Smartphone className="w-3.5 h-3.5" />
                      ) : (
                        <Laptop className="w-3.5 h-3.5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[var(--ac-text)] truncate">
                        {dev.device}
                      </div>
                      <div className="text-[11px] text-[var(--ac-text-muted)] truncate tabular-nums">
                        {dev.route === 'Cloudflare Tunnel' ? 'Tunnel' : 'LAN'} · {dev.ip} ·{' '}
                        {dev.latencyMs !== null ? `${dev.latencyMs} ms` : '—'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDisconnectDevice(dev.id)}
                    className="h-7 px-2.5 rounded-md bg-red-500/10 hover:bg-red-600 text-red-500 hover:text-white border border-red-500/25 text-[11px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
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
