import type { ClientMsg, ServerMsg } from './types';

export interface WsHandle {
  close(): void;
  /** Retorna false quando o socket não está aberto — o chamador dá o feedback. */
  send(msg: ClientMsg): boolean;
}

export function connectWs(
  onMessage: (msg: ServerMsg) => void,
  onStatus: (up: boolean) => void,
): WsHandle {
  let ws: WebSocket | null = null;
  let closed = false;
  let retryTimer: number | undefined;

  const connect = (): void => {
    ws = new WebSocket(`ws://${location.host}/ws`);
    ws.onopen = () => onStatus(true);
    ws.onmessage = (ev) => {
      try {
        onMessage(JSON.parse(ev.data as string) as ServerMsg);
      } catch {
        // ignore malformed frames
      }
    };
    ws.onclose = () => {
      onStatus(false);
      if (!closed) retryTimer = window.setTimeout(connect, 2000);
    };
    ws.onerror = () => ws?.close();
  };

  connect();

  return {
    close: () => {
      closed = true;
      window.clearTimeout(retryTimer);
      ws?.close();
    },
    send: (msg: ClientMsg) => {
      if (ws?.readyState !== WebSocket.OPEN) return false;
      ws.send(JSON.stringify(msg));
      return true;
    },
  };
}
