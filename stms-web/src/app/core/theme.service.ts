import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';

export type ThemeMode = 'system' | 'light' | 'dark';
export type FontSize = 'small' | 'normal' | 'large' | 'xlarge';
export interface ThemePrefs { mode: ThemeMode; accent: string; background: string; font: string; size: FontSize; }

// light = colour on light backgrounds, dark = lighter version used in dark mode
export const ACCENTS = [
  { id: 'green', name: 'Green', light: '#276b57', dark: '#8dbd70' },
  { id: 'blue', name: 'Blue', light: '#2563eb', dark: '#7aa7ff' },
  { id: 'teal', name: 'Teal', light: '#0f766e', dark: '#5fd1c7' },
  { id: 'purple', name: 'Purple', light: '#7c3aed', dark: '#b69cff' },
  { id: 'rose', name: 'Rose', light: '#be185d', dark: '#f08ab4' },
  { id: 'orange', name: 'Orange', light: '#c2570c', dark: '#f0a259' },
  { id: 'slate', name: 'Slate', light: '#475569', dark: '#a9b8cc' },
  { id: 'indigo', name: 'Indigo', light: '#4338ca', dark: '#9ba4ff' },
  { id: 'sky', name: 'Sky', light: '#0369a1', dark: '#6cc4ee' },
  { id: 'cyan', name: 'Cyan', light: '#0e7490', dark: '#5ccfe6' },
  { id: 'lime', name: 'Lime', light: '#4d7c0f', dark: '#b3e35f' },
  { id: 'amber', name: 'Amber', light: '#b45309', dark: '#f5c04d' },
  { id: 'red', name: 'Red', light: '#b91c1c', dark: '#f58a85' },
  { id: 'pink', name: 'Pink', light: '#c026d3', dark: '#e9a0f4' },
  { id: 'brown', name: 'Brown', light: '#7c4a2d', dark: '#d2a47f' }
];

