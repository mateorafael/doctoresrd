/**
 * Homepage typewriter: types each phrase, holds 1 second, erases quickly;
 * the cycle ends with "No importa en dónde estés."
 */
import { useEffect, useState } from "react";
import { useI18n } from "../i18n/context";

/** Phrases per language. */
export const TYPEWRITER_PHRASES = {
  es: [
    "Historial y récords médicos.",
    "Perfil médico profesional.",
    "Perfil de laboratorios y farmacias.",
    "Prescripciones.",
    "Órdenes de laboratorio.",
    "No importa en dónde estés.",
  ],
  en: [
    "Medical history and records.",
    "Professional doctor profile.",
    "Lab and pharmacy profiles.",
    "Prescriptions.",
    "Lab orders.",
    "No matter where you are.",
  ],
} as const;

/** Per-letter typing / erasing speed and the hold once a phrase is fully typed (ms). */
export const TYPE_MS = 50;
/** Delay per erased letter. */
export const ERASE_MS = 30;
/** How long a full phrase stays visible. */
export const HOLD_MS = 1000;
const PAUSE_EMPTY_MS = 250;
const REDUCED_CYCLE_MS = 2500;

/** Respects the reduced-motion setting. */
function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Home hero: ">Phrase_" typed letter by letter, held 1s, erased backspace-style, looping.
 * Fixed height (no layout shift). Reduced motion: whole phrases swap with no typing.
 * Screen readers get one static aria-label listing every phrase.
 */
export function HeroTypewriter() {
  const { lang } = useI18n();
  const phrases = TYPEWRITER_PHRASES[lang];
  const [idx, setIdx] = useState(0);
  const [len, setLen] = useState<number>(phrases[0].length);
  const [phase, setPhase] = useState<"type" | "hold" | "erase" | "static">("hold");
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const r = prefersReducedMotion();
    setReduced(r);
    setIdx(0);
    setLen(r ? phrases[0].length : 0);
    setPhase(r ? "static" : "type");
  }, [lang]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const full = phrases[idx % phrases.length];
    let id: ReturnType<typeof setTimeout>;
    if (phase === "static") {
      id = setTimeout(() => {
        setIdx((i) => (i + 1) % phrases.length);
      }, REDUCED_CYCLE_MS);
    } else if (phase === "type") {
      if (len < full.length) id = setTimeout(() => setLen((n) => n + 1), TYPE_MS);
      else id = setTimeout(() => setPhase("erase"), HOLD_MS);
    } else if (phase === "erase") {
      if (len > 0) id = setTimeout(() => setLen((n) => n - 1), ERASE_MS);
      else
        id = setTimeout(() => {
          setIdx((i) => (i + 1) % phrases.length);
          setPhase("type");
        }, PAUSE_EMPTY_MS);
    } else {
      // initial SSR state: full first phrase shown, then start erasing after the hold
      id = setTimeout(() => setPhase("erase"), HOLD_MS);
    }
    return () => clearTimeout(id);
  }, [phase, len, idx, phrases]);

  const full = phrases[idx % phrases.length];
  const shown = phase === "static" ? full : full.slice(0, len);

  return (
    <p className="hero-typer" aria-label={phrases.join(" ")} aria-live="off" role="text">
      <span className="hero-typer__prompt" aria-hidden="true">&gt;</span>
      <span className="hero-typer__text" aria-hidden="true">{shown}</span>
      <span className={`hero-typer__cursor${reduced ? " hero-typer__cursor--still" : ""}`} aria-hidden="true">
        _
      </span>
    </p>
  );
}
