export type ResolutionPreset = 'low' | 'sd' | 'hd' | 'full';

export type ScaleFilter = 'nearest' | 'sharp';

export type ConnectionState = 'locked' | 'connecting' | 'connected' | 'reconnecting' | 'error';

export type TunnelStatus = 'off' | 'starting' | 'active' | 'error';

export type MonitorIndex = number;

export interface MonitorInfo {
  index: number;
  name: string;
  w: number;
  h: number;
}

export interface StreamSettings {
  preset: ResolutionPreset;
  scale: number; // 0.35 | 0.5 | 0.75 | 1.0
  scaleFilter: ScaleFilter;
  fps: number; // 15 - 60
  quality: number; // 30 - 90
  dirtyFrameSkip: boolean;
  dpiAware: boolean;
  antiSleep: boolean;
  audioEnabled: boolean;
}

export interface ConnectedDevice {
  id: string;
  device: string;
  ip: string;
  route: 'WiFi LAN' | 'Cloudflare Tunnel';
  ssid: string;
  connectedAt: string;
  latencyMs: number | null;
  active: boolean;
}

export interface HostConfig {
  hostName: string;
  localIp: string;
  port: number;
  lanScheme: 'http' | 'https';
  tunnelEnabled: boolean;
  tunnelStatus: TunnelStatus;
  tunnelUrl: string;
  tunnelError: string;
  pin: string;
  version: string;
  buildDate: string;
}

export const RESOLUTION_MAP: Record<
  ResolutionPreset,
  { label: string; scale: number; percent: string; desc: string }
> = {
  low: { label: 'Hemat', scale: 0.35, percent: '35%', desc: 'Irit kuota & sinyal lemah' },
  sd: { label: 'Cepat', scale: 0.5, percent: '50%', desc: 'Ringan & responsif' },
  hd: { label: 'HD', scale: 0.75, percent: '75%', desc: 'Seimbang & tajam' },
  full: { label: 'Penuh', scale: 1.0, percent: '100%', desc: 'Resolusi asli tanpa skala' },
};