// Whole-page colour schemes (page background, cards, text, borders, sidebar). 'default' keeps the built-in look.
// v = [bg, surface, text, muted, border, side, sideText, sideMuted, surfaceSoft]
type Pal = [string, string, string, string, string, string, string, string, string];
export const BACKGROUNDS: { id: string; name: string; light: Pal | null; dark: Pal | null; swatch: [string, string] }[] = [
  { id: 'default', name: 'Default', light: null, dark: null, swatch: ['#f1f5f2', '#15382f'] },
  { id: 'ocean', name: 'Ocean', swatch: ['#eef3f8', '#17324d'],
    light: ['#eef3f8', '#ffffff', '#14222e', '#66788a', '#d6e0ea', '#17324d', '#dbe7f3', '#9fb5ca', '#f4f8fc'],
    dark: ['#0f1923', '#182632', '#e8eff5', '#9fb1c1', '#2c3e4d', '#0b141c', '#e1ebf3', '#8ea4b8', '#1e2f3d'] },
  { id: 'warm', name: 'Warm', swatch: ['#f7f1e8', '#3b2a1f'],
    light: ['#f7f1e8', '#fffdf8', '#2b2118', '#85766a', '#e6dccd', '#3b2a1f', '#f0e4d6', '#bfa994', '#fbf7f0'],
    dark: ['#1a1511', '#262019', '#f3ebe1', '#b3a496', '#3d342a', '#120e0b', '#efe3d4', '#a8957f', '#2e271f'] },
  { id: 'graphite', name: 'Graphite', swatch: ['#f1f2f4', '#24272d'],
    light: ['#f1f2f4', '#ffffff', '#1c1f24', '#6b7280', '#dcdfe4', '#24272d', '#e4e6ea', '#a0a5ae', '#f6f7f9'],
    dark: ['#131416', '#1d1f22', '#eceef1', '#a3a8b0', '#34373c', '#0c0d0f', '#e4e6ea', '#9096a0', '#25272b'] },
  { id: 'lavender', name: 'Lavender', swatch: ['#f3f0fa', '#2f2650'],
    light: ['#f3f0fa', '#ffffff', '#231c33', '#7a7190', '#e0daf0', '#2f2650', '#e6e0f5', '#aea4cc', '#f8f6fd'],
    dark: ['#17132a', '#211b38', '#efeafa', '#b0a7cc', '#3a3158', '#0f0b20', '#e6e0f5', '#9d92bf', '#292246'] },
  { id: 'mint', name: 'Mint', swatch: ['#eaf6f1', '#12403a'],
    light: ['#eaf6f1', '#ffffff', '#122621', '#5f7d74', '#cfe6dc', '#12403a', '#d7efe6', '#97c2b4', '#f2faf6'],
    dark: ['#0e1d19', '#16292a', '#e6f4ee', '#94b5aa', '#27433f', '#0a1614', '#dcf0e7', '#85ab9e', '#1c3330'] },
  { id: 'sky', name: 'Sky', swatch: ['#e9f4fb', '#0f3a5a'],
    light: ['#e9f4fb', '#ffffff', '#0f2230', '#5d7b91', '#cfe2ef', '#0f3a5a', '#d6e9f6', '#93b8d2', '#f2f8fc'],
    dark: ['#0c1a25', '#132636', '#e5f1fa', '#92b0c4', '#233e55', '#08121b', '#d9ebf7', '#82a4bd', '#193044'] },
  { id: 'sand', name: 'Sand', swatch: ['#f4efe4', '#4a4033'],
    light: ['#f4efe4', '#fffdf7', '#262219', '#7d7565', '#e2dac6', '#4a4033', '#eee6d3', '#b9ad92', '#f9f5ec'],
    dark: ['#1b1912', '#26231a', '#f0ead9', '#aea58f', '#3d382b', '#12100b', '#ebe2cb', '#a39a82', '#2d2a1f'] },
  { id: 'midnight', name: 'Midnight', swatch: ['#e9ebf6', '#0f1535'],
    light: ['#e9ebf6', '#ffffff', '#151a33', '#666d8f', '#d3d7ea', '#0f1535', '#dde1f4', '#9aa2cf', '#f2f3fa'],
    dark: ['#0a0d1f', '#111633', '#e6e9fa', '#98a0cb', '#232a52', '#060814', '#dde1f4', '#8890bb', '#171d40'] },
  { id: 'rose', name: 'Rose', swatch: ['#fbf0f2', '#4a1f2c'],
    light: ['#fbf0f2', '#ffffff', '#2d1a1f', '#8a6f76', '#efd9de', '#4a1f2c', '#f6e1e6', '#c9a0ab', '#fdf6f7'],
    dark: ['#1d1215', '#2a1b20', '#f6eaed', '#bfa2aa', '#46303a', '#140b0e', '#f3dde2', '#b08e98', '#32212a'] }
];
const PAL_VARS = ['--bg', '--surface', '--text', '--muted', '--border', '--side', '--side-text', '--side-muted', '--surface-soft'];

const FALLBACK = '"Noto Sans Ethiopic", "Nirmala UI", "Segoe UI", system-ui, -apple-system, Arial, sans-serif';
const SERIF_FALLBACK = '"Noto Sans Ethiopic", "Nirmala UI", Georgia, "Times New Roman", serif';

