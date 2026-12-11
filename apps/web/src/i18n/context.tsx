/**
 * Language context (Spanish default, English option).
 */
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { dict, type DictKey, type Lang } from "./dict";

type I18nValue = {
  lang: Lang;
  setLang: (lang: Lang) => void;
  toggleLang: () => void;
  t: (key: DictKey) => string;
};

const I18nContext = createContext<I18nValue | null>(null);

const STORAGE_KEY = "doctoresrd-lang";

/** Saved language, or Spanish. */
function loadLang(): Lang {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === "en" || v === "es") return v;
  } catch {
    /* ignore */
  }
  return "es";
}

/** Language provider. */
export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(loadLang);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
    document.documentElement.lang = next;
  }, []);

  const toggleLang = useCallback(() => {
    setLang(lang === "es" ? "en" : "es");
  }, [lang, setLang]);

  const t = useCallback(
    (key: DictKey) => dict[lang][key] ?? dict.es[key] ?? key,
    [lang]
  );

  const value = useMemo(
    () => ({ lang, setLang, toggleLang, t }),
    [lang, setLang, toggleLang, t]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** Current language and translator. */
export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used within I18nProvider");
  return ctx;
}

/** Igual que useI18n, pero sin proveedor (pruebas SSR, islas) cae a español en vez de lanzar. */
export function useOptionalI18n(): Pick<I18nValue, "lang" | "t"> {
  const ctx = useContext(I18nContext);
  return ctx ?? { lang: "es", t: (key: DictKey) => dict.es[key] ?? key };
}
