/**
 * Apps outside this one: each keeps its own sign-in list (an identity proxy's policy, another
 * service's members), and People turns a person on or off there. The list itself stays the one
 * truth: it is read on every open and never copied, so what the screens show is who gets in.
 *
 * Unlike the app's own scopes, a role gives nothing here: a person is on a list or is not.
 */
import {
  type Grant,
  type Person,
  type Scope,
  levelLabel,
  levelsOf,
} from '@columenlabs/lumen-ui-types/people';

export interface OutsideApps {
  /** One scope per app, with two levels: off, then on. Name the people who must never be turned
   *  off in `locked`. */
  scopes: readonly Scope[];
  /** Who is on each app's list now (scope id → emails). An app whose list could not be read gives
   *  why instead: its row says so rather than showing Off. */
  held: (req: Request) => Promise<Record<string, readonly string[] | { error: string }>>;
  /** Puts these people on one app's list, or takes them off (and ends their sessions there).
   *  Null when it is done, else why not. Someone already there, or already gone, is not a failure. */
  set: (
    req: Request,
    scope: string,
    emails: readonly string[],
    on: boolean,
  ) => Promise<string | null>;
}

const UNREAD = 'Its sign-in list could not be read';

export function outsideApps(o: OutsideApps | undefined) {
  const scopes = (o?.scopes ?? []).map((s) => ({ ...s, listed: true }));
  const scopeOf = (id: string) => scopes.find((s) => s.id === id);
  const off = (s: Scope) => levelsOf(s)[0]?.id ?? 'none';
  const on = (s: Scope) => levelsOf(s)[1]?.id ?? off(s);
  const isOn = (g: Grant) => {
    const s = scopeOf(g.scope);
    return !!s && g.level !== off(s);
  };

  const read = async (req: Request) => {
    if (!o) return {};
    try {
      return await o.held(req);
    } catch {
      return Object.fromEntries(scopes.map((s) => [s.id, { error: UNREAD }]));
    }
  };

  const set = async (req: Request, s: Scope, emails: readonly string[], to: boolean) => {
    try {
      return (await o?.set(req, s.id, emails, to)) ?? null;
    } catch {
      return `${s.name} could not be changed.`;
    }
  };

  return {
    scopes,

    /** A change's grants, the app's own apart from the ones on outside apps. */
    split(grants: readonly Grant[]) {
      return {
        own: grants.filter((g) => !scopeOf(g.scope)),
        out: grants.filter((g) => scopeOf(g.scope)),
      };
    },

    /** Why these grants on outside apps are refused for this person, or null. */
    check(id: string | null, grants: readonly Grant[]): string | null {
      for (const g of grants) {
        const s = scopeOf(g.scope);
        if (!s) continue;
        if (!levelsOf(s).some((l) => l.id === g.level)) return `${s.name} has no level ${g.level}.`;
        if (g.resource !== undefined) return `${s.name} has no resources.`;
        if (id && !isOn(g) && s.locked?.includes(id))
          return `${id} always keeps their access to ${s.name}.`;
      }
      return null;
    },

    /** The people with their outside apps among their grants, and those apps' scopes. */
    async join(req: Request, people: readonly Person[]) {
      const held = await read(req);
      const lists = new Map<string, Set<string>>();
      const seen = scopes.map((s) => {
        const h = held[s.id] ?? { error: UNREAD };
        if ('error' in h) return { ...s, unavailable: h.error };
        lists.set(s.id, new Set(h.map((e) => e.toLowerCase())));
        return s;
      });
      return {
        scopes: seen as Scope[],
        people: people.map((p) => ({
          ...p,
          grants: [
            ...p.grants,
            ...scopes
              .filter((s) => lists.get(s.id)?.has(p.id))
              .map((s) => ({ scope: s.id, level: on(s) })),
          ],
        })),
      };
    },

    /** One person's grants on outside apps, for an email's words; none when a list can't be read. */
    async of(req: Request, person: Person): Promise<Grant[]> {
      if (!scopes.length) return [];
      const [p] = (await this.join(req, [person])).people;
      return (p?.grants ?? []).filter((g) => scopeOf(g.scope));
    },

    /** Applies the grants to these people: which took, in words too, and what failed. */
    async apply(req: Request, emails: readonly string[], grants: readonly Grant[]) {
      const done: string[] = [];
      const applied: Grant[] = [];
      const failed: string[] = [];
      for (const g of grants) {
        const s = scopeOf(g.scope);
        if (!s) continue;
        const bad = emails.length ? await set(req, s, emails, isOn(g)) : null;
        if (bad) failed.push(bad);
        else {
          applied.push(g);
          done.push(`${s.name} ${levelLabel(s, g.level)}`);
        }
      }
      return { done, applied, failed };
    },

    /** Takes one person off every outside app; why it could not be done, or null. */
    async clear(req: Request, id: string): Promise<string | null> {
      const all = await Promise.all(
        scopes.filter((s) => !s.locked?.includes(id)).map((s) => set(req, s, [id], false)),
      );
      return all.filter(Boolean).join(' ') || null;
    },

    isOn,
  };
}
