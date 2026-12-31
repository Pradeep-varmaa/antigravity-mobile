export type SessionStatus = 'running' | 'idle' | 'waiting' | 'stopped';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  timestamp: number;
}

export interface ProjectSummary {
  id: string;              // unique identifier
  name: string;            // folder name
  path: string;            // absolute path on host PC
  framework?: string;      // e.g. "Next.js", "Vite", "Node", "Python", "Rust", "Go"
  gitBranch?: string;      // e.g. "main", "dev"
  hasGitChanges?: boolean; // uncommitted changes indicator
  devPort?: number;        // e.g. 3000
  lastModified: number;    // timestamp
  activeSessions: number;  // count of running agy sessions
  isFavorite?: boolean;    // pinned
}

export interface SessionInfo {
  id: string;
  projectId: string;
  projectName: string;
  projectPath: string;
  title: string;
  status: SessionStatus;
  createdAt: number;
  lastActiveAt: number;
  previewUrl?: string;
  conversationId?: string;
}

// Client -> Server events
export type ClientEvent =
  | { type: 'prompt'; text: string; sessionId?: string }
  | { type: 'key'; key: 'ctrl_c' | 'esc' | 'tab' | 'up' | 'down' | 'enter'; sessionId?: string }
  | { type: 'resize'; cols: number; rows: number; sessionId?: string }
  | { type: 'approve'; choice: 'y' | 'n'; sessionId?: string; approvalId?: string }
  | { type: 'interrupt'; sessionId?: string }
  | { type: 'list_projects'; refresh?: boolean }
  | { type: 'create_session'; projectId?: string; projectPath?: string; title?: string }
  | { type: 'attach_session'; sessionId: string; lastSeq?: number }
  | { type: 'kill_session'; sessionId: string }
  | { type: 'list_sessions' };

// Events associated with a specific session timeline (buffered and replayed)
export type SessionStreamEvent =
  | { type: 'output'; sessionId: string; data: string; seq: number }
  | { type: 'message'; sessionId: string; message: ChatMessage; seq: number }
  | { type: 'status'; sessionId: string; state: SessionStatus; reason?: string; prompt?: string; approvalId?: string; seq: number }
  | { type: 'preview_ready'; sessionId: string; port: number; url: string; seq: number };

export type DistributiveOmit<T, K extends keyof any> = T extends any ? Omit<T, K> : never;
export type SessionStreamInput = DistributiveOmit<SessionStreamEvent, 'seq'>;

// Global server -> client events
export type ServerEvent =
  | SessionStreamEvent
  | { type: 'projects_list'; projects: ProjectSummary[] }
  | { type: 'session_list'; sessions: SessionInfo[] }
  | { type: 'session_created'; session: SessionInfo }
  | { type: 'error'; sessionId?: string; code: string; message: string };

export const KEY_SEQUENCES: Record<string, string> = {
  ctrl_c: '\x03',
  esc: '\x1b',
  tab: '\t',
  up: '\x1b[A',
  down: '\x1b[B',
  enter: '\r\n',
};
