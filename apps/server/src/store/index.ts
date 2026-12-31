import path from 'node:path';
import fs from 'node:fs';

// Node 22+ built-in sqlite types
interface StatementSync {
  run(...params: unknown[]): { changes: number; lastInsertRowid: number };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

interface DatabaseSyncType {
  exec(sql: string): void;
  prepare(sql: string): StatementSync;
  close(): void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let DatabaseSyncClass: any;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const sqlite = require('node:sqlite');
  DatabaseSyncClass = sqlite.DatabaseSync;
} catch {
  // In case node:sqlite is loaded via ESM import
}

export interface StoredSession {
  id: string;
  projectId: string;
  projectName: string;
  projectPath: string;
  title: string;
  status: string;
  createdAt: number;
  lastActiveAt: number;
  previewUrl?: string;
  conversationId?: string;
}

export interface StoredEvent {
  id?: number;
  sessionId: string;
  seq: number;
  type: string;
  payload: string;
  createdAt: number;
}

export interface PushSubscriptionData {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  createdAt: number;
}

export interface HistorySearchResult {
  session: StoredSession;
  snippet?: string;
  matchedField: 'title' | 'project' | 'content';
}

export class Store {
  private db: DatabaseSyncType;

  constructor(dbPath?: string) {
    const finalPath = dbPath || path.join(process.cwd(), 'agy-mobile.sqlite');
    const dir = path.dirname(finalPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    if (!DatabaseSyncClass) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const sqlite = require('node:sqlite');
      DatabaseSyncClass = sqlite.DatabaseSync;
    }

    this.db = new DatabaseSyncClass(finalPath);
    this.initTables();
  }

  private initTables(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE,
        framework TEXT,
        git_branch TEXT,
        dev_port INTEGER,
        is_favorite INTEGER DEFAULT 0,
        last_modified INTEGER
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        project_name TEXT NOT NULL,
        project_path TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT DEFAULT 'idle',
        created_at INTEGER NOT NULL,
        last_active_at INTEGER NOT NULL,
        preview_url TEXT,
        conversation_id TEXT
      );

      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        type TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_events_session_seq ON events(session_id, seq);

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id TEXT PRIMARY KEY,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);

