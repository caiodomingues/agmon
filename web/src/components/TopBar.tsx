import type { RefObject } from 'react';
import { Bell, BellOff, History, LayoutDashboard, Moon, Search, Sun } from 'lucide-react';
import type { HarnessDef } from '@/types';
import { LANGS, useI18n } from '@/i18n';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';

export interface TopBarProps {
  harnesses: HarnessDef[];
  hiddenHarnesses: Set<string>;
  onToggleHarness: (id: string) => void;
  query: string;
  onQueryChange: (value: string) => void;
  onlyAlive: boolean;
  onOnlyAliveChange: (value: boolean) => void;
  muted: boolean;
  onToggleMute: () => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  connected: boolean;
  view: 'dashboard' | 'history';
  onViewChange: (v: 'dashboard' | 'history') => void;
  searchRef: RefObject<HTMLInputElement>;
}

export function TopBar({
  harnesses,
  hiddenHarnesses,
  onToggleHarness,
  query,
  onQueryChange,
  onlyAlive,
  onOnlyAliveChange,
  muted,
  onToggleMute,
  theme,
  onToggleTheme,
  connected,
  view,
  onViewChange,
  searchRef,
}: TopBarProps): JSX.Element {
  const { t, lang, setLang } = useI18n();

  const cycleLang = (): void => {
    const next = LANGS[(LANGS.indexOf(lang) + 1) % LANGS.length];
    setLang(next);
  };

  return (
    <header className="flex h-11 shrink-0 items-center gap-4 border-b px-4">
      <h1 className="text-sm font-semibold tracking-tight">agmon</h1>

      <div className="flex items-center gap-2">
        {harnesses.map((h) => {
          const hidden = hiddenHarnesses.has(h.id);
          return (
            <Badge
              key={h.id}
              variant="outline"
              role="button"
              tabIndex={0}
              aria-pressed={!hidden}
              onClick={() => onToggleHarness(h.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onToggleHarness(h.id);
                }
              }}
              className={cn(
                'cursor-pointer gap-1.5 font-normal text-muted-foreground select-none',
                hidden && 'line-through decoration-1 opacity-40',
              )}
            >
              <span className="size-2 rounded-full" style={{ background: h.color }} />
              {h.label}
            </Badge>
          );
        })}
      </div>

      <div className="relative w-[240px]">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={searchRef}
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder={t('topbar.searchPlaceholder')}
          className="h-7 pl-8 text-xs"
        />
      </div>

      <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground select-none">
        <Switch checked={onlyAlive} onCheckedChange={onOnlyAliveChange} />
        {t('topbar.onlyAlive')}
      </label>

      <div className="ml-auto flex items-center gap-1">
        <Button
          variant={view === 'dashboard' ? 'secondary' : 'ghost'}
          size="icon"
          className="size-7"
          onClick={() => onViewChange('dashboard')}
          title={t('topbar.dashboard')}
          aria-label={t('topbar.viewDashboard')}
          aria-pressed={view === 'dashboard'}
        >
          <LayoutDashboard className="size-4" />
        </Button>
        <Button
          variant={view === 'history' ? 'secondary' : 'ghost'}
          size="icon"
          className="size-7"
          onClick={() => onViewChange('history')}
          title={t('topbar.history')}
          aria-label={t('topbar.viewHistory')}
          aria-pressed={view === 'history'}
        >
          <History className="size-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={onToggleMute}
          title={muted ? t('topbar.notificationsMuted') : t('topbar.notificationsOn')}
          aria-label={muted ? t('topbar.unmute') : t('topbar.mute')}
        >
          {muted ? <BellOff className="size-4" /> : <Bell className="size-4" />}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={onToggleTheme}
          title={theme === 'dark' ? t('topbar.lightTheme') : t('topbar.darkTheme')}
          aria-label={theme === 'dark' ? t('topbar.useLightTheme') : t('topbar.useDarkTheme')}
        >
          {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-[11px] font-medium"
          onClick={cycleLang}
          title={t('topbar.language')}
          aria-label={t('topbar.language')}
        >
          {lang.slice(0, 2).toUpperCase()}
        </Button>
        <Badge
          variant={connected ? 'secondary' : 'destructive'}
          className="w-[104px] justify-center font-normal"
        >
          {connected ? t('topbar.connected') : t('topbar.reconnecting')}
        </Badge>
      </div>
    </header>
  );
}
