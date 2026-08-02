import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { en, type Dict, type DictKey } from './en';
import { ptBR } from './pt-BR';

export type Lang = 'en' | 'pt-BR';

export const LANGS: readonly Lang[] = ['en', 'pt-BR'];

export type TParams = Record<string, string | number>;

const DICTS: Record<Lang, Dict> = { en, 'pt-BR': ptBR };

const LANG_KEY = 'agmon-lang';

function isLang(value: string | null): value is Lang {
  return value === 'en' || value === 'pt-BR';
}

function initialLang(): Lang {
  const stored = localStorage.getItem(LANG_KEY);
  if (isLang(stored)) return stored;
  return navigator.language.toLowerCase().startsWith('pt') ? 'pt-BR' : 'en';
}

function interpolate(template: string, params?: TParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

export interface I18n {
  t: (key: DictKey, params?: TParams) => string;
  /** Narrows server-sent codes so they can be fed to `t` with a fallback. */
  has: (key: string) => key is DictKey;
  lang: Lang;
  setLang: (lang: Lang) => void;
}

const I18nContext = createContext<I18n | null>(null);

export function I18nProvider({ children }: { children: ReactNode }): JSX.Element {
  const [lang, setLangState] = useState<Lang>(initialLang);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((next: Lang): void => {
    localStorage.setItem(LANG_KEY, next);
    setLangState(next);
  }, []);

  const value = useMemo<I18n>(() => {
    const dict = DICTS[lang];
    return {
      lang,
      setLang,
      t: (key, params) => interpolate(dict[key], params),
      has: (key): key is DictKey => key in en,
    };
  }, [lang, setLang]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside <I18nProvider>');
  return ctx;
}
