export const en = {
  'topbar.searchPlaceholder': 'search pid, command, cwd…',
  'topbar.onlyAlive': 'only alive',
  'topbar.dashboard': 'dashboard',
  'topbar.viewDashboard': 'view dashboard',
  'topbar.history': 'history',
  'topbar.viewHistory': 'view history',
  'topbar.notificationsMuted': 'notifications muted',
  'topbar.notificationsOn': 'notifications on',
  'topbar.unmute': 'unmute notifications',
  'topbar.mute': 'mute notifications',
  'topbar.lightTheme': 'light theme',
  'topbar.darkTheme': 'dark theme',
  'topbar.useLightTheme': 'switch to light theme',
  'topbar.useDarkTheme': 'switch to dark theme',
  'topbar.connected': 'connected',
  'topbar.reconnecting': 'reconnecting…',
  'topbar.language': 'switch language',

  'projects.pin': 'pin project',
  'projects.unpin': 'unpin project',

  'layout.resizeHint': 'drag to resize · double click restores',

  'graph.emptyTitle': 'No harness detected.',
  'graph.emptyHint': 'Start a claude / codex / opencode / kimi and it shows up here in ~2s.',
  'graph.noMatches': 'No process matches the current filters.',
  'graph.logsAvailable': 'logs available (wrapper)',
  'graph.noLogs': 'no logs — started outside the wrapper',
  'graph.ended': 'ended',
  'graph.activityDot': '{state} · active {duration}',

  'panel.close': 'close panel',
  'panel.ended': 'ended {time}',
  'panel.uptime': 'uptime {value}',
  'panel.activeIdle': 'active {active} · idle {idle}',
  'panel.linesPerMin': '{count} lines/min',
  'panel.copyCmdline': 'copy cmdline',
  'panel.openLogDir': 'open logs folder',
  'panel.compare': 'compare',
  'panel.export': 'export',
  'panel.kill': 'kill',
  'panel.subprocesses': 'subprocesses ({count})',
  'panel.unpinCompare': 'unpin comparison',
  'panel.selectOtherNode': 'select another node to compare',
  'panel.cmdCopied': 'command line copied',
  'panel.cmdCopyFailed': 'could not copy the command line',

  'dialog.killTitle': 'Kill PID {pid}?',
  'dialog.killDescription':
    'This kills the whole process tree (taskkill /T /F): the harness and every child subprocess die immediately, with no chance to save state.',
  'dialog.cancel': 'cancel',
  'dialog.confirmKill': 'kill',

  'logs.searchPlaceholder': 'search the logs…',
  'logs.autoScroll': 'auto-scroll',
  'logs.empty': '(no lines yet)',
  'logs.noWrapper': 'No logs for this process — it was started outside the wrapper.',
  'logs.noWrapperHint': 'To capture logs, start it with',
  'logs.noWrapperHintOr': 'or',

  'history.filterPlaceholder': 'filter by command, project, pid…',
  'history.empty': 'no sessions recorded yet — finished agent sessions show up here',
  'history.colHarness': 'harness',
  'history.colPid': 'pid',
  'history.colStarted': 'started',
  'history.colDuration': 'duration',
  'history.colProject': 'project',
  'history.colCommand': 'command',
  'history.colActions': 'actions',
  'history.openLog': 'open log',
  'history.exportTitle': 'export session (zip)',
  'history.exportAria': 'export session',

  'activity.active': 'active',
  'activity.idle': 'idle',
  'activity.idle-long': 'idle for long',

  'anomaly.cpu-idle': 'CPU idle for a long time',
  'anomaly.cpu-idle.detail': 'no CPU usage for several minutes — it may be waiting for input',
  'anomaly.ram-growth': 'RAM growing continuously',
  'anomaly.ram-growth.detail': 'RAM usage growing continuously',

  'toasts.started': '{harness} started · PID {pid}',
  'toasts.ended': '{harness} exited · PID {pid}',
  'toasts.anomaly': '{harness} · PID {pid}: {detail}',
  'toasts.disconnected': 'No connection to the backend — try again in a moment.',

  'ack.kill.done': 'Process {harness} (PID {pid}) terminated.',
  'ack.kill.notFound': 'PID {pid} does not match any tracked live process.',
  'ack.kill.failed': 'Failed to terminate PID {pid}: {error}',
  'ack.openLogDir.selected': 'Log file revealed in the file manager.',
  'ack.openLogDir.opened': 'Logs folder opened.',
} as const;

export type DictKey = keyof typeof en;

/** Every language must define exactly the keys of `en` — a missing one fails typecheck. */
export type Dict = Record<DictKey, string>;
