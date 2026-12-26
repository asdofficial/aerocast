import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  ConnectionState,
  HostConfig,
  MonitorIndex,
  MonitorInfo,
  RESOLUTION_MAP,
  ResolutionPreset,
  ScaleFilter,
  StreamSettings,
} from '../types';
import { RemoteAuthGate } from './remote/RemoteAuthGate';
import { RemoteTopBar } from './remote/RemoteTopBar';
import { RemoteBottomDock } from './remote/RemoteBottomDock';
import { RemoteSheets } from './remote/RemoteSheets';
import { RemoteGamepad } from './remote/RemoteGamepad';
import { GestureGuideOverlay } from './remote/GestureGuideOverlay';

interface RemoteDeskViewProps {
  hostConfig: HostConfig;
  streamSettings: StreamSettings;
  onUpdateSettings: (partial: Partial<StreamSettings>) => void;
  connectionState: ConnectionState;
  setConnectionState: (state: ConnectionState) => void;
  liveHostUrl: string;
  setLiveHostUrl: (url: string) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}

const LOGO_URL = '/logo.png';
const GESTURE_GUIDE_KEY = 'aerocast_gesture_guide_v1';

export const RemoteDeskView: React.FC<RemoteDeskViewProps> = ({
  hostConfig,
  streamSettings,
  onUpdateSettings,
  connectionState,
  setConnectionState,
  liveHostUrl,
  setLiveHostUrl,
  theme,
  onToggleTheme,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);

  // WebSocket refs (PIN hanya di memori sesi — tidak pernah disimpan plaintext di localStorage)
  const streamWsRef = useRef<WebSocket | null>(null);
  const controlWsRef = useRef<WebSocket | null>(null);
  const audioWsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const isDecodingRef = useRef<boolean>(false);
  const latestBlobRef = useRef<Blob | null>(null);
  const sessionTokenRef = useRef<string>('');
  const manualCloseRef = useRef<boolean>(false);
  const authedRef = useRef<boolean>(false);
  const reconnTimerRef = useRef<number>(0);
  const reconnAttemptRef = useRef<number>(0);
  const lastTargetRef = useRef<string>('');
  const lastPinRef = useRef<string>('');
  const lastActivityTsRef = useRef<number>(0);
  const wakeProbeTimerRef = useRef<number>(0);
  const lastRttRef = useRef<number | null>(null);

  // Auth inputs
  const [pinInput, setPinInput] = useState<string>(hostConfig.pin);
  const [authError, setAuthError] = useState<string>('');
  const [showAdvancedUrl, setShowAdvancedUrl] = useState<boolean>(false);

  // Remote viewport state — jujur null sampai pengukuran nyata masuk
  const [monitors, setMonitors] = useState<MonitorInfo[]>([
    { index: 1, name: 'Layar 1', w: 1920, h: 1080 },
    { index: 0, name: 'Gabungan', w: 1920, h: 1080 },
  ]);
  const [monitorIdx, setMonitorIdx] = useState<MonitorIndex>(1);
  const [zoomScale, setZoomScale] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [chromeVisible, setChromeVisible] = useState<boolean>(true);
  const [activeSheet, setActiveSheet] = useState<'none' | 'keyboard' | 'stream'>('none');
  const [gamepadActive, setGamepadActive] = useState<boolean>(false);
  const [quickText, setQuickText] = useState<string>('');
  const [rttMs, setRttMs] = useState<number | null>(null);
  const [measuredFps, setMeasuredFps] = useState<number | null>(null);
  const [audioStatus, setAudioStatus] = useState<string>('Nonaktif');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [showGestureGuide, setShowGestureGuide] = useState<boolean>(false);

  const cursorRef = useRef<{ x: number; y: number }>({ x: 0.48, y: 0.46 });

  const touchStateRef = useRef({
    pinching: false,
    initialDist: 0,
    initialScale: 1,
    startTime: 0,
    moved: false,
    startClientX: 0,
    startClientY: 0,
    startPanX: 0,
    startPanY: 0,
  });

  const [leftKnob, setLeftKnob] = useState({ x: 0, y: 0 });
  const [rightKnob, setRightKnob] = useState({ x: 0, y: 0 });
  const stickDeltaRef = useRef({ lx: 0, ly: 0, ry: 0 });

  // Hapus sisa PIN plaintext legacy dari localStorage bila masih ada
  useEffect(() => {
    try {
      localStorage.removeItem('remote_pin');
    } catch {
      // ignore
    }
  }, []);

  // Tampilkan panduan gestur 1 kali di perangkat sentuh saat pertama kali terhubung
  useEffect(() => {
    if (connectionState !== 'connected') return;
    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    if (!isTouch) return;
    try {
      if (!localStorage.getItem(GESTURE_GUIDE_KEY)) {
        setShowGestureGuide(true);
      }
    } catch {
      // ignore
    }
  }, [connectionState]);

  const dismissGestureGuide = () => {
    setShowGestureGuide(false);
    try {
      localStorage.setItem(GESTURE_GUIDE_KEY, '1');
    } catch {
      // ignore
    }
  };

  const sendControl = useCallback((payload: Record<string, unknown>) => {
    const ws = controlWsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  const cleanupSockets = useCallback(() => {
    manualCloseRef.current = true;
    latestBlobRef.current = null;
    if (reconnTimerRef.current) {
      window.clearTimeout(reconnTimerRef.current);
      reconnTimerRef.current = 0;
    }
    if (wakeProbeTimerRef.current) {
      window.clearTimeout(wakeProbeTimerRef.current);
      wakeProbeTimerRef.current = 0;
    }
    if (streamWsRef.current) {
      streamWsRef.current.onclose = null;
      streamWsRef.current.close();
      streamWsRef.current = null;
    }
    if (controlWsRef.current) {
      controlWsRef.current.onclose = null;
      controlWsRef.current.close();
      controlWsRef.current = null;
    }
    if (audioWsRef.current) {
      try {
        audioWsRef.current.send('stop');
        audioWsRef.current.close();
      } catch {
        // ignore
      }
      audioWsRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        audioCtxRef.current.close();
      } catch {
        // ignore
      }
      audioCtxRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => cleanupSockets();
  }, [cleanupSockets]);

  const tryTunnelFailover = useCallback((): boolean => {
    if (window.location.protocol === 'http:') {
      const savedTunnel = localStorage.getItem('aerocast_tunnel_url');
      if (savedTunnel && savedTunnel.startsWith('https://') && !sessionStorage.getItem('ac_redir')) {
        sessionStorage.setItem('ac_redir', '1');
        window.location.href = savedTunnel;
        return true;
      }
    }
    return false;
  }, []);

  const connectLiveHostRef = useRef<(targetUrl: string, pin: string, isAutoRetry?: boolean) => void>(() => {});

  const scheduleReconnect = useCallback(
    (targetUrl: string, pin: string, immediate = false) => {
      if (manualCloseRef.current || !targetUrl || !pin) return;
      if (reconnTimerRef.current) {
        window.clearTimeout(reconnTimerRef.current);
        reconnTimerRef.current = 0;
      }
      const delay = immediate
        ? 200
        : Math.min(8000, Math.round(1500 * Math.pow(1.5, reconnAttemptRef.current)));
      reconnAttemptRef.current += 1;
      setConnectionState('reconnecting');
      setAuthError('Menyambung ulang otomatis...');
      reconnTimerRef.current = window.setTimeout(() => {
        reconnTimerRef.current = 0;
        connectLiveHostRef.current(targetUrl, pin, true);
      }, delay);
    },
    [setConnectionState]
  );

  const connectLiveHost = useCallback(
    (targetUrl: string, pin: string, isAutoRetry = false) => {
      cleanupSockets();
      manualCloseRef.current = false;
      lastTargetRef.current = targetUrl;
      lastPinRef.current = pin;
      if (!isAutoRetry) {
        reconnAttemptRef.current = 0;
      }
      setAuthError(isAutoRetry ? 'Menyambung ulang otomatis...' : '');
      setConnectionState(isAutoRetry ? 'reconnecting' : 'connecting');

      let parsed: URL;
      try {
        const normalized = /^https?:\/\//i.test(targetUrl) ? targetUrl : `http://${targetUrl}`;
        parsed = new URL(normalized);
      } catch {
        setAuthError('Format alamat host tidak valid.');
        setConnectionState('locked');
        return;
      }

      const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      const baseWs = `${wsProto}//${parsed.host}`;

      // Autentikasi stream via first-frame JSON (tanpa ?token= di URL)
      const openStreamSocket = (token: string) => {
        const sWs = new WebSocket(`${baseWs}/ws/stream`);
        sWs.binaryType = 'blob';
        streamWsRef.current = sWs;

        let frameCounter = 0;
        let lastFpsTs = performance.now();

        sWs.onopen = () => {
          sWs.send(JSON.stringify({ type: 'auth_token', token }));
        };

        sWs.onclose = () => {
          if (
            !manualCloseRef.current &&
            controlWsRef.current &&
            controlWsRef.current.readyState === WebSocket.OPEN &&
            sessionTokenRef.current
          ) {
            window.setTimeout(() => openStreamSocket(sessionTokenRef.current), 1500);
          }
        };

        sWs.onmessage = async (event) => {
          if (!(event.data instanceof Blob)) return;
          lastActivityTsRef.current = performance.now();
          latestBlobRef.current = event.data;
          if (isDecodingRef.current) return;
          isDecodingRef.current = true;
          try {
            while (latestBlobRef.current) {
              const blob = latestBlobRef.current;
              latestBlobRef.current = null;
              const bmp = await createImageBitmap(blob);
              const canvas = canvasRef.current;
              if (canvas) {
                if (canvas.width !== bmp.width || canvas.height !== bmp.height) {
                  canvas.width = bmp.width;
                  canvas.height = bmp.height;
                  canvasCtxRef.current = canvas.getContext('2d', { alpha: false });
                }
                const ctx = canvasCtxRef.current ?? canvas.getContext('2d', { alpha: false });
                if (ctx) {
                  canvasCtxRef.current = ctx;
                  ctx.drawImage(bmp, 0, 0);
                }
              }
              bmp.close();
              frameCounter += 1;
              const now = performance.now();
              if (now - lastFpsTs >= 1000) {
                setMeasuredFps(frameCounter);
                frameCounter = 0;
                lastFpsTs = now;
              }
            }
          } catch {
            // ignore corrupted partial frame
          } finally {
            isDecodingRef.current = false;
          }
        };
      };

      const cWs = new WebSocket(`${baseWs}/ws/control`);
      controlWsRef.current = cWs;

      const failTimeout = window.setTimeout(() => {
        if (cWs.readyState !== WebSocket.OPEN) {
          if (tryTunnelFailover()) return;
          if (authedRef.current || isAutoRetry) {
            try {
              cWs.onclose = null;
              cWs.onerror = null;
              cWs.close();
            } catch {
              // ignore
            }
            scheduleReconnect(targetUrl, pin);
            return;
          }
          setAuthError('Tidak dapat menjangkau laptop host. Pastikan AeroCast aktif.');
          setConnectionState('locked');
          cleanupSockets();
        }
      }, 5000);

      cWs.onopen = () => {
        window.clearTimeout(failTimeout);
        cWs.send(JSON.stringify({ type: 'auth', pin }));
      };

      cWs.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.status === 'auth_ok') {
            sessionTokenRef.current = data.token || '';
            if (data.tunnel_url) {
              localStorage.setItem('aerocast_tunnel_url', data.tunnel_url);
            }
            if (Array.isArray(data.monitors) && data.monitors.length > 0) {
              setMonitors(data.monitors as MonitorInfo[]);
            }
            if (data.settings) {
              const next: Partial<StreamSettings> = {};
              if (typeof data.settings.fps === 'number') next.fps = data.settings.fps;
              if (typeof data.settings.scale === 'number') next.scale = data.settings.scale;
              if (data.settings.scaleFilter) next.scaleFilter = data.settings.scaleFilter as ScaleFilter;
              if (data.settings.preset) next.preset = data.settings.preset as ResolutionPreset;
              if (Object.keys(next).length > 0) onUpdateSettings(next);
            }
            sessionStorage.removeItem('ac_redir');
            authedRef.current = true;
            reconnAttemptRef.current = 0;
            lastActivityTsRef.current = performance.now();
            setRttMs(null);
            setMeasuredFps(null);
            setConnectionState('connected');
            setAuthError('');
            cWs.send(JSON.stringify({ type: 'set_device', device: navigator.platform || 'Web Console' }));
            cWs.send(JSON.stringify({ type: 'ping', ts: performance.now() }));
            openStreamSocket(sessionTokenRef.current);
          } else if (data.status === 'auth_fail') {
            authedRef.current = false;
            lastPinRef.current = '';
            setAuthError('PIN ditolak oleh host.');
            setConnectionState('locked');
            cleanupSockets();
          } else if (data.status === 'auth_locked') {
            authedRef.current = false;
            setAuthError(data.message || 'Terlalu banyak percobaan PIN. Coba lagi nanti.');
            setConnectionState('locked');
            cleanupSockets();
          } else if (data.type === 'pong' && data.ts) {
            lastActivityTsRef.current = performance.now();
            const measured = Math.max(1, Math.round(performance.now() - data.ts));
            lastRttRef.current = measured;
            setRttMs(measured);
          }
        } catch {
          // ignore
        }
      };

      cWs.onerror = () => {
        window.clearTimeout(failTimeout);
        if (tryTunnelFailover()) return;
        if (authedRef.current || isAutoRetry) {
          scheduleReconnect(targetUrl, pin);
          return;
        }
        setAuthError('Koneksi gagal. Cek jaringan atau status AeroCast di laptop.');
        setConnectionState('locked');
      };

      cWs.onclose = (ev) => {
        window.clearTimeout(failTimeout);
        if (ev.code === 4001) {
          authedRef.current = false;
          lastPinRef.current = '';
          setAuthError('Sesi diputus oleh host.');
          setConnectionState('locked');
          cleanupSockets();
        } else if (ev.code === 4003) {
          authedRef.current = false;
          setAuthError('Koneksi ditolak oleh host.');
          setConnectionState('locked');
          cleanupSockets();
        } else if (!manualCloseRef.current && (authedRef.current || isAutoRetry)) {
          scheduleReconnect(targetUrl, pin);
        }
      };
    },
    [cleanupSockets, onUpdateSettings, scheduleReconnect, setConnectionState, tryTunnelFailover]
  );

  useEffect(() => {
    connectLiveHostRef.current = connectLiveHost;
  }, [connectLiveHost]);

  // Auto-reconnect saat HP bangun dari sleep (menggunakan PIN yang ada di memori sesi)
  useEffect(() => {
    const handleWakeOrOnline = () => {
      if (document.visibilityState === 'hidden') return;
      const target = lastTargetRef.current || liveHostUrl || window.location.origin;
      const pin = lastPinRef.current;
      if (!pin || (!authedRef.current && connectionState !== 'reconnecting')) return;

      const cOpen = controlWsRef.current?.readyState === WebSocket.OPEN;
      const sOpen = streamWsRef.current?.readyState === WebSocket.OPEN;
      if (!cOpen || !sOpen) {
        reconnAttemptRef.current = 0;
        connectLiveHostRef.current(target, pin, true);
        return;
      }

      const probeStart = performance.now();
      try {
        controlWsRef.current?.send(JSON.stringify({ type: 'ping', ts: probeStart }));
      } catch {
        reconnAttemptRef.current = 0;
        connectLiveHostRef.current(target, pin, true);
        return;
      }

      if (wakeProbeTimerRef.current) window.clearTimeout(wakeProbeTimerRef.current);
      wakeProbeTimerRef.current = window.setTimeout(() => {
        if (lastActivityTsRef.current < probeStart) {
          reconnAttemptRef.current = 0;
          connectLiveHostRef.current(target, pin, true);
        }
      }, 3000);
    };

    document.addEventListener('visibilitychange', handleWakeOrOnline);
    window.addEventListener('online', handleWakeOrOnline);
    window.addEventListener('pageshow', handleWakeOrOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleWakeOrOnline);
      window.removeEventListener('online', handleWakeOrOnline);
      window.removeEventListener('pageshow', handleWakeOrOnline);
    };
  }, [connectionState, liveHostUrl]);

  // Live ping loop (ikut kirim RTT aktual ke host agar daftar perangkat jujur)
  useEffect(() => {
    if (connectionState !== 'connected') return;
    const id = window.setInterval(() => {
      const ws = controlWsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'ping',
            ts: performance.now(),
            lastRttMs: lastRttRef.current,
          })
        );
      }
    }, 2200);
    return () => window.clearInterval(id);
  }, [connectionState]);

  // Analog gamepad continuous loop
  useEffect(() => {
    if (!gamepadActive || connectionState !== 'connected') return;
    const id = window.setInterval(() => {
      const { lx, ly, ry } = stickDeltaRef.current;
      if (Math.hypot(lx, ly) > 0.08) {
        const nextX = Math.max(0, Math.min(1, cursorRef.current.x + lx * 0.012));
        const nextY = Math.max(0, Math.min(1, cursorRef.current.y + ly * 0.012));
        cursorRef.current = { x: nextX, y: nextY };
        sendControl({ type: 'mouse_move', x: nextX, y: nextY });
      }
      if (Math.abs(ry) > 0.12) {
        sendControl({ type: 'mouse_scroll', delta: -ry * 160 });
      }
    }, 28);
    return () => window.clearInterval(id);
  }, [gamepadActive, connectionState, sendControl]);

  // Full keyboard forwarding when connected
  useEffect(() => {
    if (connectionState !== 'connected') return;
    const specialMap: Record<string, string> = {
      Enter: 'enter',
      Backspace: 'backspace',
      Tab: 'tab',
      Escape: 'esc',
      ' ': 'space',
      ArrowUp: 'up',
      ArrowDown: 'down',
      ArrowLeft: 'left',
      ArrowRight: 'right',
      Delete: 'delete',
      Home: 'home',
      End: 'end',
      PageUp: 'pageup',
      PageDown: 'pagedown',
      F1: 'f1',
      F2: 'f2',
      F3: 'f3',
      F4: 'f4',
      F5: 'f5',
      F6: 'f6',
      F7: 'f7',
      F8: 'f8',
      F9: 'f9',
      F10: 'f10',
      F11: 'f11',
      F12: 'f12',
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
      e.preventDefault();
      if (e.ctrlKey || e.altKey) {
        const mods: string[] = [];
        if (e.ctrlKey) mods.push('ctrl');
        if (e.altKey) mods.push('alt');
        if (e.shiftKey) mods.push('shift');
        sendControl({ type: 'key_combo', mods, key: specialMap[e.key] || e.key.toLowerCase() });
      } else if (specialMap[e.key]) {
        sendControl({ type: 'key_press', key: specialMap[e.key] });
      } else if (e.key.length === 1) {
        sendControl({ type: 'type_text', text: e.key });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [connectionState, sendControl]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      viewportRef.current?.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  const getNormalizedCoords = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0.5, y: 0.5 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  const resetZoom = () => {
    setZoomScale(1);
    setPan({ x: 0, y: 0 });
  };

  const handleSwitchMonitor = (idx: MonitorIndex) => {
    setMonitorIdx(idx);
    resetZoom();
    sendControl({ type: 'select_monitor', index: idx });
  };

  const handleResolutionSelect = (preset: ResolutionPreset) => {
    onUpdateSettings({ preset, scale: RESOLUTION_MAP[preset].scale });
    sendControl({ type: 'set_resolution', preset });
  };

  const handleFpsSelect = (fps: number) => {
    onUpdateSettings({ fps });
    sendControl({ type: 'set_fps', fps });
  };

  const handleScaleFilterSelect = (scaleFilter: ScaleFilter) => {
    onUpdateSettings({ scaleFilter });
    sendControl({ type: 'set_scale_filter', scaleFilter });
  };

  // WASAPI audio streaming dengan first-frame auth & clamp drift buffer (<= 250 ms)
  const handleToggleAudio = async (enabled: boolean) => {
    onUpdateSettings({ audioEnabled: enabled });
    if (!enabled) {
      if (audioWsRef.current) {
        try {
          audioWsRef.current.send('stop');
          audioWsRef.current.close();
        } catch {
          // ignore
        }
        audioWsRef.current = null;
      }
      if (audioCtxRef.current) {
        try {
          await audioCtxRef.current.close();
        } catch {
          // ignore
        }
        audioCtxRef.current = null;
      }
      setAudioStatus('Nonaktif');
      return;
    }

    try {
      const parsed = new URL(/^https?:\/\//i.test(liveHostUrl) ? liveHostUrl : `http://${liveHostUrl}`);
      const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      const AudioCtor =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtor();
      await ctx.resume();
      audioCtxRef.current = ctx;
      let nextSchedule = ctx.currentTime + 0.06;
      let streamRate = 48000;
      let streamChannels = 2;

      const ws = new WebSocket(`${wsProto}//${parsed.host}/ws/audio`);
      ws.binaryType = 'arraybuffer';
      audioWsRef.current = ws;
      setAudioStatus('Menghubungkan audio...');

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'auth_token', token: sessionTokenRef.current }));
      };

      ws.onerror = () => {
        setAudioStatus('Koneksi audio gagal');
        onUpdateSettings({ audioEnabled: false });
      };

      ws.onclose = () => {
        if (audioWsRef.current === ws) {
          audioWsRef.current = null;
          setAudioStatus('Nonaktif');
        }
      };

      ws.onmessage = (ev) => {
        if (typeof ev.data === 'string') {
          const msg = JSON.parse(ev.data) as {
            type?: string;
            sample_rate?: number;
            channels?: number;
            backend?: string;
            message?: string;
          };
          if (msg.type === 'audio_init') {
            streamRate = msg.sample_rate || 48000;
            streamChannels = Math.max(1, Math.min(2, msg.channels || 2));
            const label = msg.backend === 'wasapi-loopback' ? 'WASAPI' : 'Loopback';
            setAudioStatus(`Aktif (${label}) · ${streamRate} Hz ${streamChannels}ch`);
          } else if (msg.type === 'audio_error') {
            setAudioStatus(`Error: ${msg.message || 'Audio tidak tersedia'}`);
            onUpdateSettings({ audioEnabled: false });
          }
          return;
        }
        const pcm = new Int16Array(ev.data as ArrayBuffer);
        const frames = Math.floor(pcm.length / streamChannels);
        if (frames <= 0) return;
        const buffer = ctx.createBuffer(streamChannels, frames, streamRate);
        for (let ch = 0; ch < streamChannels; ch++) {
          const chData = buffer.getChannelData(ch);
          for (let i = 0; i < frames; i++) {
            chData[i] = pcm[i * streamChannels + ch] / 32768;
          }
        }
        const now = ctx.currentTime;
        // Clamp drift audio agar tetap sinkron (jika terlalu tertinggal atau terlalu menumpuk > 250 ms)
        if (nextSchedule < now || nextSchedule - now > 0.25) {
          nextSchedule = now + 0.05;
        }
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(ctx.destination);
        src.start(nextSchedule);
        nextSchedule += buffer.duration;
      };
    } catch {
      setAudioStatus('Koneksi audio gagal');
      onUpdateSettings({ audioEnabled: false });
    }
  };

  const handleAuthSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = pinInput.trim();
    if (cleaned.length < 6) {
      setAuthError('Masukkan PIN minimal 6 digit yang tampil di layar laptop.');
      return;
    }
    connectLiveHost(liveHostUrl || window.location.origin, cleaned);
  };

  // Mouse handlers on viewport
  const lastMoveTsRef = useRef<number>(0);
  const handleViewportMouseMove = (e: React.MouseEvent) => {
    if (connectionState !== 'connected') return;
    if ((e.target as HTMLElement).closest('[data-ui-chrome="true"]')) return;
    const now = performance.now();
    if (now - lastMoveTsRef.current < 16) return;
    lastMoveTsRef.current = now;
    const coords = getNormalizedCoords(e.clientX, e.clientY);
    sendControl({ type: 'mouse_move', x: coords.x, y: coords.y });
  };

  const handleViewportMouseDown = (e: React.MouseEvent) => {
    if (connectionState !== 'connected') return;
    if ((e.target as HTMLElement).closest('[data-ui-chrome="true"]')) return;
    e.preventDefault();
    const coords = getNormalizedCoords(e.clientX, e.clientY);
    sendControl({ type: 'mouse_move', x: coords.x, y: coords.y });
    const btnMap: Record<number, string> = { 0: 'left', 1: 'middle', 2: 'right' };
    sendControl({ type: 'mouse_down', button: btnMap[e.button] || 'left' });
  };

  const handleViewportMouseUp = (e: React.MouseEvent) => {
    if (connectionState !== 'connected') return;
    if ((e.target as HTMLElement).closest('[data-ui-chrome="true"]')) return;
    const btnMap: Record<number, string> = { 0: 'left', 1: 'middle', 2: 'right' };
    sendControl({ type: 'mouse_up', button: btnMap[e.button] || 'left' });
  };

  const handleViewportWheel = (e: React.WheelEvent) => {
    if (connectionState !== 'connected') return;
    if ((e.target as HTMLElement).closest('[data-ui-chrome="true"]')) return;
    if (e.ctrlKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 0.87;
      setZoomScale((prev) => Math.max(1, Math.min(5, Number((prev * factor).toFixed(2)))));
    } else {
      sendControl({ type: 'mouse_scroll', delta: e.deltaY < 0 ? 120 : -120 });
    }
  };

  // Touch handlers
  const handleTouchStart = (e: React.TouchEvent) => {
    if (connectionState !== 'connected') return;
    if ((e.target as HTMLElement).closest('[data-ui-chrome="true"]')) return;
    const ts = touchStateRef.current;
    if (e.touches.length === 2) {
      ts.pinching = true;
      ts.initialDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      ts.initialScale = zoomScale;
    } else if (e.touches.length === 1) {
      ts.pinching = false;
      ts.startTime = Date.now();
      ts.moved = false;
      ts.startClientX = e.touches[0].clientX;
      ts.startClientY = e.touches[0].clientY;
      ts.startPanX = pan.x;
      ts.startPanY = pan.y;
      const coords = getNormalizedCoords(e.touches[0].clientX, e.touches[0].clientY);
      sendControl({ type: 'mouse_move', x: coords.x, y: coords.y });
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (connectionState !== 'connected') return;
    if ((e.target as HTMLElement).closest('[data-ui-chrome="true"]')) return;
    const ts = touchStateRef.current;
    if (e.touches.length === 2 && ts.initialDist > 0) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      setZoomScale(Math.max(1, Math.min(5, ts.initialScale * (dist / ts.initialDist))));
    } else if (e.touches.length === 1) {
      ts.moved = true;
      if (zoomScale > 1.05) {
        setPan({
          x: ts.startPanX + (e.touches[0].clientX - ts.startClientX),
          y: ts.startPanY + (e.touches[0].clientY - ts.startClientY),
        });
      } else {
        const coords = getNormalizedCoords(e.touches[0].clientX, e.touches[0].clientY);
        sendControl({ type: 'mouse_move', x: coords.x, y: coords.y });
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (connectionState !== 'connected') return;
    if ((e.target as HTMLElement).closest('[data-ui-chrome="true"]')) return;
    const ts = touchStateRef.current;
    if (e.touches.length === 0 && !ts.moved && Date.now() - ts.startTime < 280) {
      sendControl({ type: 'mouse_click', button: 'left' });
    }
  };

  // Scroll rail handlers
  const scrollRailYRef = useRef<number | null>(null);
  const handleScrollRailPointerDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    scrollRailYRef.current = e.clientY;
  };
  const handleScrollRailPointerMove = (e: React.PointerEvent) => {
    if (scrollRailYRef.current === null) return;
    const dy = scrollRailYRef.current - e.clientY;
    if (Math.abs(dy) > 6) {
      sendControl({ type: 'mouse_scroll', delta: dy > 0 ? 120 : -120 });
      scrollRailYRef.current = e.clientY;
    }
  };
  const handleScrollRailPointerUp = () => {
    scrollRailYRef.current = null;
  };

  const makeStickHandlers = (side: 'left' | 'right') => {
    const MAX_R = 42;
    const updateFromPointer = (e: React.PointerEvent<HTMLDivElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const dist = Math.hypot(dx, dy);
      const clamped = Math.min(dist, MAX_R);
      const angle = Math.atan2(dy, dx);
      const kx = Math.cos(angle) * clamped;
      const ky = Math.sin(angle) * clamped;
      if (side === 'left') {
        setLeftKnob({ x: kx, y: ky });
        stickDeltaRef.current.lx = kx / MAX_R;
        stickDeltaRef.current.ly = ky / MAX_R;
      } else {
        setRightKnob({ x: kx, y: ky });
        stickDeltaRef.current.ry = ky / MAX_R;
      }
    };

    return {
      onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        updateFromPointer(e);
      },
      onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.buttons === 0 && e.pointerType === 'mouse') return;
        e.stopPropagation();
        updateFromPointer(e);
      },
      onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
        e.stopPropagation();
        if (side === 'left') {
          setLeftKnob({ x: 0, y: 0 });
          stickDeltaRef.current.lx = 0;
          stickDeltaRef.current.ly = 0;
        } else {
          setRightKnob({ x: 0, y: 0 });
          stickDeltaRef.current.ry = 0;
        }
      },
    };
  };

  const handleSendQuickText = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!quickText.trim()) return;
    sendControl({ type: 'type_text', text: quickText });
    setQuickText('');
  };

  return (
    <div
      ref={viewportRef}
      onMouseMove={handleViewportMouseMove}
      onMouseDown={handleViewportMouseDown}
      onMouseUp={handleViewportMouseUp}
      onContextMenu={(e) => e.preventDefault()}
      onWheel={handleViewportWheel}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="relative w-full h-dvh bg-[#090B0F] overflow-hidden select-none touch-none flex items-center justify-center"
    >
      {connectionState !== 'connected' && (
        <RemoteAuthGate
          logoUrl={LOGO_URL}
          connectionState={connectionState}
          pinInput={pinInput}
          setPinInput={setPinInput}
          liveHostUrl={liveHostUrl}
          setLiveHostUrl={setLiveHostUrl}
          showAdvancedUrl={showAdvancedUrl}
          setShowAdvancedUrl={setShowAdvancedUrl}
          authError={authError}
          onSubmit={handleAuthSubmit}
          onRetryNow={() => {
            const target = lastTargetRef.current || liveHostUrl || window.location.origin;
            const pin = lastPinRef.current || pinInput;
            reconnAttemptRef.current = 0;
            connectLiveHost(target, pin, true);
          }}
          onCancelReconnect={() => {
            authedRef.current = false;
            lastPinRef.current = '';
            cleanupSockets();
            setAuthError('');
            setConnectionState('locked');
          }}
          theme={theme}
          onToggleTheme={onToggleTheme}
        />
      )}

      <RemoteTopBar
        chromeVisible={chromeVisible}
        monitors={monitors}
        monitorIdx={monitorIdx}
        onSwitchMonitor={handleSwitchMonitor}
        measuredFps={measuredFps}
        rttMs={rttMs}
        scale={streamSettings.scale}
        zoomScale={zoomScale}
        onResetZoom={resetZoom}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreen}
      />

      {/* Main Zoomable / Pannable Canvas Surface */}
      <div
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoomScale})`,
        }}
        className="will-change-transform flex items-center justify-center w-full h-full p-0 sm:p-3"
      >
        <canvas
          ref={canvasRef}
          className="max-w-full max-h-full w-auto h-auto sm:rounded-lg sm:border sm:border-white/[0.08] shadow-2xl cursor-crosshair bg-[#0D1015]"
        />
      </div>

      {gamepadActive && (
        <RemoteGamepad
          leftKnob={leftKnob}
          rightKnob={rightKnob}
          leftHandlers={makeStickHandlers('left')}
          rightHandlers={makeStickHandlers('right')}
          onMouseDown={(button) => sendControl({ type: 'mouse_down', button })}
          onMouseUp={(button) => sendControl({ type: 'mouse_up', button })}
          onMiddleClick={() => sendControl({ type: 'mouse_click', button: 'middle' })}
        />
      )}

      <RemoteBottomDock
        chromeVisible={chromeVisible}
        setChromeVisible={setChromeVisible}
        activeSheet={activeSheet}
        setActiveSheet={setActiveSheet}
        gamepadActive={gamepadActive}
        setGamepadActive={setGamepadActive}
        onLeftClick={() => sendControl({ type: 'mouse_click', button: 'left' })}
        onRightClick={() => sendControl({ type: 'mouse_click', button: 'right' })}
        onZoomIn={() => setZoomScale((z) => Math.min(5, Number((z + 0.25).toFixed(2))))}
        onZoomOut={() => setZoomScale((z) => Math.max(1, Number((z - 0.25).toFixed(2))))}
        onScrollRailPointerDown={handleScrollRailPointerDown}
        onScrollRailPointerMove={handleScrollRailPointerMove}
        onScrollRailPointerUp={handleScrollRailPointerUp}
      />

      <RemoteSheets
        activeSheet={activeSheet}
        onClose={() => setActiveSheet('none')}
        quickText={quickText}
        setQuickText={setQuickText}
        onSendQuickText={handleSendQuickText}
        onKeyPress={(key) => sendControl({ type: 'key_press', key })}
        streamSettings={streamSettings}
        onResolutionSelect={handleResolutionSelect}
        onFpsSelect={handleFpsSelect}
        onScaleFilterSelect={handleScaleFilterSelect}
        onToggleAudio={handleToggleAudio}
        audioStatus={audioStatus}
        measuredFps={measuredFps}
        rttMs={rttMs}
      />

      {showGestureGuide && connectionState === 'connected' && (
        <GestureGuideOverlay onDismiss={dismissGestureGuide} />
      )}
    </div>
  );
};
