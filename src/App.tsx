import { useEffect, useRef, useState } from 'react';
import { RefreshCw, Minus, X } from 'lucide-react';
import { ConnectedDevice, ConnectionState, HostConfig, ResolutionPreset, StreamSettings } from './types';
import { RemoteDeskView } from './components/RemoteDeskView';
import { HostConsoleView } from './components/HostConsoleView';

const LOGO_URL = '/logo.png';

interface PyWebViewBridge {
  api?: {
    get_host_token?: () => Promise<string>;
    minimize?: () => void;
    close?: () => void;
  };
}

interface HostInfoClientDTO {
  id?: string;
  ip: string;
  device?: string;
  route?: 'WiFi LAN' | 'Cloudflare Tunnel';
  ssid?: string;
}

interface HostInfoResponse {
  hostName?: string;
  localIp?: string;
  port?: number;
  tunnelUrl?: string;
  pin?: string;
  version?: string;
  buildDate?: string;
  settings?: {
    preset?: ResolutionPreset;
    scale?: number;
    fps?: number;
    quality?: number;
    dirtyFrameSkip?: boolean;
    antiSleep?: boolean;
  };
  clients?: HostInfoClientDTO[];
}

function getPyWebView(): PyWebViewBridge | undefined {
  return (window as unknown as { pywebview?: PyWebViewBridge }).pywebview;
}

const urlParams = new URLSearchParams(window.location.search);
const IS_NATIVE_GLASS = urlParams.get('glass') === '1';
if (IS_NATIVE_GLASS) {
  document.documentElement.classList.add('native-glass-mode');
}
const IS_LOCAL_HOST = (() => {
  const h = window.location.hostname;
  if (urlParams.get('remote') === '1') return false;
  if (urlParams.get('host') === '1') return true;
  return h === '127.0.0.1' || h === 'localhost';
})();

const INITIAL_HOST_CONFIG: HostConfig = {
  hostName: 'AeroCast',
  localIp: window.location.hostname || '127.0.0.1',
  port: Number(window.location.port) || 8765,
  tunnelUrl: '',
  pin: '',
  version: '0.1.7',
  buildDate: '17 Dec 2026',
};