    try {
      this.db.exec(`ALTER TABLE sessions ADD COLUMN conversation_id TEXT;`);
    } catch {}
  }

  // Session operations
  public saveSession(session: StoredSession): void {
    const stmt = this.db.prepare(`
      INSERT INTO sessions (id, project_id, project_name, project_path, title, status, created_at, last_active_at, preview_url, conversation_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        status = excluded.status,
        last_active_at = excluded.last_active_at,
        preview_url = excluded.preview_url,
        conversation_id = excluded.conversation_id
    `);
    stmt.run(
      session.id,
      session.projectId,
      session.projectName,
      session.projectPath,
      session.title,
      session.status,
      session.createdAt,
      session.lastActiveAt,
      session.previewUrl ?? null,
      session.conversationId ?? null
    );
  }

  public getSession(id: string): StoredSession | null {
    const stmt = this.db.prepare(`SELECT * FROM sessions WHERE id = ?`);
    const row = stmt.get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return this.mapSessionRow(row);
  }

  public listSessions(): StoredSession[] {
    const stmt = this.db.prepare(`SELECT * FROM sessions ORDER BY last_active_at DESC`);
    const rows = stmt.all() as Record<string, unknown>[];
    return rows.map((r) => this.mapSessionRow(r));
  }

  public deleteSession(id: string): void {
    const stmt = this.db.prepare(`DELETE FROM sessions WHERE id = ?`);
    stmt.run(id);
    const delEvents = this.db.prepare(`DELETE FROM events WHERE session_id = ?`);
    delEvents.run(id);
  }

  // Events operations
  public appendEvent(event: StoredEvent): void {
    const stmt = this.db.prepare(`
      INSERT INTO events (session_id, seq, type, payload, created_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    stmt.run(event.sessionId, event.seq, event.type, event.payload, event.createdAt);
  }

  /** Highest event number stored for a session, or 0 if it has none. */
  public getLastSeq(sessionId: string): number {
    const stmt = this.db.prepare(`SELECT MAX(seq) AS last FROM events WHERE session_id = ?`);
    const row = stmt.get(sessionId) as { last: number | null } | undefined;
    return row?.last ?? 0;
  }

  /** The newest `limit` events after `afterSeq`, oldest first. */
  public getEventsAfter(sessionId: string, afterSeq: number, limit: number = 500): StoredEvent[] {
    const stmt = this.db.prepare(`
      SELECT * FROM events
      WHERE session_id = ? AND seq > ?
      ORDER BY seq DESC
      LIMIT ?
    `);
    const rows = stmt.all(sessionId, afterSeq, limit) as Record<string, unknown>[];
    return rows.reverse().map((r) => ({
      id: r.id as number,
      sessionId: r.session_id as string,
      seq: r.seq as number,
      type: r.type as string,
      payload: r.payload as string,
      createdAt: r.created_at as number,
    }));
  }

  // Server settings
  public getSetting(key: string): string | null {
    const row = this.db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key) as
      | { value: string }
      | undefined;
    return row?.value ?? null;
  }

  public setSetting(key: string, value: string): void {
    this.db
      .prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run(key, value);
  }

  // Push Subscription operations
  public savePushSubscription(sub: PushSubscriptionData): void {
    const stmt = this.db.prepare(`
      INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        created_at = excluded.created_at
    `);
    stmt.run(sub.id, sub.endpoint, sub.p256dh, sub.auth, sub.createdAt);
  }

  public removePushSubscription(endpoint: string): void {
    const stmt = this.db.prepare(`DELETE FROM push_subscriptions WHERE endpoint = ?`);
    stmt.run(endpoint);
  }

  public listPushSubscriptions(): PushSubscriptionData[] {
    const stmt = this.db.prepare(`SELECT * FROM push_subscriptions ORDER BY created_at DESC`);
    const rows = stmt.all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: r.id as string,
      endpoint: r.endpoint as string,
      p256dh: r.p256dh as string,
      auth: r.auth as string,
      createdAt: r.created_at as number,
    }));
  }

  // Unified History Search
  public searchHistory(query: string, limit: number = 30): HistorySearchResult[] {
    const trimmed = query.trim();
    if (!trimmed) return [];

    const likeQuery = `%${trimmed}%`;
    const results: HistorySearchResult[] = [];
    const seenSessionIds = new Set<string>();

    // 1. Search session titles and project names
    const titleStmt = this.db.prepare(`
      SELECT * FROM sessions
      WHERE title LIKE ? OR project_name LIKE ?
      ORDER BY last_active_at DESC
      LIMIT ?
    `);
    const sessionRows = titleStmt.all(likeQuery, likeQuery, limit) as Record<string, unknown>[];
    for (const row of sessionRows) {
      const session = this.mapSessionRow(row);
      seenSessionIds.add(session.id);
      results.push({
        session,
        matchedField: session.title.toLowerCase().includes(trimmed.toLowerCase()) ? 'title' : 'project',
      });
    }

    // 2. Search event output/messages for matching content
    if (results.length < limit) {
      const remainingLimit = limit - results.length;
      const eventStmt = this.db.prepare(`
        SELECT e.session_id, e.payload, s.id, s.project_id, s.project_name, s.project_path, s.title, s.status, s.created_at, s.last_active_at, s.preview_url
        FROM events e
        JOIN sessions s ON e.session_id = s.id
        WHERE e.payload LIKE ?
        GROUP BY e.session_id
        ORDER BY e.created_at DESC
        LIMIT ?
      `);
      const eventRows = eventStmt.all(likeQuery, remainingLimit) as Record<string, unknown>[];
      for (const row of eventRows) {
        const sId = row.session_id as string;
        if (seenSessionIds.has(sId)) continue;
        seenSessionIds.add(sId);

        const payloadStr = (row.payload as string) || '';
        const idx = payloadStr.toLowerCase().indexOf(trimmed.toLowerCase());
        const start = Math.max(0, idx - 40);
        const end = Math.min(payloadStr.length, idx + trimmed.length + 40);
        const snippet = (start > 0 ? '...' : '') + payloadStr.substring(start, end).replace(/[\r\n]+/g, ' ') + (end < payloadStr.length ? '...' : '');

        results.push({
          session: this.mapSessionRow(row),
          snippet,
          matchedField: 'content',
        });
      }
    }

    return results;
  }

  private mapSessionRow(row: Record<string, unknown>): StoredSession {
    return {
      id: row.id as string,
      projectId: row.project_id as string,
      projectName: row.project_name as string,
      projectPath: row.project_path as string,
      title: row.title as string,
      status: row.status as string,
      createdAt: row.created_at as number,
      lastActiveAt: row.last_active_at as number,
      previewUrl: (row.preview_url as string) || undefined,
      conversationId: (row.conversation_id as string) || undefined,
    };
  }
}
