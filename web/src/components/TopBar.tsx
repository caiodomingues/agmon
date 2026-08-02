import type { RefObject } from 'react';
import { Bell, BellOff, History, LayoutDashboard, Moon, Search, Sun } from 'lucide-react';
import type { HarnessDef } from '@/types';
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
          placeholder="buscar pid, comando, cwd…"
          className="h-7 pl-8 text-xs"
        />
      </div>

      <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground select-none">
        <Switch checked={onlyAlive} onCheckedChange={onOnlyAliveChange} />
        só vivos
      </label>

      <div className="ml-auto flex items-center gap-1">
        <Button
          variant={view === 'dashboard' ? 'secondary' : 'ghost'}
          size="icon"
          className="size-7"
          onClick={() => onViewChange('dashboard')}
          title="dashboard"
          aria-label="ver dashboard"
          aria-pressed={view === 'dashboard'}
        >
          <LayoutDashboard className="size-4" />
        </Button>
        <Button
          variant={view === 'history' ? 'secondary' : 'ghost'}
          size="icon"
          className="size-7"
          onClick={() => onViewChange('history')}
          title="histórico"
          aria-label="ver histórico"
          aria-pressed={view === 'history'}
        >
          <History className="size-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={onToggleMute}
          title={muted ? 'notificações silenciadas' : 'notificações ativas'}
          aria-label={muted ? 'ativar notificações' : 'silenciar notificações'}
        >
          {muted ? <BellOff className="size-4" /> : <Bell className="size-4" />}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={onToggleTheme}
          title={theme === 'dark' ? 'tema claro' : 'tema escuro'}
          aria-label={theme === 'dark' ? 'usar tema claro' : 'usar tema escuro'}
        >
          {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
        </Button>
        <Badge
          variant={connected ? 'secondary' : 'destructive'}
          className="w-[104px] justify-center font-normal"
        >
          {connected ? 'conectado' : 'reconectando…'}
        </Badge>
      </div>
    </header>
  );
}
