import { useEffect, useState } from 'react';
import { RefreshCw, Minus, X } from 'lucide-react';
import { ConnectedDevice, ConnectionState, HostConfig, StreamSettings } from './types';
import { RemoteDeskView } from './components/RemoteDeskView';
import { HostConsoleView } from './components/HostConsoleView';

const LOGO_URL = '/logo.png';

const urlParams = new URLSearchParams(window.location.search);
const HOST_TOKEN = urlParams.get('ht') || '';
const IS_NATIVE_GLASS = urlParams.get('glass') === '1';
if (IS_NATIVE_GLASS) {
  document.documentElement.classList.add('native-glass-mode');
}
const IS_LOCAL_HOST = (() => {
  const h = window.location.hostname;
  if (urlParams.get('remote') === '1') return false;
  if (urlParams.get('host') === '1' && HOST_TOKEN) return true;
  return (h === '127.0.0.1' || h === 'localhost') && Boolean(HOST_TOKEN);
})();

if (HOST_TOKEN) {
  window.history.replaceState({}, '', IS_LOCAL_HOST ? '/?host=1' : '/');
}

const INITIAL_HOST_CONFIG: HostConfig = {
  hostName: 'AeroCast',
  localIp: window.location.hostname || '127.0.0.1',
  port: Number(window.location.port) || 8765,
  tunnelUrl: '',
  pin: '1234',
  version: '0.1.3',
  buildDate: '13 Dec 2026',
};

const INITIAL_STREAM_SETTINGS: StreamSettings = {
  preset: 'sd',
  scale: 0.75,
  fps: 25,
  quality: 55,
  dirtyFrameSkip: true,
  dpiAware: true,
  antiSleep: true,
  audioEnabled: false,
};

