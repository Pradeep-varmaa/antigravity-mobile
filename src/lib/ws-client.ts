import { ClientEvent, ServerEvent } from '../../packages/protocol/src';

export type EventCallback = (event: ServerEvent) => void;
export type StatusCallback = (connected: boolean, url: string) => void;

export class AgyWebSocketClient {
  private ws: WebSocket | null = null;
  public url: string;
  private listeners: Set<EventCallback> = new Set();
  private statusListeners: Set<StatusCallback> = new Set();
  private reconnectTimer: NodeJS.Timeout | null = null;
  private isExplicitlyClosed: boolean = false;
  private lastSeqMap: Map<string, number> = new Map();
  private errorLogged: boolean = false;
  public isConnected: boolean = false;

  constructor(serverUrl?: string) {
    if (serverUrl) {
      this.url = serverUrl;
    } else if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('agy_server_url');
      if (saved) {
        this.url = saved;
      } else {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const host = window.location.hostname || 'localhost';
        this.url = `${protocol}//${host}:4040`;
      }
    } else {
      this.url = 'ws://localhost:4040';
    }
  }

  public setServerUrl(newUrl: string): void {
    this.url = newUrl;
    if (typeof window !== 'undefined') {
      localStorage.setItem('agy_server_url', newUrl);
    }
    this.reconnect();
  }

  public connect(authToken?: string): void {
    if (typeof window === 'undefined') return;
    this.isExplicitlyClosed = false;

    const token = authToken || (typeof window !== 'undefined' ? localStorage.getItem('agy_auth_token') || '' : '');
    let finalUrl = this.url;

    if (token) {
      try {
        const parsed = new URL(this.url);
        parsed.searchParams.set('token', token);
        finalUrl = parsed.toString();
      } catch {
        finalUrl = `${this.url}?token=${encodeURIComponent(token)}`;
      }
    }

    try {
      this.ws = new WebSocket(finalUrl);

      this.ws.onopen = () => {
        this.isConnected = true;
        this.errorLogged = false;
        this.emitStatus(true);
      };

      this.ws.onmessage = (msgEvent) => {
        try {
          const event = JSON.parse(msgEvent.data) as ServerEvent;
          if ('sessionId' in event && 'seq' in event && event.sessionId) {
            this.lastSeqMap.set(event.sessionId, event.seq);
          }
          this.emit(event);
        } catch (err) {
          console.error('Failed to parse WebSocket message:', err);
        }
      };

      this.ws.onclose = (ev) => {
        this.isConnected = false;
        this.emitStatus(false);

        // If 4401 or auth rejection, clear invalid token so user is asked to re-login
        if (ev.code === 4401 || ev.reason?.includes('Unauthorized')) {
          this.clearAuth();
          return;
        }

        if (!this.isExplicitlyClosed) {
          this.scheduleReconnect();
        }
      };

      this.ws.onerror = () => {
        if (!this.errorLogged) {
          console.warn(`[agy-mobile] Cannot reach server at ${this.url}. Retrying...`);
          this.errorLogged = true;
        }
        this.ws?.close();
      };
    } catch {
      this.isConnected = false;
      this.emitStatus(false);
      this.scheduleReconnect();
    }
  }

  public clearAuth(): void {
    if (typeof window !== 'undefined') {
      localStorage.removeItem('agy_auth_token');
      localStorage.removeItem('agy_auth_email');
    }
    this.isExplicitlyClosed = true;
    this.ws?.close();
  }

  public reconnect(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    try {
      this.ws?.close();
    } catch {}
    this.connect();
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.connect();
    }, 2500);
  }

  public send(event: ClientEvent): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(event));
    }
  }

  public subscribe(cb: EventCallback): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  public onStatusChange(cb: StatusCallback): () => void {
    this.statusListeners.add(cb);
    cb(this.isConnected, this.url);
    return () => {
      this.statusListeners.delete(cb);
    };
  }

  private emit(event: ServerEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (err) {
        console.error('Error in event listener:', err);
      }
    }
  }

  private emitStatus(connected: boolean): void {
    for (const listener of this.statusListeners) {
      try {
        listener(connected, this.url);
      } catch (err) {
        console.error('Error in status listener:', err);
      }
    }
  }

  public attachSession(sessionId: string): void {
    const lastSeq = this.lastSeqMap.get(sessionId) || 0;
    this.send({
      type: 'attach_session',
      sessionId,
      lastSeq,
    });
  }

  public createSession(projectId?: string, projectPath?: string, title?: string): void {
    this.send({
      type: 'create_session',
      projectId,
      projectPath,
      title,
    });
  }

  public listProjects(refresh: boolean = false): void {
    this.send({
      type: 'list_projects',
      refresh,
    });
  }

  public close(): void {
    this.isExplicitlyClosed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.ws?.close();
  }
}
