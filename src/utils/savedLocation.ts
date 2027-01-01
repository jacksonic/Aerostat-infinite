import { AtmospherePreset, FidelityMode, PlayerPose, WeatherMode } from '../types/world';

/**
 * Persistence helpers for the explorer's location: a silent periodic auto-save
 * in localStorage, plus shareable `?seed=…&pos=x,y,z&view=yaw,pitch&weather=…&time=…` links.
 */

export const AUTOSAVE_INTERVAL_MS = 10_000;
const AUTOSAVE_KEY = 'aerostat-infinite:autosave:v1';
const MAX_SEED = 999999;
const DEFAULT_START_POS: readonly [number, number, number] = [0, 1.72, -32];
const ATMOSPHERE_PRESETS: readonly AtmospherePreset[] = ['dusk', 'midnight', 'dawn'];
const WEATHER_MODES: readonly WeatherMode[] = ['clear', 'rain', 'storm'];
const FIDELITY_MODES: readonly FidelityMode[] = ['auto', 'low', 'high'];
const URL_LOCATION_KEYS = ['seed', 'pos', 'view', 'weather', 'time', 'preset'] as const;

export interface SavedLocation {
  seed: number;
  pose?: PlayerPose;
  preset?: AtmospherePreset;
  weatherMode?: WeatherMode;
  fidelityMode?: FidelityMode;
}

function parseSeed(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > MAX_SEED) return null;
  return n;
}

function parsePose(value: unknown): PlayerPose | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const p = value as Record<string, unknown>;
  const pose = { x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch };
  return Object.values(pose).every((v) => typeof v === 'number' && Number.isFinite(v))
    ? (pose as PlayerPose)
    : undefined;
}

function parsePreset(value: unknown): AtmospherePreset | undefined {
  return ATMOSPHERE_PRESETS.includes(value as AtmospherePreset)
    ? (value as AtmospherePreset)
    : undefined;
}

function parseWeatherMode(value: unknown): WeatherMode | undefined {
  return WEATHER_MODES.includes(value as WeatherMode) ? (value as WeatherMode) : undefined;
}

function parseFidelityMode(value: unknown): FidelityMode | undefined {
  return FIDELITY_MODES.includes(value as FidelityMode) ? (value as FidelityMode) : undefined;
}

function parseNumberList(value: string | null, count: number): number[] | null {
  if (!value) return null;
  const parts = value.split(',').map(Number);
  return parts.length === count && parts.every(Number.isFinite) ? parts : null;
}

function normalizeYaw(yaw: number): number {
  const twoPi = Math.PI * 2;
  let wrapped = ((yaw + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
  if (wrapped <= -Math.PI) wrapped += twoPi;
  return wrapped;
}

/** Reads a location, view angle, weather, and world time from the page URL query string. */
export function readLocationFromUrl(): SavedLocation | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const seed = parseSeed(params.get('seed'));
  if (seed === null) return null;
  const pos = parseNumberList(params.get('pos'), 3);
  const view = parseNumberList(params.get('view'), 2);
  const pose = pos
    ? {
        x: pos[0],
        y: pos[1],
        z: pos[2],
        yaw: view ? view[0] : 0,
        pitch: view ? view[1] : 0.08,
      }
    : view
      ? {
          x: DEFAULT_START_POS[0],
          y: DEFAULT_START_POS[1],
          z: DEFAULT_START_POS[2],
          yaw: view[0],
          pitch: view[1],
        }
      : undefined;
  const weatherMode = parseWeatherMode(params.get('weather'));
  const preset = parsePreset(params.get('time') ?? params.get('preset'));
  return { seed, pose, preset, weatherMode };
}

/** Removes location parameters from the address bar without reloading. */
export function clearLocationFromUrl(): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (!URL_LOCATION_KEYS.some((key) => url.searchParams.has(key))) return;
  for (const key of URL_LOCATION_KEYS) url.searchParams.delete(key);
  window.history.replaceState(window.history.state, '', url.toString());
}

/** Builds a shareable URL encoding seed, position, view angle, weather, and world time. */
export function buildLocationUrl(
  seed: number,
  pose: PlayerPose,
  preset?: AtmospherePreset,
  weatherMode?: WeatherMode
): string {
  const url = new URL(window.location.href);
  url.searchParams.set('seed', String(seed));
  url.searchParams.set('pos', [pose.x, pose.y, pose.z].map((v) => v.toFixed(2)).join(','));
  url.searchParams.set(
    'view',
    [normalizeYaw(pose.yaw), pose.pitch].map((v) => v.toFixed(3)).join(',')
  );
  if (weatherMode && WEATHER_MODES.includes(weatherMode)) {
    url.searchParams.set('weather', weatherMode);
  } else {
    url.searchParams.delete('weather');
  }
  url.searchParams.delete('preset');
  if (preset && ATMOSPHERE_PRESETS.includes(preset)) {
    url.searchParams.set('time', preset);
  } else {
    url.searchParams.delete('time');
  }
  // Commas are valid in query strings; keep them readable in shared links.
  return url.toString().replace(/%2C/gi, ',');
}

export function loadAutosave(): SavedLocation | null {
  try {
    const raw = window.localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Record<string, unknown>;
    const seed = parseSeed(data.seed);
    if (seed === null) return null;
    return {
      seed,
      pose: parsePose(data.pose),
      preset: parsePreset(data.preset),
      weatherMode: parseWeatherMode(data.weatherMode),
      fidelityMode: parseFidelityMode(data.fidelityMode),
    };
  } catch {
    return null;
  }
}

export function writeAutosave(state: SavedLocation): void {
  try {
    window.localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(state));
  } catch {
    // Storage may be unavailable (private mode, quota); auto-save is best effort.
  }
}

/** Copies text to the clipboard, falling back to execCommand on insecure origins. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}