export default function App() {
  const isHost = IS_LOCAL_HOST;
  const [hostConfig, setHostConfig] = useState<HostConfig>(INITIAL_HOST_CONFIG);
  const [streamSettings, setStreamSettings] = useState<StreamSettings>(INITIAL_STREAM_SETTINGS);
  const [devices, setDevices] = useState<ConnectedDevice[]>([]);

  const [connectionState, setConnectionState] = useState<ConnectionState>('locked');
  const [liveHostUrl, setLiveHostUrl] = useState<string>(window.location.origin);
  const [logoErr, setLogoErr] = useState<boolean>(false);
  const [updateStatus, setUpdateStatus] = useState<'idle' | 'checking' | 'latest' | 'available' | 'updating'>('idle');
  const [remoteVer, setRemoteVer] = useState<string>('');

  useEffect(() => {
    if (!isHost || !HOST_TOKEN) return;
    let active = true;
    const syncHostInfo = async () => {
      try {
        const res = await fetch('/api/host-info', {
          headers: { 'X-Host-Token': HOST_TOKEN },
        });
        if (!res.ok || !active) return;
        const data = await res.json();
        setHostConfig((prev) => ({
          ...prev,
          hostName: data.hostName || prev.hostName,
          localIp: data.localIp || prev.localIp,
          port: data.port || prev.port,
          tunnelUrl: data.tunnelUrl || prev.tunnelUrl,
          pin: data.pin || prev.pin,
          version: data.version || prev.version,
          buildDate: data.buildDate || prev.buildDate,
        }));
        if (data.settings) {
          setStreamSettings((prev) => ({
            ...prev,
            preset: data.settings.preset || prev.preset,
            scale: data.settings.scale ?? prev.scale,
            fps: data.settings.fps ?? prev.fps,
            quality: data.settings.quality ?? prev.quality,
          }));
        }
        if (Array.isArray(data.clients)) {
          setDevices(
            data.clients.map((c: any) => ({
              id: c.id || c.ip,
              device: c.device || 'Perangkat Lain',
              ip: c.ip,
              route: c.route || 'WiFi LAN',
              ssid: c.ssid || 'WiFi',
              connectedAt: 'Aktif',
              latencyMs: 12,
              active: true,
            }))
          );
        }
      } catch {
        // ignore if offline
      }
    };
    syncHostInfo();
    const timer = window.setInterval(syncHostInfo, 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [isHost]);

  const handleUpdateHostConfig = (partial: Partial<HostConfig>) => {
    setHostConfig((prev) => ({ ...prev, ...partial }));
    if (partial.pin && HOST_TOKEN) {
      fetch('/api/pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Host-Token': HOST_TOKEN },
        body: JSON.stringify({ pin: partial.pin }),
      }).catch(() => {});
    }
  };

  const handleUpdateSettings = (partial: Partial<StreamSettings>) => {
    setStreamSettings((prev) => {
      const next = { ...prev, ...partial };
      if (HOST_TOKEN) {
        fetch('/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Host-Token': HOST_TOKEN },
          body: JSON.stringify({ scale: next.scale, fps: next.fps, quality: next.quality }),
        }).catch(() => {});
      }
      return next;
    });
  };

  const handleDisconnectDevice = (id: string) => {
    setDevices((prev) => prev.filter((d) => d.id !== id));
    if (HOST_TOKEN) {
      fetch(`/api/clients/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { 'X-Host-Token': HOST_TOKEN },
      }).catch(() => {});
    }
  };

  const handleCheckUpdate = async () => {
    setUpdateStatus('checking');
    try {
      const res = await fetch('/api/check-update', {
        headers: { 'X-Host-Token': HOST_TOKEN },
      });
      const data = await res.json();
      if (data.hasUpdate) {
        setRemoteVer(data.remoteVersion || '');
        setUpdateStatus('available');
      } else {
        setUpdateStatus('latest');
      }
    } catch {
      setUpdateStatus('latest');
    }
  };

  const handleInstallUpdate = async () => {
    setUpdateStatus('updating');
    try {
      await fetch('/api/trigger-update', {
        method: 'POST',
        headers: { 'X-Host-Token': HOST_TOKEN },
      });
    } catch {
      setUpdateStatus('available');
    }
  };

  if (!isHost) {
    return (
      <div className="min-h-dvh bg-[#0B0C0E] text-[#F3F4F6] flex flex-col">
        <RemoteDeskView
          hostConfig={hostConfig}
          streamSettings={streamSettings}
          onUpdateSettings={handleUpdateSettings}
          connectionState={connectionState}
          setConnectionState={setConnectionState}
          liveHostUrl={liveHostUrl}
          setLiveHostUrl={setLiveHostUrl}
        />
      </div>
    );
  }

  return (
    <div
      className={`relative min-h-dvh overflow-hidden flex items-center justify-center text-[#F3F4F6] ${
        IS_NATIVE_GLASS ? 'liquid-stage-native p-3.5' : 'liquid-stage p-4'
      }`}
    >
      <div className="relative z-10 w-full max-w-[760px] flex flex-col gap-3.5">
        <header className="glass-panel rounded-2xl h-12 px-4 flex items-center justify-between gap-3">
          <div
            className={`flex items-center gap-2.5 min-w-0 flex-1 ${
              IS_NATIVE_GLASS ? 'pywebview-drag-region cursor-grab active:cursor-grabbing' : ''
            }`}
          >
            {!logoErr ? (
              <img
                src={LOGO_URL}
                alt="AeroCast"
                onError={() => setLogoErr(true)}
                className="w-6 h-6 rounded-full shrink-0"
              />
            ) : (
              <span className="w-6 h-6 rounded-full bg-[#161A23] border border-[#00F0FF]/50 inline-flex items-center justify-center text-[10px] font-bold text-[#00F0FF] shrink-0">
                AC
              </span>
            )}
            <span className="text-sm font-semibold text-[#F3F4F6] tracking-tight truncate">
              AeroCast
            </span>
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#22C55E]/15 text-[#4ADE80] border border-[#22C55E]/30 shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-[#22C55E]" />
              Aktif
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {updateStatus === 'available' ? (
              <button
                type="button"
                onClick={handleInstallUpdate}
                className="glass-btn-primary h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Update ke v{remoteVer}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleCheckUpdate}
                disabled={updateStatus === 'checking' || updateStatus === 'updating'}
                className="glass-pill h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    updateStatus === 'checking' || updateStatus === 'updating' ? 'animate-spin' : ''
                  }`}
                />
                {updateStatus === 'checking'
                  ? 'Mengecek...'
                  : updateStatus === 'updating'
                  ? 'Memasang...'
                  : updateStatus === 'latest'
                  ? `Terbaru (v${hostConfig.version})`
                  : `v${hostConfig.version}`}
              </button>
            )}

            {IS_NATIVE_GLASS && (
              <>
                <button
                  type="button"
                  onClick={() => (window as any).pywebview?.api?.minimize?.()}
                  className="glass-pill w-8 h-8 rounded-lg inline-flex items-center justify-center cursor-pointer"
                  title="Minimize"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => (window as any).pywebview?.api?.close?.()}
                  className="glass-pill w-8 h-8 rounded-lg inline-flex items-center justify-center hover:!bg-[#DC2626]/70 hover:!border-[#EF4444]/60 cursor-pointer"
                  title="Tutup"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </header>

        <HostConsoleView
          hostConfig={hostConfig}
          onUpdateHostConfig={handleUpdateHostConfig}
          streamSettings={streamSettings}
          onUpdateSettings={handleUpdateSettings}
          devices={devices}
          onDisconnectDevice={handleDisconnectDevice}
        />
      </div>
    </div>
  );
}
