// Cloudflare Access sign-in, checked again in the Worker. Access guards a host at the edge; the
// Worker verifies its signed token (`Cf-Access-Jwt-Assertion`) on every request, so a route stays
// closed even if the Access application is misconfigured or a request reached the Worker some
// other way. No dependencies: Web Crypto and fetch only, so it runs in a Worker, Bun or Node.

export interface AccessConfig {
  /** e.g. `columenlabs.cloudflareaccess.com` */
  teamDomain: string;
  /** The Access application's AUD tag, or several applications' tags (one Worker on several hosts). */
  aud: string | string[];
  /**
   * Told when the signing keys could not be loaded, so a refusal that is not the token's fault can
   * be logged. The request is still refused unless a key already held verifies it.
   */
  onKeysError?: (error: unknown) => void;
}

export interface AccessIdentity {
  email?: string;
  sub: string;
  /** Service-token client ID (`common_name`) when an Access service token, not a person, signed in. */
  serviceToken?: string;
}

interface Jwk {
  kid: string;
  kty: string;
  [field: string]: unknown;
}

const b64urlToBytes = (s: string): Uint8Array<ArrayBuffer> => {
  const b64 = s
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(s.length / 4) * 4, '=');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const decodeJson = <T>(s: string): T => JSON.parse(new TextDecoder().decode(b64urlToBytes(s))) as T;

/** The header Access puts its signed token in. */
export const ACCESS_HEADER = 'cf-access-jwt-assertion';

/** A request's Access token, if it has one. */
export const accessToken = (request: Request) => request.headers.get(ACCESS_HEADER) ?? undefined;

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

/** How long the signing keys are trusted before they are fetched again (ms). */
const KEYS_MS = 60 * 60_000;
/**
 * How long a fetch of the signing keys may take (ms). A key fetch sits in front of every request, so
 * one that hangs (an Access or network incident) must never hold them: past this it fails, and the
 * keys already held keep verifying.
 */
export const ACCESS_CERTS_MS = 3_000;
/** After a finished fetch, a token naming a key id we do not hold waits this long (ms) for another, so bad tokens cannot flood the endpoint. */
const UNKNOWN_KID_MS = 10_000;
/** A background refresh of keys already held starts at most this often (ms). */
const REFRESH_MS = 10_000;

/**
 * Verifies Access tokens against the team's signing keys (fetched from
 * `https://<teamDomain>/cdn-cgi/access/certs`, kept an hour, fetched again for an unknown key id):
 * RS256 only, the audience one of `aud`, the issuer the team, not expired and not before its time.
 * Keep one per isolate so the keys are fetched once.
 *
 * The key fetch never holds a request for long: it gives up after `ACCESS_CERTS_MS`, and when the
 * hour is up the keys already held keep verifying while new ones load in the background. Only a
 * token signed by a key never seen waits for a fetch, and fails (null) if that fetch fails.
 *
 * Every request that needs keys makes its own fetch; only the finished keys are shared. In a Worker a
 * promise belongs to the request that made it: when that request ends early (its page was closed),
 * the promise never settles, and every other request awaiting it throws or hangs, so one shared
 * fetch could refuse good tokens for as long as the isolate lived.
 */
export class AccessVerifier {
  private keys: { at: number; keys: Map<string, CryptoKey> } | undefined;
  /** When a fetch of the keys last finished, whether it worked or not. */
  private finished = Number.NEGATIVE_INFINITY;
  /** When a background refresh last started. */
  private refreshed = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly cfg: AccessConfig,
    private readonly fetchImpl: FetchFn = (u, init) => fetch(u, init),
    private readonly now: () => number = Date.now,
  ) {}

  /** Fetches the keys for this request; bounded by ACCESS_CERTS_MS. */
  private async load(): Promise<void> {
    try {
      const res = await this.fetchImpl(`https://${this.cfg.teamDomain}/cdn-cgi/access/certs`, {
        signal: AbortSignal.timeout(ACCESS_CERTS_MS),
      });
      if (!res.ok) throw new Error(`access certs ${res.status}`);
      const { keys } = (await res.json()) as { keys: Jwk[] };
      const map = new Map<string, CryptoKey>();
      for (const k of keys) {
        map.set(
          k.kid,
          await crypto.subtle.importKey(
            'jwk',
            // JWK from Access's certs endpoint; the lib's JsonWebKey type isn't in scope here.
            k as never,
            { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
            false,
            ['verify'],
          ),
        );
      }
      this.keys = { at: this.now(), keys: map };
    } catch (error) {
      this.cfg.onKeysError?.(error);
      throw error;
    } finally {
      this.finished = this.now();
    }
  }

  private async keyFor(kid: string): Promise<CryptoKey | undefined> {
    const held = this.keys?.keys.get(kid);
    if (held) {
      // Past the hour: keep verifying with the key held while fresh ones load (a refresh that failed
      // or ended with its request is tried again on a later one).
      const now = this.now();
      if (this.keys && now - this.keys.at >= KEYS_MS && now - this.refreshed >= REFRESH_MS) {
        this.refreshed = now;
        this.load().catch(() => {});
      }
      return held;
    }
    // A key never seen: fetch the keys, unless a fetch just finished without naming it.
    if (this.keys && this.now() - this.finished < UNKNOWN_KID_MS) return undefined;
    await this.load();
    return this.keys?.keys.get(kid);
  }

  /** Returns the identity, or null when the token is missing/invalid. */
  async verify(token: string | undefined): Promise<AccessIdentity | null> {
    if (!token) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [h, p, s] = parts as [string, string, string];
    try {
      const header = decodeJson<{ alg: string; kid: string }>(h);
      if (header.alg !== 'RS256') return null;
      const key = await this.keyFor(header.kid);
      if (!key) return null;
      const ok = await crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        key,
        b64urlToBytes(s),
        new Uint8Array(new TextEncoder().encode(`${h}.${p}`)),
      );
      if (!ok) return null;
      const claims = decodeJson<{
        aud: string | string[];
        iss: string;
        exp: number;
        nbf?: number;
        sub: string;
        email?: string;
        common_name?: string;
      }>(p);
      const nowS = this.now() / 1000;
      const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      const mine = Array.isArray(this.cfg.aud) ? this.cfg.aud : [this.cfg.aud];
      if (!auds.some((a) => mine.includes(a))) return null;
      if (claims.iss !== `https://${this.cfg.teamDomain}`) return null;
      if (claims.exp < nowS || (claims.nbf !== undefined && claims.nbf > nowS + 60)) return null;
      return {
        sub: claims.sub,
        email: claims.email,
        // Service tokens carry no email; `common_name` is the token's client ID.
        ...(claims.email || !claims.common_name ? {} : { serviceToken: claims.common_name }),
      };
    } catch {
      return null;
    }
  }
}
