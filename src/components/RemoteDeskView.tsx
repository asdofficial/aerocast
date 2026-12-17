import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  MousePointerClick,
  Keyboard,
  Gamepad2,
  SlidersHorizontal,
  EyeOff,
  Eye,
  Volume2,
  VolumeX,
  RotateCcw,
  Lock,
  Send,
  X,
  ArrowUp,
  ArrowDown,
  CornerDownLeft,
  Monitor,
  Layers,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import {
  ConnectionState,
  HostConfig,
  MonitorIndex,
  MonitorInfo,
  RESOLUTION_MAP,
  ResolutionPreset,
  StreamSettings,
} from '../types';

interface RemoteDeskViewProps {
  hostConfig: HostConfig;
  streamSettings: StreamSettings;
  onUpdateSettings: (partial: Partial<StreamSettings>) => void;
  connectionState: ConnectionState;
  setConnectionState: (state: ConnectionState) => void;
  liveHostUrl: string;
  setLiveHostUrl: (url: string) => void;
}

const LOGO_URL = '/logo.png';

export const RemoteDeskView: React.FC<RemoteDeskViewProps> = ({
  hostConfig,
  streamSettings,
  onUpdateSettings,
  connectionState,
  setConnectionState,
  liveHostUrl,
  setLiveHostUrl,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const canvasCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);

  // WebSocket refs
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

  // Auth inputs
  const [pinInput, setPinInput] = useState<string>(hostConfig.pin);
  const [authError, setAuthError] = useState<string>('');
  const [showAdvancedUrl, setShowAdvancedUrl] = useState<boolean>(false);

  // Remote viewport state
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
  const [rttMs, setRttMs] = useState<number>(12);
  const [measuredFps, setMeasuredFps] = useState<number>(streamSettings.fps);
  const [audioStatus, setAudioStatus] = useState<string>('Nonaktif');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  const cursorRef = useRef<{ x: number; y: number }>({ x: 0.48, y: 0.46 });

  // Multi-touch pinch & pan refs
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

  // Analog gamepad refs
  const [leftKnob, setLeftKnob] = useState({ x: 0, y: 0 });
  const [rightKnob, setRightKnob] = useState({ x: 0, y: 0 });
  const stickDeltaRef = useRef({ lx: 0, ly: 0, ry: 0 });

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

      const openStreamSocket = (token: string) => {
        const sWs = new WebSocket(`${baseWs}/ws/stream?token=${encodeURIComponent(token)}`);
        sWs.binaryType = 'blob';
        streamWsRef.current = sWs;

        let frameCounter = 0;
        let lastFpsTs = performance.now();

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
              if (data.settings.preset) next.preset = data.settings.preset as ResolutionPreset;
              if (Object.keys(next).length > 0) onUpdateSettings(next);
            }
            sessionStorage.removeItem('ac_redir');
            authedRef.current = true;
            reconnAttemptRef.current = 0;
            lastActivityTsRef.current = performance.now();
            setConnectionState('connected');
            setAuthError('');
            cWs.send(JSON.stringify({ type: 'set_device', device: navigator.platform || 'Web Console' }));
            openStreamSocket(sessionTokenRef.current);
          } else if (data.status === 'auth_fail') {
            authedRef.current = false;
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
            setRttMs(Math.max(1, Math.round(performance.now() - data.ts)));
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

  useEffect(() => {
    if (connectionState === 'locked') {
      const saved = localStorage.getItem('remote_pin');
      if (saved) {
        setPinInput(saved);
        connectLiveHost(liveHostUrl || window.location.origin, saved);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-reconnect immediately when phone wakes up or network returns
  useEffect(() => {
    const handleWakeOrOnline = () => {
      if (document.visibilityState === 'hidden') return;
      const target = lastTargetRef.current || liveHostUrl || window.location.origin;
      const pin = lastPinRef.current || localStorage.getItem('remote_pin') || '';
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

  // Live ping loop
  useEffect(() => {
    if (connectionState !== 'connected') return;
    const id = window.setInterval(() => {
      const ws = controlWsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ping', ts: performance.now() }));
      }
    }, 2200);
    return () => window.clearInterval(id);
  }, [connectionState]);

  // Analog gamepad continuous movement loop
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
      const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtor();
      await ctx.resume();
      audioCtxRef.current = ctx;
      let nextSchedule = ctx.currentTime + 0.08;
      let streamRate = 48000;
      let streamChannels = 2;

      const ws = new WebSocket(`${wsProto}//${parsed.host}/ws/audio?token=${encodeURIComponent(sessionTokenRef.current)}`);
      ws.binaryType = 'arraybuffer';
      audioWsRef.current = ws;
      setAudioStatus('Menghubungkan audio...');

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
          const msg = JSON.parse(ev.data) as { type?: string; sample_rate?: number; channels?: number; message?: string };
          if (msg.type === 'audio_init') {
            streamRate = msg.sample_rate || 48000;
            streamChannels = Math.max(1, Math.min(2, msg.channels || 2));
            setAudioStatus(`Aktif · ${streamRate} Hz ${streamChannels}ch`);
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
        if (nextSchedule < now) nextSchedule = now + 0.04;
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
    if (!pinInput.trim()) {
      setAuthError('Masukkan PIN terlebih dahulu.');
      return;
    }
    localStorage.setItem('remote_pin', pinInput.trim());
    connectLiveHost(liveHostUrl || window.location.origin, pinInput.trim());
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

  // Scroll rail drag handler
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

  // Virtual Analog Stick pointer helper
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
      className="relative w-full h-dvh bg-[#07080A] overflow-hidden select-none touch-none flex items-center justify-center"
    >
      {/* Auth & Connection Gate (Keyboard-Safe Scrollable) */}
      {connectionState !== 'connected' && connectionState !== 'reconnecting' && (
        <div
          data-ui-chrome="true"
          className="absolute inset-0 z-40 liquid-stage overflow-y-auto overscroll-contain"
        >
          <div className="min-h-full w-full flex items-center justify-center p-4 py-8">
            <div className="relative z-10 w-full max-w-sm glass-panel rounded-2xl p-5 sm:p-6">
              <div className="flex items-center gap-3 mb-5">
                <img
                  src={LOGO_URL}
                  alt="AeroCast"
                  className="w-10 h-10 rounded-full shrink-0"
                />
                <div className="min-w-0">
                  <h1 className="text-base font-semibold tracking-tight text-[#F3F4F6] truncate">
                    AeroCast Remote
                  </h1>
                  <p className="text-xs text-[#8B949E] truncate">
                    Smart Auto-Connect
                  </p>
                </div>
              </div>

              <form onSubmit={handleAuthSubmit} className="space-y-3.5">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-medium text-[#9CA3AF]">PIN Akses</label>
                    <button
                      type="button"
                      onClick={() => setShowAdvancedUrl((v) => !v)}
                      className="text-[11px] text-[#6B7280] hover:text-[#9CA3AF] cursor-pointer"
                    >
                      {showAdvancedUrl ? 'Sembunyikan URL' : 'Ubah URL'}
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={8}
                      value={pinInput}
                      onChange={(e) => setPinInput(e.target.value)}
                      placeholder="Masukkan PIN 6 digit"
                      className="w-full h-11 pl-10 pr-4 rounded-xl glass-well text-base font-mono tracking-[0.25em] placeholder:tracking-normal placeholder:text-xs placeholder:text-[#6B7280] text-[#F3F4F6] focus:outline-none focus:border-[#00F0FF]/50"
                    />
                  </div>
                </div>

                {showAdvancedUrl && (
                  <div>
                    <label className="block text-xs font-medium text-[#9CA3AF] mb-1">
                      Alamat AeroCast
                    </label>
                    <input
                      type="text"
                      value={liveHostUrl}
                      onChange={(e) => setLiveHostUrl(e.target.value)}
                      placeholder="https://xxxx.trycloudflare.com"
                      className="w-full h-10 px-3 rounded-xl glass-well text-xs font-mono text-[#F3F4F6] placeholder:text-[#4B5563] focus:outline-none focus:border-[#00F0FF]/50"
                    />
                  </div>
                )}

                {authError && (
                  <p className="text-xs text-[#EF4444] leading-relaxed">{authError}</p>
                )}

                <button
                  type="submit"
                  disabled={connectionState === 'connecting'}
                  className="w-full h-11 rounded-xl glass-btn-primary text-sm font-semibold disabled:opacity-60 cursor-pointer"
                >
                  {connectionState === 'connecting' ? 'Menghubungkan...' : 'Hubungkan'}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Reconnecting Overlay (after phone sleep / network switch) */}
      {connectionState === 'reconnecting' && (
        <div
          data-ui-chrome="true"
          className="absolute inset-0 z-40 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-xs remote-glass rounded-2xl p-5 text-center space-y-3.5">
            <div className="w-10 h-10 mx-auto rounded-full border-2 border-[#00F0FF]/30 border-t-[#00F0FF] animate-spin" />
            <div>
              <h2 className="text-sm font-semibold text-[#F3F4F6]">Menyambung Ulang...</h2>
              <p className="text-xs text-[#9CA3AF] mt-1">
                Menghubungkan kembali ke laptop host secara otomatis.
              </p>
            </div>
            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  const target = lastTargetRef.current || liveHostUrl || window.location.origin;
                  const pin = lastPinRef.current || pinInput;
                  reconnAttemptRef.current = 0;
                  connectLiveHost(target, pin, true);
                }}
                className="w-full h-10 rounded-xl glass-btn-primary text-xs font-semibold cursor-pointer"
              >
                Sambung Ulang Sekarang
              </button>
              <button
                type="button"
                onClick={() => {
                  authedRef.current = false;
                  cleanupSockets();
                  setAuthError('');
                  setConnectionState('locked');
                }}
                className="w-full h-9 rounded-xl glass-pill text-xs font-medium cursor-pointer"
              >
                Ganti PIN / Host
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Top Display Switcher Bar */}
      <div
        data-ui-chrome="true"
        className={`absolute top-[max(0.65rem,env(safe-area-inset-top))] left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-1.5 py-1 rounded-full remote-glass transition-all duration-200 max-w-[calc(100vw-1.25rem)] overflow-x-auto no-scrollbar ${
          chromeVisible ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-4 pointer-events-none'
        }`}
      >
        {monitors.map((mon) => (
          <button
            key={mon.index}
            type="button"
            onClick={() => handleSwitchMonitor(mon.index)}
            className={`h-8 px-2.5 sm:px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              monitorIdx === mon.index ? 'bg-[#20242D] text-[#F3F4F6]' : 'text-[#9CA3AF] hover:text-[#F3F4F6]'
            }`}
          >
            {mon.index === 0 ? <Layers className="w-3.5 h-3.5" /> : <Monitor className="w-3.5 h-3.5" />}
            {mon.name}
          </button>
        ))}

        <div className="flex items-center gap-1.5 pl-2 pr-2 ml-0.5 border-l border-white/[0.1] text-[11px] font-mono text-[#9CA3AF] tabular-nums whitespace-nowrap shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-[#22C55E]" />
          <span className="text-[#E5E7EB]">{measuredFps} FPS</span>
          <span aria-hidden="true">·</span>
          <span>{rttMs}ms</span>
          <span className="hidden sm:inline" aria-hidden="true">·</span>
          <span className="hidden sm:inline">{Math.round(streamSettings.scale * 100)}%</span>
        </div>

        {zoomScale > 1.01 && (
          <button
            type="button"
            onClick={resetZoom}
            className="h-8 px-2.5 rounded-full text-xs font-mono text-[#60A5FA] hover:bg-white/[0.06] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            title="Reset Zoom"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {Math.round(zoomScale * 100)}%
          </button>
        )}

        {Boolean(document.fullscreenEnabled) && (
          <button
            type="button"
            onClick={toggleFullscreen}
            className="h-8 w-8 rounded-full text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-white/[0.06] inline-flex items-center justify-center shrink-0 cursor-pointer"
            title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>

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

      {/* Right-Edge Tactile Scroll Rail */}
      <div
        data-ui-chrome="true"
        onPointerDown={handleScrollRailPointerDown}
        onPointerMove={handleScrollRailPointerMove}
        onPointerUp={handleScrollRailPointerUp}
        onPointerCancel={handleScrollRailPointerUp}
        title="Geser vertikal untuk scroll layar"
        className={`absolute right-2.5 top-1/2 -translate-y-1/2 z-20 w-7 h-24 rounded-full remote-glass opacity-80 flex flex-col items-center justify-between py-2 text-[#9CA3AF] hover:text-[#F3F4F6] cursor-ns-resize touch-none transition-opacity duration-200 ${
          chromeVisible && activeSheet === 'none' && !gamepadActive ? 'opacity-80' : 'opacity-0 pointer-events-none'
        }`}
      >
        <ArrowUp className="w-3 h-3" />
        <span className="text-[8px] font-mono tracking-wider">SCR</span>
        <ArrowDown className="w-3 h-3" />
      </div>

      {/* Virtual Dual Analog Gamepad Overlay */}
      {gamepadActive && (
        <div data-ui-chrome="true" className="absolute inset-0 z-20 pointer-events-none">
          <div className="pointer-events-auto absolute left-5 bottom-20 flex flex-col items-center gap-2">
            <span className="text-[10px] font-mono text-[#8B949E]">Move</span>
            <div
              {...makeStickHandlers('left')}
              className="w-28 h-28 rounded-full bg-[#121418]/80 backdrop-blur-md border border-white/[0.14] relative flex items-center justify-center touch-none cursor-grab active:cursor-grabbing"
            >
              <div
                style={{ transform: `translate3d(${leftKnob.x}px, ${leftKnob.y}px, 0)` }}
                className="w-11 h-11 rounded-full bg-[#2F81F7]/85 border border-[#60A5FA] shadow-lg pointer-events-none"
              />
            </div>
          </div>

          <div className="pointer-events-auto absolute right-5 bottom-20 flex flex-col items-end gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onPointerDown={() => sendControl({ type: 'mouse_down', button: 'left' })}
                onPointerUp={() => sendControl({ type: 'mouse_up', button: 'left' })}
                className="w-11 h-11 rounded-full bg-[#121418]/90 border border-[#22C55E]/60 text-xs font-mono font-semibold text-[#22C55E] active:bg-[#22C55E] active:text-black cursor-pointer"
              >
                L
              </button>
              <button
                type="button"
                onClick={() => sendControl({ type: 'mouse_click', button: 'middle' })}
                className="w-11 h-11 rounded-full bg-[#121418]/90 border border-white/[0.16] text-xs font-mono font-semibold text-[#D1D5DB] active:bg-white/20 cursor-pointer"
              >
                M
              </button>
              <button
                type="button"
                onPointerDown={() => sendControl({ type: 'mouse_down', button: 'right' })}
                onPointerUp={() => sendControl({ type: 'mouse_up', button: 'right' })}
                className="w-11 h-11 rounded-full bg-[#121418]/90 border border-[#EF4444]/60 text-xs font-mono font-semibold text-[#EF4444] active:bg-[#EF4444] active:text-white cursor-pointer"
              >
                R
              </button>
            </div>
            <div className="flex flex-col items-center gap-2">
              <span className="text-[10px] font-mono text-[#8B949E]">Scroll</span>
              <div
                {...makeStickHandlers('right')}
                className="w-28 h-28 rounded-full bg-[#121418]/80 backdrop-blur-md border border-white/[0.14] relative flex items-center justify-center touch-none cursor-grab active:cursor-grabbing"
              >
                <div
                  style={{ transform: `translate3d(${rightKnob.x}px, ${rightKnob.y}px, 0)` }}
                  className="w-11 h-11 rounded-full bg-[#20242D] border border-white/[0.28] shadow-lg pointer-events-none"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Ergonomic Control Dock (Symmetric Centered) */}
      <div
        data-ui-chrome="true"
        className={`absolute bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-20 flex items-center justify-center gap-0.5 sm:gap-1 p-1 rounded-2xl remote-glass max-w-[calc(100vw-1.25rem)] transition-all duration-200 ${
          chromeVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-16 pointer-events-none'
        }`}
      >
        <button
          type="button"
          onClick={() => sendControl({ type: 'mouse_click', button: 'left' })}
          className="h-10 px-2.5 sm:px-3 rounded-xl text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.07] active:bg-[#2F81F7] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
        >
          <MousePointerClick className="w-4 h-4" />
          <span>Klik</span>
        </button>
        <button
          type="button"
          onClick={() => sendControl({ type: 'mouse_click', button: 'right' })}
          className="h-10 px-2.5 sm:px-3 rounded-xl text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.07] active:bg-[#2F81F7] whitespace-nowrap cursor-pointer"
        >
          Kanan
        </button>

        <div className="w-px h-5 bg-white/[0.08] mx-0.5" />

        <button
          type="button"
          onClick={() => setActiveSheet((s) => (s === 'keyboard' ? 'none' : 'keyboard'))}
          className={`h-10 px-2.5 sm:px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
            activeSheet === 'keyboard'
              ? 'bg-[#2F81F7] text-white'
              : 'text-[#E5E7EB] hover:bg-white/[0.07]'
          }`}
          title="Keyboard"
        >
          <Keyboard className="w-4 h-4" />
          <span className="hidden sm:inline">Keyboard</span>
        </button>

        <button
          type="button"
          onClick={() => setGamepadActive((v) => !v)}
          className={`h-10 px-2.5 sm:px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
            gamepadActive ? 'bg-[#2F81F7] text-white' : 'text-[#E5E7EB] hover:bg-white/[0.07]'
          }`}
          title="Gamepad"
        >
          <Gamepad2 className="w-4 h-4" />
          <span className="hidden sm:inline">Gamepad</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSheet((s) => (s === 'stream' ? 'none' : 'stream'))}
          className={`h-10 px-2.5 sm:px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
            activeSheet === 'stream'
              ? 'bg-[#2F81F7] text-white'
              : 'text-[#E5E7EB] hover:bg-white/[0.07]'
          }`}
          title="Stream & Audio"
        >
          <SlidersHorizontal className="w-4 h-4" />
          <span className="hidden sm:inline">Stream</span>
        </button>

        <div className="hidden md:flex items-center gap-0.5 pl-1 ml-0.5 border-l border-white/[0.08]">
          <button
            type="button"
            onClick={() => setZoomScale((z) => Math.max(1, Number((z - 0.25).toFixed(2))))}
            className="w-9 h-10 rounded-xl flex items-center justify-center text-[#9CA3AF] hover:text-white hover:bg-white/[0.07] cursor-pointer"
            title="Zoom Out"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setZoomScale((z) => Math.min(5, Number((z + 0.25).toFixed(2))))}
            className="w-9 h-10 rounded-xl flex items-center justify-center text-[#9CA3AF] hover:text-white hover:bg-white/[0.07] cursor-pointer"
            title="Zoom In"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
        </div>

        <div className="w-px h-5 bg-white/[0.08] mx-0.5" />

        <button
          type="button"
          onClick={() => setChromeVisible(false)}
          title="Sembunyikan Kontrol"
          className="w-9 h-10 rounded-xl flex items-center justify-center text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-white/[0.07] cursor-pointer"
        >
          <EyeOff className="w-4 h-4" />
        </button>
      </div>

      {/* Corner Restore Toggle (shown only when dock is hidden) */}
      {!chromeVisible && (
        <button
          type="button"
          data-ui-chrome="true"
          onClick={() => setChromeVisible(true)}
          title="Tampilkan Kontrol"
          className="absolute bottom-[max(0.75rem,env(safe-area-inset-bottom))] right-3 z-30 w-10 h-10 rounded-full remote-glass opacity-70 hover:opacity-100 flex items-center justify-center text-[#E5E7EB] cursor-pointer transition-opacity"
        >
          <Eye className="w-4 h-4" />
        </button>
      )}

      {/* Sheet Backdrop */}
      {activeSheet !== 'none' && (
        <div
          data-ui-chrome="true"
          onClick={() => setActiveSheet('none')}
          className="absolute inset-0 z-25 bg-black/45"
        />
      )}

      {/* Bottom Sheet: Keyboard & Shortcuts */}
      {activeSheet === 'keyboard' && (
        <div
          data-ui-chrome="true"
          className="absolute bottom-0 left-1/2 -translate-x-1/2 z-30 w-full max-w-lg remote-glass rounded-t-2xl p-4 sm:p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] max-h-[82dvh] overflow-y-auto"
        >
          <div className="w-10 h-1 rounded-full bg-white/[0.15] mx-auto mb-4" />
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-[#F3F4F6]">Keyboard & Shortcuts</h2>
            <button
              type="button"
              onClick={() => setActiveSheet('none')}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#8B949E] hover:text-white hover:bg-white/[0.06] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-4 gap-2 mb-4">
            {[
              { label: 'Win', key: 'win_key' },
              { label: 'Enter', key: 'enter' },
              { label: 'Bksp', key: 'backspace' },
              { label: 'Esc', key: 'esc' },
              { label: 'Tab', key: 'tab' },
              { label: 'Ctrl+C', key: 'copy' },
              { label: 'Ctrl+V', key: 'paste' },
              { label: 'Desktop', key: 'win_d' },
              { label: 'Alt+F4', key: 'alt_f4' },
              { label: 'TaskMgr', key: 'task_mgr' },
              { label: 'Up', key: 'up' },
              { label: 'Down', key: 'down' },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => sendControl({ type: 'key_press', key: item.key })}
                className="h-10 rounded-lg bg-[#181B20] border border-white/[0.08] text-xs font-mono text-[#E5E7EB] hover:bg-[#222731] active:bg-[#2F81F7] active:text-white transition-colors cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </div>

          <form onSubmit={handleSendQuickText} className="flex items-center gap-2">
            <input
              type="text"
              value={quickText}
              onChange={(e) => setQuickText(e.target.value)}
              placeholder="Ketik teks untuk dikirim ke host..."
              className="flex-1 h-11 px-3.5 rounded-xl bg-[#0B0C0E] border border-white/[0.1] text-sm text-[#F3F4F6] placeholder:text-[#4B5563] focus:outline-none focus:border-[#2F81F7]"
            />
            <button
              type="submit"
              className="h-11 px-4 rounded-xl bg-[#2F81F7] hover:bg-[#256FE0] text-sm font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              Kirim
            </button>
            <button
              type="button"
              onClick={() => sendControl({ type: 'key_press', key: 'enter' })}
              title="Send Enter"
              className="h-11 w-11 rounded-xl bg-[#181B20] border border-white/[0.08] text-[#D1D5DB] hover:text-white flex items-center justify-center cursor-pointer"
            >
              <CornerDownLeft className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}

      {/* Bottom Sheet: Stream Quality & Audio Loopback */}
      {activeSheet === 'stream' && (
        <div
          data-ui-chrome="true"
          className="absolute bottom-0 left-1/2 -translate-x-1/2 z-30 w-full max-w-lg remote-glass rounded-t-2xl p-4 sm:p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] max-h-[82dvh] overflow-y-auto"
        >
          <div className="w-10 h-1 rounded-full bg-white/[0.15] mx-auto mb-4" />
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-[#F3F4F6]">Kualitas Stream & Audio</h2>
            <button
              type="button"
              onClick={() => setActiveSheet('none')}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#8B949E] hover:text-white hover:bg-white/[0.06] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-5">
            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <span className="text-[#9CA3AF]">Skala Resolusi</span>
                <span className="font-mono text-[#E5E7EB] tabular-nums">
                  {RESOLUTION_MAP[streamSettings.preset].label} · {RESOLUTION_MAP[streamSettings.preset].percent}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {(['low', 'sd', 'hd', 'full'] as ResolutionPreset[]).map((preset) => {
                  const cfg = RESOLUTION_MAP[preset];
                  const active = streamSettings.preset === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleResolutionSelect(preset)}
                      className={`py-2.5 px-2 rounded-xl border text-center transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#2F81F7]/15 border-[#2F81F7] text-[#F3F4F6]'
                          : 'bg-[#181B20] border-white/[0.08] text-[#9CA3AF] hover:text-[#F3F4F6]'
                      }`}
                    >
                      <div className="text-xs font-semibold">{cfg.label}</div>
                      <div className="text-[11px] font-mono opacity-75 mt-0.5 tabular-nums">{cfg.percent}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <span className="text-[#9CA3AF]">Target FPS</span>
                <span className="font-mono text-[#E5E7EB] tabular-nums">{streamSettings.fps} FPS</span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {[15, 30, 45, 60].map((fpsVal) => {
                  const active = streamSettings.fps === fpsVal;
                  return (
                    <button
                      key={fpsVal}
                      type="button"
                      onClick={() => handleFpsSelect(fpsVal)}
                      className={`py-2 px-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#2F81F7]/15 border-[#2F81F7] text-[#F3F4F6]'
                          : 'bg-[#181B20] border-white/[0.08] text-[#9CA3AF] hover:text-[#F3F4F6]'
                      }`}
                    >
                      {fpsVal} FPS
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between py-3 border-t border-white/[0.07]">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-[#181B20] border border-white/[0.08] flex items-center justify-center text-[#D1D5DB]">
                  {streamSettings.audioEnabled ? (
                    <Volume2 className="w-4 h-4 text-[#22C55E]" />
                  ) : (
                    <VolumeX className="w-4 h-4 text-[#6B7280]" />
                  )}
                </div>
                <div>
                  <div className="text-sm font-medium text-[#F3F4F6]">Audio Laptop</div>
                  <div className="text-xs text-[#8B949E]">{audioStatus}</div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={streamSettings.audioEnabled}
                onClick={() => handleToggleAudio(!streamSettings.audioEnabled)}
                className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer ${
                  streamSettings.audioEnabled ? 'bg-[#22C55E]' : 'bg-white/[0.14]'
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full bg-white transition-transform ${
                    streamSettings.audioEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <p className="text-xs text-[#6B7280]">
              Per-Monitor DPI v2 aktif · Aktual {measuredFps} FPS · {rttMs} ms
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