// google = family name for the Google Fonts address. Without internet these fall back to the system fonts in `stack`.
export const FONTS = [
  { id: 'system', name: 'System default', google: '', stack: '' },
  { id: 'inter', name: 'Inter', google: 'Inter:wght@400;500;600;700', stack: `"Inter", ${FALLBACK}` },
  { id: 'roboto', name: 'Roboto', google: 'Roboto:wght@400;500;700', stack: `"Roboto", ${FALLBACK}` },
  { id: 'open-sans', name: 'Open Sans', google: 'Open+Sans:wght@400;600;700', stack: `"Open Sans", ${FALLBACK}` },
  { id: 'source-sans', name: 'Source Sans 3', google: 'Source+Sans+3:wght@400;600;700', stack: `"Source Sans 3", ${FALLBACK}` },
  { id: 'noto-sans', name: 'Noto Sans', google: 'Noto+Sans:wght@400;600;700', stack: `"Noto Sans", ${FALLBACK}` },
  { id: 'lora', name: 'Lora (serif)', google: 'Lora:wght@400;600;700', stack: `"Lora", ${SERIF_FALLBACK}` },
  { id: 'poppins', name: 'Poppins', google: 'Poppins:wght@400;500;600;700', stack: `"Poppins", ${FALLBACK}` },
  { id: 'nunito', name: 'Nunito', google: 'Nunito:wght@400;600;700', stack: `"Nunito", ${FALLBACK}` },
  { id: 'montserrat', name: 'Montserrat', google: 'Montserrat:wght@400;500;600;700', stack: `"Montserrat", ${FALLBACK}` },
  { id: 'lato', name: 'Lato', google: 'Lato:wght@400;700', stack: `"Lato", ${FALLBACK}` },
  { id: 'fira-sans', name: 'Fira Sans', google: 'Fira+Sans:wght@400;500;600;700', stack: `"Fira Sans", ${FALLBACK}` },
  { id: 'work-sans', name: 'Work Sans', google: 'Work+Sans:wght@400;500;600;700', stack: `"Work Sans", ${FALLBACK}` },
  { id: 'ibm-plex', name: 'IBM Plex Sans', google: 'IBM+Plex+Sans:wght@400;500;600;700', stack: `"IBM Plex Sans", ${FALLBACK}` },
  { id: 'merriweather', name: 'Merriweather (serif)', google: 'Merriweather:wght@400;700', stack: `"Merriweather", ${SERIF_FALLBACK}` },
  { id: 'playfair', name: 'Playfair Display (serif)', google: 'Playfair+Display:wght@400;600;700', stack: `"Playfair Display", ${SERIF_FALLBACK}` },
  { id: 'roboto-mono', name: 'Roboto Mono (fixed width)', google: 'Roboto+Mono:wght@400;500;700', stack: `"Roboto Mono", "Consolas", "Noto Sans Ethiopic", monospace` }
];

const SIZES: Record<FontSize, string> = { small: '13px', normal: '', large: '16px', xlarge: '18px' };
const KEY = 'stms.theme';
export const DEFAULT_PREFS: ThemePrefs = { mode: 'system', accent: 'green', background: 'default', font: 'system', size: 'normal' };

function readLocal(): ThemePrefs {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? sanitize(JSON.parse(raw)) : { ...DEFAULT_PREFS };
  } catch { return { ...DEFAULT_PREFS }; }
}

function sanitize(p: Partial<ThemePrefs> | null | undefined): ThemePrefs {
  const x = p ?? {};
  // The server stores accent and background together in its accent field, e.g. "blue-ocean".
  const [accentId, wireBg] = String(x.accent ?? 'green').split('-');
  const bgId = x.background ?? wireBg ?? 'default';
  return {
    mode: x.mode === 'light' || x.mode === 'dark' ? x.mode : 'system',
    accent: ACCENTS.some(a => a.id === accentId) ? accentId : 'green',
    background: BACKGROUNDS.some(b => b.id === bgId) ? bgId : 'default',
    font: FONTS.some(f => f.id === x.font) ? (x.font as string) : 'system',
    size: x.size === 'small' || x.size === 'large' || x.size === 'xlarge' ? x.size : 'normal'
  };
}