const INITIAL_STREAM_SETTINGS: StreamSettings = {
  preset: 'hd',
  scale: 0.75,
  fps: 30,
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
  const [updateStatus, setUpdateStatus] = useState<'idle' | 'checking' | 'latest' | 'available' | 'updating' | 'error'>('idle');
  const [remoteVer, setRemoteVer] = useState<string>('');
  const [updateError, setUpdateError] = useState<string>('');
  const hostTokenRef = useRef<string>('');
  const lastSnapRef = useRef<{ host: string; settings: string; devices: string }>({
    host: '',
    settings: '',
    devices: '',
  });

  const buildHostHeaders = (extra?: Record<string, string>): Record<string, string> => {
    const h: Record<string, string> = { ...(extra ?? {}) };
    if (hostTokenRef.current) {
      h['X-Host-Token'] = hostTokenRef.current;
    }
    return h;
  };

  useEffect(() => {
    if (!isHost) return;
    let active = true;

    const resolveToken = async () => {
      if (hostTokenRef.current) return;
      try {
        const bridge = getPyWebView();
        if (bridge?.api?.get_host_token) {
          const tok = await bridge.api.get_host_token();
          if (tok) hostTokenRef.current = tok;
        }
      } catch {
        // cookie auth fallback
      }
    };

    const syncHostInfo = async () => {
      await resolveToken();
      try {
        const res = await fetch('/api/host-info', {
          headers: buildHostHeaders(),
          credentials: 'same-origin',
        });
        if (!res.ok || !active) return;
        const data = (await res.json()) as HostInfoResponse;

        setHostConfig((prev) => {
          const next: HostConfig = {
            ...prev,
            hostName: data.hostName || prev.hostName,
            localIp: data.localIp || prev.localIp,
            port: data.port || prev.port,
            tunnelUrl: data.tunnelUrl || prev.tunnelUrl,
            pin: data.pin || prev.pin,
            version: data.version || prev.version,
            buildDate: data.buildDate || prev.buildDate,
          };
          const sig = JSON.stringify(next);
          if (sig === lastSnapRef.current.host) return prev;
          lastSnapRef.current.host = sig;
          return next;
        });

        if (data.settings) {
          const ds = data.settings;
          setStreamSettings((prev) => {
            const next: StreamSettings = {
              ...prev,
              preset: ds.preset || prev.preset,
              scale: ds.scale ?? prev.scale,
              fps: ds.fps ?? prev.fps,
              quality: ds.quality ?? prev.quality,
              dirtyFrameSkip: ds.dirtyFrameSkip ?? prev.dirtyFrameSkip,
              antiSleep: ds.antiSleep ?? prev.antiSleep,
            };
            const sig = JSON.stringify(next);
            if (sig === lastSnapRef.current.settings) return prev;
            lastSnapRef.current.settings = sig;
            return next;
          });
        }

        if (Array.isArray(data.clients)) {
          const mapped: ConnectedDevice[] = data.clients.map((c) => ({
            id: c.id || c.ip,
            device: c.device || 'Perangkat Lain',
            ip: c.ip,
            route: c.route || 'WiFi LAN',
            ssid: c.ssid || 'WiFi',
            connectedAt: 'Aktif',
            latencyMs: 12,
            active: true,
          }));
          const sig = JSON.stringify(mapped);
          if (sig !== lastSnapRef.current.devices) {
            lastSnapRef.current.devices = sig;
            setDevices(mapped);
          }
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
    if (partial.pin) {
      fetch('/api/pin', {
        method: 'POST',
        headers: buildHostHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'same-origin',
        body: JSON.stringify({ pin: partial.pin }),
      }).catch(() => {});
    }
  };

  const handleUpdateSettings = (partial: Partial<StreamSettings>) => {
    setStreamSettings((prev) => {
      const next = { ...prev, ...partial };
      fetch('/api/settings', {
        method: 'POST',
        headers: buildHostHeaders({ 'Content-Type': 'application/json' }),
        credentials: 'same-origin',
        body: JSON.stringify({
          scale: next.scale,
          fps: next.fps,
          quality: next.quality,
          dirtyFrameSkip: next.dirtyFrameSkip,
          antiSleep: next.antiSleep,
        }),
      }).catch(() => {});
      return next;
    });
  };

  const handleDisconnectDevice = (id: string) => {
    setDevices((prev) => prev.filter((d) => d.id !== id));
    fetch(`/api/clients/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: buildHostHeaders(),
      credentials: 'same-origin',
    }).catch(() => {});
  };

  const handleCheckUpdate = async () => {
    setUpdateStatus('checking');
    setUpdateError('');
    try {
      const res = await fetch('/api/check-update', {
        headers: buildHostHeaders(),
        credentials: 'same-origin',
      });
      const data = (await res.json()) as { hasUpdate?: boolean; remoteVersion?: string };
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
    setUpdateError('');
    try {
      const res = await fetch('/api/trigger-update', {
        method: 'POST',
        headers: buildHostHeaders(),
        credentials: 'same-origin',
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { message?: string };
        setUpdateError(errData.message || 'Gagal memverifikasi pembaruan.');
        setUpdateStatus('error');
        window.setTimeout(() => setUpdateStatus('available'), 4000);
      }
    } catch {
      setUpdateError('Gagal mengunduh pembaruan.');
      setUpdateStatus('error');
      window.setTimeout(() => setUpdateStatus('available'), 4000);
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
            {updateStatus === 'error' && updateError && (
              <span className="text-[11px] text-[#F87171] max-w-[180px] truncate" title={updateError}>
                {updateError}
              </span>
            )}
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
                  onClick={() => getPyWebView()?.api?.minimize?.()}
                  className="glass-pill w-8 h-8 rounded-lg inline-flex items-center justify-center cursor-pointer"
                  title="Perkecil"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => getPyWebView()?.api?.close?.()}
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
