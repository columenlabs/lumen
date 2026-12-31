# @columenlabs/lumen-people

Lumen's people, access and invites, server side: who may sign in, what each person may do in each part of an app, invites with a single-use link that expires, and an audit log of every change. It pairs with the People screens in `@columenlabs/lumen-ui/people`. No dependencies beyond `@columenlabs/lumen-ui-types`: Web Crypto, `Request` and `Response`, so it runs in a Worker, a Durable Object, Bun or Node.

- Source: https://github.com/columenlabs/lumen (`packages/people`). MIT.

## Install

```bash
bun add @columenlabs/lumen-people @columenlabs/lumen-ui-types
```

Pin both to the same exact version as the other Lumen packages.

## Scopes and levels

A scope is anything access is given on: an app, or a construct inside one (a folder, a collection). Each has its own ordered levels, lowest first (`None, View, Edit, Admin` when it names none). A person holds one level per scope; no grant is the lowest. Admins hold the top level everywhere; disabled people and expired invites hold the lowest.

```ts
import type { Scope } from '@columenlabs/lumen-ui-types/people';

export const SCOPES: Scope[] = [
  { id: 'tools', name: 'Tools' },
  { id: 'recipes', name: 'Recipes' },
  { id: 'collections', name: 'Collections', parent: 'recipes', resourceLabel: 'Collection' },
];
```

## The service

```ts
import { can, createPeople, doSql, sqlStore } from '@columenlabs/lumen-people';

// In a Durable Object, so the admin floor check and its write never interleave:
const people = createPeople({
  store: sqlStore(doSql(ctx.storage.sql)),   // or sqlStore(d1Sql(env.DB))
  scopes: SCOPES,
  fixedAdmins: ['owner@example.com'],        // always an active admin
  inviteDays: 7,
});

const person = await people.seen('a@example.com');   // on each sign-in: null = refuse
can(person, SCOPES[0], 'view', SCOPES);              // the one check a route makes
```

The rules it keeps:

- One active admin always; the built-in admins can never lose it.
- Only an admin invites, changes access or removes; refusals are logged too.
- An invite link is single use; only its SHA-256 hash is stored. Resend makes a new link and restarts the clock, revoke kills it. An invite past its life is refused at sign-in until resent.
- Every change is one audit event (who, what, when, from where), kept a year.

## The routes

```ts
import { peopleRoutes } from '@columenlabs/lumen-people/routes';

const routes = peopleRoutes({
  base: '/api/people',
  people: () => people,                                 // or a Durable Object stub
  actor: (req) => ({ email, admin, via: 'app' }),       // your verified caller
  scopes: SCOPES,
  appName: 'Example',
  link: (token) => `https://app.example.com/invite/${token}`,
  mailer: () => myMailer,                               // optional: (msg) => { ok, detail }
  onRemove: async (person) => { /* delete their data */ },
});

app.all('/api/people/*', (c) => routes(c.req.raw));
```

Without a mailer every invite returns its link to copy by hand; a failed send never undoes an invite.

`PUT /:id/access` sets the levels it is given and leaves the person's other grants alone. To take a level away, send the scope's lowest one; a grant left out stays as it is.

## Apps outside this one

Some apps are not part of this one but share its people: they sit behind an identity proxy or keep a member list of their own. `outside` puts them on the same screens, each as a scope with two levels, off then on:

```ts
peopleRoutes({
  // …
  outside: {
    scopes: [
      {
        id: 'wiki',
        name: 'Wiki',
        group: 'Outside this app',                      // the heading its row sits under
        levels: [{ id: 'none', label: 'Off' }, { id: 'on', label: 'On' }],
        locked: ['owner@example.com'],                  // can never be turned off here
      },
    ],
    held: async () => ({ wiki: await wikiEmails() }),   // or { wiki: { error: 'Why' } }
    set: async (req, scope, emails, on) => null,        // or why it failed
  },
});
```

- The app's own list is the one truth. It is read each time People opens and never copied; one that can't be read shows Unknown, and the rest of People still works. Bound both calls with a timeout.
- A role gives nothing here: an admin is on the list or is not.
- An invite opens the outside apps picked in it before the email goes. Disable, Remove and Revoke take the person off every one; Enable does not put them back. If a list can't be changed, Remove and Revoke stop before anything is removed.
- `set` should also end the person's sessions in that app when it takes them off, or they stay in until the session runs out.
- An invite that runs out does not take them off: their row still says On.