// Light/dark theme, accent colour, font and text size. Everything is applied as CSS variables / attributes on <html>,
// saved in this browser and (when signed in) on the server so it follows the user to other devices.
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private api = inject(ApiService);
  private auth = inject(AuthService);

  readonly prefs = signal<ThemePrefs>(readLocal());
  readonly fontFailed = signal(false);
  private saveTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    this.apply();
    try {
      matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (this.prefs().mode === 'system') this.apply(); });
    } catch { /* old browser: ignore */ }

    effect(() => {
      if (this.auth.user()) untracked(() => this.pull());
    });
  }

  set(change: Partial<ThemePrefs>): void {
    this.prefs.set(sanitize({ ...this.prefs(), ...change }));
    this.apply();
    this.saveLocal();
    this.pushSoon();
  }

  reset(): void { this.set({ ...DEFAULT_PREFS }); }

  isDark(): boolean {
    const m = this.prefs().mode;
    if (m !== 'system') return m === 'dark';
    try { return matchMedia('(prefers-color-scheme: dark)').matches; } catch { return false; }
  }

  private pull(): void {
    this.api.getPreferences().subscribe({
      next: p => {
        if (p && Object.keys(p).length > 0) {
          this.prefs.set(sanitize(p as Partial<ThemePrefs>));
          this.apply();
          this.saveLocal();
        }
      },
      error: () => { /* offline or not saved yet: keep what this browser has */ }
    });
  }

  private pushSoon(): void {
    if (!this.auth.user()) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.api.savePreferences(this.wire()).subscribe({ error: () => {} }), 600);
  }

  private wire(): { mode: string; accent: string; font: string; size: string } {
    const p = this.prefs();
    return { mode: p.mode, accent: p.background === 'default' ? p.accent : `${p.accent}-${p.background}`, font: p.font, size: p.size };
  }

  private saveLocal(): void {
    try { localStorage.setItem(KEY, JSON.stringify(this.prefs())); } catch { /* private window: ignore */ }
  }

  private apply(): void {
    const p = this.prefs();
    const root = document.documentElement;

    if (p.mode === 'system') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', p.mode);

    const accent = ACCENTS.find(a => a.id === p.accent) ?? ACCENTS[0];
    if (accent.id === 'green') {
      root.style.removeProperty('--primary');
      root.style.removeProperty('--primary-text');
    } else {
      const color = this.isDark() ? accent.dark : accent.light;
      root.style.setProperty('--primary', color);
      root.style.setProperty('--primary-text', this.readableOn(color));
    }

    const bg = BACKGROUNDS.find(b => b.id === p.background) ?? BACKGROUNDS[0];
    const pal = this.isDark() ? bg.dark : bg.light;
    PAL_VARS.forEach((v, i) => { if (pal) root.style.setProperty(v, pal[i]); else root.style.removeProperty(v); });

    const font = FONTS.find(f => f.id === p.font) ?? FONTS[0];
    if (font.id === 'system') {
      root.removeAttribute('data-font');
      root.style.removeProperty('--font-body');
      this.removeFontLink();
    } else {
      root.setAttribute('data-font', font.id);
      root.style.setProperty('--font-body', font.stack);   // fallbacks are part of the stack
      this.loadFont(font.google);
    }

    const size = SIZES[p.size];
    if (size) { root.setAttribute('data-fs', p.size); root.style.setProperty('--font-size', size); }
    else { root.removeAttribute('data-fs'); root.style.removeProperty('--font-size'); }
  }

  private loadFont(google: string): void {
    const href = `https://fonts.googleapis.com/css2?family=${google}&family=Noto+Sans+Ethiopic:wght@400;600;700&display=swap`;
    let link = document.getElementById('stms-font') as HTMLLinkElement | null;
    if (link?.href === href) return;
    this.fontFailed.set(false);
    if (!link) {
      link = document.createElement('link');
      link.id = 'stms-font';
      link.rel = 'stylesheet';
      document.head.appendChild(link);
    }
    link.onerror = () => this.fontFailed.set(true);     // the system fallback fonts keep the app readable
    link.href = href;
  }

  private removeFontLink(): void {
    document.getElementById('stms-font')?.remove();
    this.fontFailed.set(false);
  }

  private readableOn(hex: string): string {
    const n = parseInt(hex.slice(1), 16);
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#10251c' : '#ffffff';
  }
}