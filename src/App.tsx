import { useEffect, useRef, useState } from 'react';
import { RefreshCw, Minus, Square, Copy, X, Sun, Moon } from 'lucide-react';
import {
  ConnectedDevice,
  ConnectionState,
  HostConfig,
  ResolutionPreset,
  ScaleFilter,
  StreamSettings,
  TunnelStatus,
} from './types';
import { RemoteDeskView } from './components/RemoteDeskView';
import { HostConsoleView } from './components/HostConsoleView';

const LOGO_URL = '/logo.png';

interface PyWebViewBridge {
  api?: {
    get_host_token?: () => Promise<string>;
    minimize?: () => void;
    toggle_maximize?: () => Promise<boolean>;
    close?: () => void;
  };
}

interface HostInfoClientDTO {
  id?: string;
  ip: string;
  device?: string;
  route?: 'WiFi LAN' | 'Cloudflare Tunnel';
  ssid?: string;
  latencyMs?: number | null;
}

interface HostInfoResponse {
  hostName?: string;
  localIp?: string;
  port?: number;
  lanScheme?: 'http' | 'https';
  tunnelEnabled?: boolean;
  tunnelStatus?: TunnelStatus;
  tunnelUrl?: string;
  tunnelError?: string;
  pin?: string;
  version?: string;
  buildDate?: string;
  settings?: {
    preset?: ResolutionPreset;
    scale?: number;
    scaleFilter?: ScaleFilter;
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

function resolveInitialTheme(): 'dark' | 'light' {
  try {
    const saved = localStorage.getItem('aerocast_theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage errors
  }
  if (typeof window !== 'undefined' && window.matchMedia) {
    if (window.matchMedia('(prefers-color-scheme: light)').matches) {
      return 'light';
    }
  }
  return 'dark';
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
  lanScheme: window.location.protocol === 'https:' ? 'https' : 'http',
  tunnelEnabled: false,
  tunnelStatus: 'off',
  tunnelUrl: '',
  tunnelError: '',
  pin: '',
  version: '0.2.0',
  buildDate: '-',
};

const INITIAL_STREAM_SETTINGS: StreamSettings = {
  preset: 'hd',
  scale: 0.75,
  scaleFilter: 'nearest',
  fps: 30,
  quality: 55,
  dirtyFrameSkip: true,
  dpiAware: true,
  antiSleep: true,
  audioEnabled: false,
};

export default function App() {
  const isHost = IS_LOCAL_HOST;
  const [theme, setTheme] = useState<'dark' | 'light'>(resolveInitialTheme);
  const [isMaximized, setIsMaximized] = useState<boolean>(false);
  const [tunnelBusy, setTunnelBusy] = useState<boolean>(false);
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

  // Sync theme to document root & browser theme-color meta
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#0E1117' : '#F4F6F9');
    }
  }, [theme]);

