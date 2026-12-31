import crypto from 'node:crypto';

export interface UserSession {
  email: string;
  token: string;
  createdAt: number;
}

// Wrong-PIN limits. These are global rather than per IP, so an attacker cannot
// get more guesses by switching addresses. Token / QR login is never locked out.
const MAX_PIN_FAILURES = 5;
const BASE_LOCKOUT_MS = 60_000;
const MAX_LOCKOUT_MS = 60 * 60_000;

function secretsMatch(a: string, b: string): boolean {
  const digest = (s: string) => crypto.createHash('sha256').update(s).digest();
  return crypto.timingSafeEqual(digest(a), digest(b));
}

export class AuthManager {
  private pinFailures = 0;
  private pinLockedUntil = 0;
  private secretToken: string;
  private defaultEmail: string;
  private pinCode: string;
  private activeSessions: Map<string, UserSession> = new Map();

  constructor(token?: string) {
    this.secretToken = token || process.env.AGY_AUTH_TOKEN || crypto.randomBytes(16).toString('hex');
    this.defaultEmail = process.env.AGY_USER_EMAIL || 'developer@local';
    // Generate a memorable 6-digit passcode for quick mobile entry
    this.pinCode = process.env.AGY_PIN || String(crypto.randomInt(100000, 1000000));

    // Store the master token session
    this.activeSessions.set(this.secretToken, {
      email: this.defaultEmail,
      token: this.secretToken,
      createdAt: Date.now(),
    });
  }

  public getToken(): string {
    return this.secretToken;
  }

  public getEmail(): string {
    return this.defaultEmail;
  }

  public getPin(): string {
    return this.pinCode;
  }

  /** Seconds until PIN login is allowed again, or 0 if it is not locked. */
  public getPinLockoutSeconds(): number {
    return Math.max(0, Math.ceil((this.pinLockedUntil - Date.now()) / 1000));
  }

  private verifyPin(pin: string): boolean {
    // While locked, even the correct PIN is refused so guesses reveal nothing
    if (this.getPinLockoutSeconds() > 0) return false;

    if (secretsMatch(pin, this.pinCode)) {
      this.pinFailures = 0;
      return true;
    }

    this.pinFailures += 1;
    if (this.pinFailures >= MAX_PIN_FAILURES) {
      // Each further failure doubles the wait, up to the maximum
      const lockout = BASE_LOCKOUT_MS * 2 ** (this.pinFailures - MAX_PIN_FAILURES);
      this.pinLockedUntil = Date.now() + Math.min(lockout, MAX_LOCKOUT_MS);
    }
    return false;
  }

  public verifyCredentials(email: unknown, keyOrPin: unknown): UserSession | null {
    const trimmedKey = typeof keyOrPin === 'string' ? keyOrPin.trim() : '';
    if (!trimmedKey) return null;

    if (secretsMatch(trimmedKey, this.secretToken) || this.verifyPin(trimmedKey)) {
      // Issue session token
      const sessionToken = crypto.randomBytes(24).toString('hex');
      const session: UserSession = {
        email: typeof email === 'string' && email ? email : this.defaultEmail,
        token: sessionToken,
        createdAt: Date.now(),
      };
      this.activeSessions.set(sessionToken, session);
      return session;
    }
    return null;
  }

  public verifyToken(token?: string): boolean {
    if (!token) return false;
    const trimmed = token.trim();
    return this.activeSessions.has(trimmed) || trimmed === this.secretToken;
  }

  public getSession(token?: string): UserSession | null {
    if (!token) return null;
    return this.activeSessions.get(token.trim()) || null;
  }
}
