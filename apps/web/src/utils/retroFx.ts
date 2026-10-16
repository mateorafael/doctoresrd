/**
 * Retro UI effects: synthesized sounds (Web Audio, no audio assets) + click "ink burst".
 * - Sound starts only after the first user gesture, is low volume, throttled, and can be muted
 *   (persisted in localStorage). Default off when the user prefers reduced motion.
 * - Never plays for disabled controls or while the user is typing in a text field.
 * Purely presentational: it never changes behaviour, routes or data.
 */
const KEY = "doctoresrd-sound";
const INTERACTIVE =
  'a[href], button, [role="button"], [role="tab"], summary, select, input[type="checkbox"], input[type="radio"], input[type="submit"], input[type="button"], .role-card, .doctor-card, label.plan-option';
const MASTER = 0.35; // overall level (low)

type Listener = () => void;
const listeners = new Set<Listener>();
let ctx: AudioContext | null = null;
let unlocked = false;
let installed = false;
let lastHover = 0;
let lastEl: Element | null = null;
let noiseBuf: AudioBuffer | null = null;

function reducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export function isSoundOn(): boolean {
  try {
    const v = window.localStorage.getItem(KEY);
    if (v === "on") return true;
    if (v === "off") return false;
  } catch {
    /* storage blocked: fall through to the default */
  }
  return !reducedMotion();
}

export function setSoundOn(on: boolean): void {
  try {
    window.localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
  if (on) {
    unlocked = true;
    play("pop");
  }
}

export function subscribeSound(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

function audio(): AudioContext | null {
  if (ctx) return ctx;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  try {
    ctx = new AC();
  } catch {
    return null;
  }
  return ctx;
}

function noise(c: AudioContext): AudioBuffer {
  if (noiseBuf) return noiseBuf;
  const len = Math.floor(c.sampleRate * 0.4);
  noiseBuf = c.createBuffer(1, len, c.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return noiseBuf;
}

type Sound = "rustle" | "stamp" | "pop";

function play(kind: Sound): void {
  if (!unlocked || !isSoundOn()) return;
  const c = audio();
  if (!c) return;
  if (c.state === "suspended") void c.resume();
  const t = c.currentTime;
  const out = c.createGain();
  out.gain.value = MASTER;
  out.connect(c.destination);

  const burst = (freq: number, q: number, type: BiquadFilterType, peak: number, dur: number, at = 0) => {
    const src = c.createBufferSource();
    src.buffer = noise(c);
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t + at);
    g.gain.exponentialRampToValueAtTime(peak, t + at + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + at + dur);
    src.connect(f).connect(g).connect(out);
    src.start(t + at, Math.random() * 0.2, dur + 0.02);
  };
  const tone = (from: number, to: number, peak: number, dur: number) => {
    const o = c.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + dur + 0.02);
  };

  if (kind === "rustle") {
    // paper rustle: two quick filtered-noise flutters
    burst(4200, 0.8, "bandpass", 0.05, 0.06);
    burst(2600, 0.7, "bandpass", 0.035, 0.07, 0.045);
  } else if (kind === "stamp") {
    // rubber-stamp thump: low body + muffled slap
    tone(140, 48, 0.55, 0.16);
    burst(700, 0.5, "lowpass", 0.35, 0.09);
  } else {
    // stationery "pop": soft tick + short paper snap
    tone(520, 300, 0.18, 0.07);
    burst(3200, 0.9, "bandpass", 0.08, 0.05);
  }
}

function typingNow(): boolean {
  const a = document.activeElement as HTMLElement | null;
  if (!a) return false;
  if (a.isContentEditable) return true;
  if (a.tagName === "TEXTAREA") return true;
  if (a.tagName === "INPUT") {
    const type = (a as HTMLInputElement).type;
    return !["checkbox", "radio", "button", "submit", "reset", "range", "file", "color"].includes(type);
  }
  return false;
}

function usable(el: Element | null): HTMLElement | null {
  const t = el?.closest?.(INTERACTIVE) as HTMLElement | null;
  if (!t) return null;
  if ((t as HTMLButtonElement).disabled || t.getAttribute("aria-disabled") === "true") return null;
  if (t.closest("fieldset:disabled")) return null;
  if (t.classList.contains("sound-toggle") === false && t.closest("[inert]")) return null;
  return t;
}

function spawnBurst(x: number, y: number): void {
  if (reducedMotion()) return;
  if (document.querySelectorAll(".fx-burst").length > 4) return;
  const b = document.createElement("span");
  b.className = "fx-burst";
  b.setAttribute("aria-hidden", "true");
  b.style.left = `${x}px`;
  b.style.top = `${y}px`;
  document.body.appendChild(b);
  window.setTimeout(() => b.remove(), 600);
}

export function installRetroFx(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;

  const unlock = () => {
    unlocked = true;
    if (isSoundOn()) audio();
  };
  window.addEventListener("pointerdown", unlock, { capture: true, passive: true });
  window.addEventListener("keydown", unlock, { capture: true, passive: true });
  window.addEventListener("touchstart", unlock, { capture: true, passive: true });

  document.addEventListener(
    "pointerover",
    (e) => {
      if (e.pointerType !== "mouse" || !unlocked) return;
      const el = usable(e.target as Element);
      if (!el || el === lastEl) return;
      lastEl = el;
      const now = performance.now();
      if (now - lastHover < 140 || typingNow()) return;
      lastHover = now;
      play("rustle");
    },
    { passive: true }
  );
  document.addEventListener(
    "pointerout",
    (e) => {
      if (lastEl && !lastEl.contains(e.relatedTarget as Node | null)) lastEl = null;
    },
    { passive: true }
  );

  document.addEventListener(
    "click",
    (e) => {
      const el = usable(e.target as Element);
      if (!el) return;
      if (e.detail === 0 && typingNow()) return; // implicit form submit while typing
      let x = e.clientX;
      let y = e.clientY;
      if (!x && !y) {
        const r = el.getBoundingClientRect();
        x = r.left + r.width / 2;
        y = r.top + r.height / 2;
      }
      spawnBurst(x, y);
      const isButton = el.tagName === "BUTTON" || el.getAttribute("role") === "button" || el.classList.contains("btn");
      play(isButton ? "stamp" : "pop");
    },
    { passive: true }
  );
}
