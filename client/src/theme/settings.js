// Display settings (R7.2): motion, CRT effects and plot style, saved in localStorage.
import { useEffect, useState } from 'react';

const KEY = 'fortran-lab.settings.v1';
const media = () => (typeof window !== 'undefined' ? window.matchMedia?.('(prefers-reduced-motion: reduce)') : null);

export const DEFAULTS = Object.freeze({ motion: 'system', crt: true, plotStyle: 'phosphor' });

function load() {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return { ...DEFAULTS }; }
}

/** `motion: 'system'` follows the operating system's reduce-motion setting. */
export function useSettings() {
  const [settings, setSettings] = useState(load);
  const [systemReduced, setSystemReduced] = useState(() => Boolean(media()?.matches));

  useEffect(() => {
    const m = media();
    if (!m) return undefined;
    const on = () => setSystemReduced(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);

  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode */ }
  }, [settings]);

  const reducedMotion = settings.motion === 'reduced' || (settings.motion === 'system' && systemReduced);
  const update = (patch) => setSettings((s) => ({ ...s, ...patch }));
  return { ...settings, reducedMotion, systemReduced, update };
}