  const handleToggleTheme = () => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem('aerocast_theme', next);
      } catch {
        // ignore
      }
      return next;
    });
  };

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
            lanScheme: data.lanScheme || prev.lanScheme,
            tunnelEnabled: data.tunnelEnabled ?? prev.tunnelEnabled,
            tunnelStatus: data.tunnelStatus || prev.tunnelStatus,
            tunnelUrl: data.tunnelUrl ?? '',
            tunnelError: data.tunnelError ?? '',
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
              scaleFilter: ds.scaleFilter || prev.scaleFilter,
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
            ssid: c.ssid || 'Wi-Fi',
            connectedAt: 'Aktif',
            latencyMs: typeof c.latencyMs === 'number' ? c.latencyMs : null,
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

  const handleUpdateHostConfig = async (partial: Partial<HostConfig>): Promise<string | null> => {
    if (partial.pin !== undefined) {
      try {
        const res = await fetch('/api/pin', {
          method: 'POST',
          headers: buildHostHeaders({ 'Content-Type': 'application/json' }),
          credentials: 'same-origin',
          body: JSON.stringify({ pin: partial.pin }),
        });
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { message?: string };
          return err.message || 'Gagal memperbarui PIN.';
        }
        setHostConfig((prev) => ({ ...prev, ...partial }));
        setDevices([]);
        return null;
      } catch {
        return 'Gagal menghubungi server host.';
      }
    }
    setHostConfig((prev) => ({ ...prev, ...partial }));
    return null;
  };

  const handleToggleTunnel = async (enable: boolean) => {
    setTunnelBusy(true);
    try {
      const res = await fetch(enable ? '/api/tunnel/start' : '/api/tunnel/stop', {
        method: 'POST',
        headers: buildHostHeaders(),
        credentials: 'same-origin',
      });
      if (res.ok) {
        const state = (await res.json()) as {
          enabled?: boolean;
          status?: TunnelStatus;
          url?: string;
          error?: string;
        };
        setHostConfig((prev) => ({
          ...prev,
          tunnelEnabled: state.enabled ?? enable,
          tunnelStatus: state.status ?? (enable ? 'starting' : 'off'),
          tunnelUrl: state.url ?? '',
          tunnelError: state.error ?? '',
        }));
      }
    } catch {
      // ignore
    } finally {
      setTunnelBusy(false);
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
          scaleFilter: next.scaleFilter,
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

  const handleToggleMaximize = async () => {
    try {
      const next = await getPyWebView()?.api?.toggle_maximize?.();
      if (typeof next === 'boolean') setIsMaximized(next);
    } catch {
      // ignore
    }
  };

  if (!isHost) {
    return (
      <div className="min-h-dvh ac-stage flex flex-col">
        <RemoteDeskView
          hostConfig={hostConfig}
          streamSettings={streamSettings}
          onUpdateSettings={handleUpdateSettings}
          connectionState={connectionState}
          setConnectionState={setConnectionState}
          liveHostUrl={liveHostUrl}
          setLiveHostUrl={setLiveHostUrl}
          theme={theme}
          onToggleTheme={handleToggleTheme}
        />
      </div>
    );
  }

  return (
    <div
      className={`min-h-dvh h-dvh flex flex-col overflow-hidden ${
        IS_NATIVE_GLASS ? 'ac-stage-native' : 'ac-stage'
      }`}
    >
      {/* Ultra-thin Seamless Custom Titlebar (~38px, Antigravity style) */}
      <header className="h-[38px] shrink-0 border-b border-[var(--ac-border)] flex items-center justify-between select-none">
        <div
          className={`flex items-center gap-2 min-w-0 flex-1 h-full pl-3 pr-2 ${
            IS_NATIVE_GLASS ? 'pywebview-drag-region' : ''
          }`}
        >
          {!logoErr ? (
            <img
              src={LOGO_URL}
              alt="AeroCast"
              onError={() => setLogoErr(true)}
              className="w-[18px] h-[18px] rounded-full shrink-0"
            />
          ) : (
            <span className="w-[18px] h-[18px] rounded-full bg-[var(--ac-accent-soft)] text-[var(--ac-accent)] inline-flex items-center justify-center text-[9px] font-bold shrink-0">
              AC
            </span>
          )}
          <span className="text-xs font-semibold tracking-tight text-[var(--ac-text)] truncate">
            AeroCast
          </span>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--ac-text-muted)] shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            {hostConfig.tunnelEnabled && hostConfig.tunnelUrl ? 'Tunnel' : 'LAN'}
          </span>
        </div>

        <div className="flex items-center h-full shrink-0">
          {updateStatus === 'error' && updateError && (
            <span
              className="text-[11px] text-red-500 max-w-[160px] truncate mr-2"
              title={updateError}
            >
              {updateError}
            </span>
          )}

          {updateStatus === 'available' ? (
            <button
              type="button"
              onClick={handleInstallUpdate}
              className="ac-btn-primary h-6 px-2.5 mr-1.5 rounded-md text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              Update v{remoteVer}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleCheckUpdate}
              disabled={updateStatus === 'checking' || updateStatus === 'updating'}
              className="ac-titlebar-btn h-7 px-2 mr-0.5 rounded-md text-[11px] font-mono tabular-nums inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              title="Periksa pembaruan AeroCast"
            >
              <RefreshCw
                className={`w-3 h-3 ${
                  updateStatus === 'checking' || updateStatus === 'updating' ? 'animate-spin' : ''
                }`}
              />
              {updateStatus === 'checking'
                ? 'Mengecek...'
                : updateStatus === 'updating'
                ? 'Memasang...'
                : updateStatus === 'latest'
                ? `Terbaru · v${hostConfig.version}`
                : `v${hostConfig.version}`}
            </button>
          )}

          <button
            type="button"
            onClick={handleToggleTheme}
            className="ac-titlebar-btn w-8 h-7 mr-1 rounded-md inline-flex items-center justify-center cursor-pointer"
            title={theme === 'dark' ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Gelap'}
          >
            {theme === 'dark' ? (
              <Sun className="w-3.5 h-3.5" />
            ) : (
              <Moon className="w-3.5 h-3.5" />
            )}
          </button>

          {IS_NATIVE_GLASS && (
            <div className="flex items-center h-full border-l border-[var(--ac-border)]">
              <button
                type="button"
                onClick={() => getPyWebView()?.api?.minimize?.()}
                className="ac-titlebar-btn w-10 h-full inline-flex items-center justify-center cursor-pointer"
                title="Perkecil"
                aria-label="Perkecil"
              >
                <Minus className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={handleToggleMaximize}
                className="ac-titlebar-btn w-10 h-full inline-flex items-center justify-center cursor-pointer"
                title={isMaximized ? 'Pulihkan ukuran' : 'Perbesar'}
                aria-label={isMaximized ? 'Pulihkan ukuran' : 'Perbesar'}
              >
                {isMaximized ? (
                  <Copy className="w-3 h-3" strokeWidth={1.75} />
                ) : (
                  <Square className="w-3 h-3" strokeWidth={1.75} />
                )}
              </button>
              <button
                type="button"
                onClick={() => getPyWebView()?.api?.close?.()}
                className="ac-titlebar-btn ac-titlebar-close w-10 h-full inline-flex items-center justify-center cursor-pointer"
                title="Tutup"
                aria-label="Tutup"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Main Content Area (Responsive & Scrollable when resized small) */}
      <main className="flex-1 overflow-y-auto p-3.5 flex items-start sm:items-center justify-center">
        <div className="w-full max-w-[800px]">
          <HostConsoleView
            hostConfig={hostConfig}
            onUpdateHostConfig={handleUpdateHostConfig}
            onToggleTunnel={handleToggleTunnel}
            tunnelBusy={tunnelBusy}
            streamSettings={streamSettings}
            onUpdateSettings={handleUpdateSettings}
            devices={devices}
            onDisconnectDevice={handleDisconnectDevice}
          />
        </div>
      </main>
    </div>
  );
}
