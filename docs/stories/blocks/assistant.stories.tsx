import { LumenShell, NavGroup, type SettingsSectionDef } from '@columenlabs/lumen-ui';
import type {
  AllowanceRequest,
  AssistantChat,
  AssistantEvent,
  AssistantStatus,
  ChatItem,
  DraftItem,
  StepItem,
} from '@columenlabs/lumen-ui-types/assistant';
import {
  type AssistantAdapter,
  type AssistantSource,
  assistantAdminSections,
  assistantSettingsSections,
  composeAssistant,
  selectionRef,
  useLumenAssistantDock,
} from '@columenlabs/lumen-ui/assistant';
import { Button } from '@columenlabs/lumen-ui/ui/button';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { BookOpenIcon, HomeIcon } from 'lucide-react';
import { useEffect, useState } from 'react';

const NOW = Date.UTC(2026, 9, 26, 17);
const wait = (ms = 300) => new Promise((r) => setTimeout(r, ms));

const NOTES = ['Launch plan', 'Q3 review', 'Hiring loop', 'Pricing ideas'];
const NOTES_SOURCE: AssistantSource = {
  id: 'notes',
  label: 'Notes',
  icon: BookOpenIcon,
  items: (q) =>
    NOTES.filter((n) => n.toLowerCase().includes(q.toLowerCase())).map((n) => ({
      id: n,
      label: n,
      detail: 'Note',
      ref: { kind: 'note', label: n },
    })),
};

const STATUS: AssistantStatus = {
  name: 'Helper',
  commands: [
    { name: 'find', about: 'Find notes about something', args: '<words>' },
    { name: 'tidy', about: 'Tidy the open note' },
  ],
  wait: null,
  admin: true,
  tier: 'fast',
  tiers: [
    {
      id: 'fast',
      label: 'Fast',
      about: 'Quick lookups and short answers',
      model: 'claude-haiku-5-5',
      model_label: 'Claude Haiku 5.5',
      provider: 'anthropic',
      effort: 'default',
    },
    {
      id: 'steady',
      label: 'Steady',
      about: 'Most work: reading, comparing, drafting',
      model: 'claude-sonnet-5-5',
      model_label: 'Claude Sonnet 5.5',
      provider: 'anthropic',
      effort: 'default',
    },
    {
      id: 'deep',
      label: 'Deep',
      about: 'Hard judgement across many results',
      model: 'gpt-6-astra',
      model_label: 'GPT-6 Astra',
      provider: 'openai',
      effort: 'high',
    },
  ],
  models: [
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', group: 'Claude', provider: 'anthropic' },
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', group: 'Claude', provider: 'anthropic' },
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', group: 'Claude', provider: 'anthropic' },
    { id: 'gpt-6-luna', label: 'GPT-6 Luna', group: 'OpenAI', provider: 'openai' },
    { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra', group: 'OpenAI', provider: 'openai' },
    { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', group: 'OpenAI', provider: 'openai' },
    { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', group: 'OpenAI', provider: 'openai' },
    { id: 'gpt-6-astra', label: 'GPT-6 Astra', group: 'OpenAI', provider: 'openai' },
  ],
  tasks: [{ id: 'chat', label: 'Chat', about: 'The side panel', tier: 'fast' }],
  groups: [
    {
      id: 'notes',
      label: 'Notes',
      about: 'Read your notes, draft or make changes',
      access: 'draft',
      drafts: true,
      writes: true,
    },
    {
      id: 'contacts',
      label: 'Contacts',
      about: 'Read the people you work with',
      access: 'read',
      drafts: true,
      writes: false,
    },
  ],
  hand_off: 'next',
  advice: 'off',
  screen: 'move',
  web: {
    fetch: true,
    scrapeql: {
      set: true,
      hint: 'a1b2c3d…e9f0',
      saved_at: NOW - 86_400_000,
      test: { at: NOW - 3_600_000, ok: true, detail: 'ScrapeQL answered with 4 tools.' },
    },
  },
  connectors: [
    {
      id: 'web_search',
      name: 'Web search',
      url: 'https://search.example.com/mcp',
      headers: ['CF-Access-Client-Id', 'CF-Access-Client-Secret'],
      access: 'read',
      tools: [
        { name: 'search', title: 'Search the web', read: true },
        { name: 'ask', title: 'Ask a page', read: true },
        { name: 'extract', title: 'Extract from a page', read: true },
      ],
      test: { at: NOW - 3_600_000, ok: true, detail: 'Answered with 3 tools, 3 read-only.' },
    },
  ],
  providers: [
    {
      id: 'anthropic',
      label: 'Anthropic',
      prefix: 'sk-ant-',
      keys_url: 'https://console.anthropic.com/settings/keys',
      app: {
        set: true,
        hint: 'sk-ant-…7Qx2',
        saved_at: NOW - 5 * 86_400_000,
        test: { at: NOW - 3_600_000, ok: true, detail: 'Anthropic took the key.' },
      },
      own: { set: false },
    },
    {
      id: 'openai',
      label: 'OpenAI',
      prefix: 'sk-',
      keys_url: 'https://platform.openai.com/api-keys',
      signin: 'chatgpt',
      app: { set: false },
      own: {
        set: true,
        hint: 'sk-proj…f3Ab',
        saved_at: NOW - 9 * 86_400_000,
        test: { at: NOW - 2 * 86_400_000, ok: true, detail: 'OpenAI took the key.' },
      },
      plan: {
        set: true,
        via: 'chatgpt',
        hint: 'ada@example.com',
        saved_at: NOW - 86_400_000,
        test: { at: NOW - 600_000, ok: true, detail: 'ChatGPT plan sign-in works.' },
      },
      use: 'plan',
    },
  ],
  caps: { app: 10, own: 10 },
  pay: 'app',
  spend: {
    month: '2026-10',
    usd: 1.84,
    cap: 10,
    payer: 'app',
    rows: [
      {
        label: 'Fast · Claude Haiku 5.5',
        payer: 'app',
        calls: 41,
        in: 812_000,
        read: 610_000,
        out: 22_000,
        usd: 0.62,
      },
      {
        label: 'Steady · Claude Sonnet 5.5',
        payer: 'app',
        calls: 7,
        in: 160_000,
        read: 90_000,
        out: 18_000,
        usd: 1.22,
      },
    ],
  },
};

const DRAFT: DraftItem = {
  kind: 'draft',
  id: 'd_1',
  tool: 'notes__note_write',
  title: 'Save a note',
  args: { title: 'Follow up with Sam', body: 'Send the Q4 numbers by Friday', tags: ['work'] },
  status: 'open',
};

const CHAT: AssistantChat = {
  id: 'c_1',
  title: 'What did Sam ask for?',
  at: NOW,
  items: [
    {
      kind: 'user',
      text: 'What did Sam ask for this week? Make a note to follow up.',
      // A long chip and a long unbroken word: both stay inside the bubble (chip ends in an ellipsis).
      refs: [
        {
          kind: 'selection',
          label:
            'Launch plan ▸ Goals ▸ Ship the beta to forty teams by March, then open sign-ups once support can answer',
        },
      ],
      at: NOW - 60_000,
    },
    {
      kind: 'user',
      text: 'Also check https://example.com/a/very/long/link/that/has/no/spaces/at/all/and/keeps/going/past/the/panel',
      at: NOW - 59_000,
    },
    {
      kind: 'step',
      id: 's1',
      tool: 'notes__note_search',
      title: 'Search notes',
      ok: true,
      ms: 420,
      rows: 3,
    },
    {
      kind: 'step',
      id: 's2',
      tool: 'contacts__contact_read',
      title: 'Read a contact',
      ok: true,
      ms: 180,
    },
    {
      kind: 'text',
      text: 'Sam asked for **the Q4 numbers** on Tuesday and again on Thursday. I drafted a note to follow up; press Save to keep it.',
    },
    {
      kind: 'text',
      text: [
        'His asks by day, as a table (a column of numbers lines up on its right edge):',
        '',
        '| Day | Asks | Answered | Open |',
        '|---|---|---|---|',
        '| Tuesday (the Q4 review prep call) | 2 | 1 | 1 |',
        '| Thursday | 1 | 0 | 1 |',
        '| Total | 3 | 1 | 2 |',
      ].join('\n'),
    },
    DRAFT,
  ] as ChatItem[],
  usage: {
    calls: 3,
    in: 18_400,
    read: 12_100,
    out: 640,
    usd: 0.004,
    context: 9_800,
    parts: [
      {
        label: 'Fast · Claude Haiku 5.5',
        calls: 3,
        in: 18_400,
        read: 12_100,
        out: 640,
        usd: 0.004,
      },
    ],
  },
};

const REMINDERS = [
  ['Remind Sam about the Q4 numbers', 'Friday'],
  ['Book the venue for the offsite', 'Monday'],
  ['Send the hiring loop feedback', 'Tuesday'],
  ['Review the pricing ideas with Lee', 'Wednesday'],
  ['Renew the design tool licence', 'Thursday'],
];

/** A chat with a change made at once (Undo) and five drafted cards in one stack. */

/** Guide and reference reads, worded by the app's `stepFold`: they fold into one line each turn. */
const guide = (id: string, what: string, ms: number): StepItem => ({
  kind: 'step',
  id,
  tool: 'docs__guide_read',
  title: `Read the ${what.toLowerCase()} guide`,
  ok: true,
  ms,
  fold: { group: 'Guides', what, one: 'the {what} guide', many: '{n} guides' },
});
const ref = (id: string, ms: number): StepItem => ({
  kind: 'step',
  id,
  tool: 'docs__api_read',
  title: 'Checked the API reference',
  ok: true,
  ms,
  fold: { group: 'API reference', one: 'the API reference', many: 'the API reference' },
});
const LOOKUPS: AssistantChat = {
  id: 'c_3',
  title: 'Add retries to the sync job',
  at: NOW,
  items: [
    { kind: 'user', text: 'Add retries to the sync job', at: NOW - 120_000 },
    {
      kind: 'task',
      id: 't_1',
      label: 'Retries for the sync job',
      state: 'open',
      items: [
        guide('g1', 'Retries', 71),
        guide('g2', 'Backoff', 67),
        guide('g3', 'Rate limits', 77),
        ...[88, 301, 333, 346, 369, 121, 140, 139].map((ms, n) => ref(`r${n}`, ms)),
        {
          kind: 'step',
          id: 'w1',
          tool: 'jobs__job_edit',
          title: 'Edited the sync job: 3 retries',
          ok: true,
          ms: 900,
          write: { undo: true, status: 'done' },
        },
        { kind: 'text', text: 'The sync job now retries 3 times with backoff.' },
      ],
    },
    { kind: 'user', text: 'Which limit does it use?', at: NOW - 30_000 },
    ref('r9', 120),
    ref('r10', 95),
    { kind: 'text', text: 'It waits on the 429 limit and backs off from 1 s.' },
  ],
};

const MANY: AssistantChat = {
  id: 'c_2',
  title: 'Reminders for the week',
  at: NOW,
  items: [
    {
      kind: 'user',
      text: 'Rename the launch note, then draft a reminder for each open ask.',
      at: NOW - 90_000,
    },
    {
      kind: 'step',
      id: 'w1',
      tool: 'notes__note_rename',
      title: 'Rename a note',
      ok: true,
      ms: 240,
      write: { undo: true, status: 'done' },
    },
    { kind: 'text', text: 'I renamed the note to **Launch plan v2** and drafted five reminders.' },
    ...REMINDERS.map(
      ([title, due], i): DraftItem => ({
        kind: 'draft',
        id: `r${i}`,
        tool: 'notes__reminder_write',
        title: 'Add a reminder',
        args: { title, due, list: 'Work' },
        status: i === 0 ? 'saved' : 'open',
      }),
    ),
  ] as ChatItem[],
};

/** An answer with a step, a hand off to Steady and the reply, streamed word by word. */
const SCRIPT: AssistantEvent[] = [
  { event: 'step_start', data: { id: 's9', tool: 'notes__note_search', title: 'Search notes' } },
  {
    event: 'step',
    data: {
      kind: 'step',
      id: 's9',
      tool: 'notes__note_search',
      title: 'Search notes',
      ok: true,
      ms: 380,
      rows: 12,
    },
  },
  {
    event: 'handoff',
    data: {
      kind: 'handoff',
      tier: 'steady',
      label: 'Steady · Claude Sonnet 5.5',
      task: 'Compare the 12 notes and say which asks are still open',
      why: 'judgement',
    },
  },
  {
    event: 'text',
    data: { delta: 'Two asks are still open: the Q4 numbers and the venue.', handoff: true },
  },
  { event: 'text_end', data: { handoff: true } },
  {
    event: 'handoff_done',
    data: {
      usage: {
        label: 'Steady · Claude Sonnet 5.5',
        calls: 2,
        in: 9000,
        read: 4000,
        out: 300,
        usd: 0.021,
      },
    },
  },
];

function mockAdapter(
  o: {
    status?: Partial<AssistantStatus>;
    chat?: AssistantChat;
    requests?: AllowanceRequest[];
    /** The first message fails as if the person's own keys were at their cap (Retry). */
    failFirst?: boolean;
  } = {},
): AssistantAdapter {
  let fails = o.failFirst ? 1 : 0;
  let status: AssistantStatus = { ...STATUS, ...o.status };
  const requests = structuredClone(o.requests ?? []);
  const chat = structuredClone(o.chat ?? CHAT);
  const steers: string[] = [];
  let running = false;
  const done = (patch: Partial<AssistantStatus>) => {
    status = { ...status, ...patch };
    return Promise.resolve(status);
  };
  const ok = { at: Date.now(), ok: true, detail: 'The key works.' };
  return {
    key: 'story',
    status: async () => status,
    settings: async (p) =>
      done({
        ...(p.tier ? { tier: p.tier } : {}),
        ...(p.hand_off ? { hand_off: p.hand_off } : {}),
        ...(p.advice ? { advice: p.advice } : {}),
        ...(p.screen ? { screen: p.screen } : {}),
        ...(p.pay ? { pay: p.pay } : {}),
        ...(p.own_use
          ? {
              providers: status.providers.map((x) => ({ ...x, use: p.own_use?.[x.id] ?? x.use })),
            }
          : {}),
        ...(p.web ? { web: { ...status.web, fetch: !!p.web.fetch } } : {}),
        ...(p.access
          ? { groups: status.groups.map((g) => ({ ...g, access: p.access?.[g.id] ?? g.access })) }
          : {}),
      }),
    appCap: (cap) => done({ caps: { ...status.caps, app: cap } }),
    appKey: async (id, k) => {
      await wait(600);
      return done({
        providers: status.providers.map((p) =>
          p.id === id
            ? {
                ...p,
                app: k
                  ? { set: true, hint: `${k.slice(0, 7)}…${k.slice(-4)}`, test: ok }
                  : { set: false },
              }
            : p,
        ),
      });
    },
    testAppKey: async () => {
      await wait(500);
      return ok;
    },
    ownKey: async (id, k) => {
      await wait(600);
      return done({
        providers: status.providers.map((p) =>
          p.id === id
            ? {
                ...p,
                own: k
                  ? { set: true, hint: `${k.slice(0, 7)}…${k.slice(-4)}`, test: ok }
                  : { set: false },
              }
            : p,
        ),
      });
    },
    ownCap: (cap) => done({ caps: { ...status.caps, own: cap } }),
    testOwnKey: async () => {
      await wait(500);
      return ok;
    },
    startSignin: async () => ({
      url: 'https://auth.openai.com/api/accounts/authorize?client_id=dynamic_agent_client',
      redirect: 'http://127.0.0.1:1455/auth/callback',
    }),
    finishSignin: async (id) => {
      await wait(600);
      return done({
        providers: status.providers.map((p) =>
          p.id === id
            ? {
                ...p,
                plan: {
                  set: true,
                  via: 'chatgpt' as const,
                  hint: 'ada@example.com',
                  test: { ...ok, detail: 'ChatGPT plan sign-in works.' },
                },
                use: p.use ?? 'plan',
              }
            : p,
        ),
      });
    },
    signOut: async (id) => {
      await wait(400);
      return done({
        providers: status.providers.map((p) =>
          p.id === id ? { ...p, plan: { set: false }, use: p.own.set ? 'key' : undefined } : p,
        ),
      });
    },
    scrapeql: async (t) =>
      done({
        web: {
          ...status.web,
          scrapeql: t
            ? { set: true, hint: `${t.client_id.slice(0, 7)}…`, test: ok }
            : { set: false },
        },
      }),
    testScrapeql: async () => {
      await wait(500);
      return { ...ok, detail: 'ScrapeQL answered with 4 tools.' };
    },
    addConnector: async (c) => {
      await wait(600);
      return done({
        connectors: [
          ...(status.connectors ?? []),
          {
            id: c.name.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
            name: c.name,
            url: c.url,
            headers: Object.keys(c.headers ?? {}),
            access: 'read',
            tools: [{ name: 'lookup', read: true }],
            test: { ...ok, detail: 'Answered with 1 tool, 1 read-only.' },
          },
        ],
      });
    },
    saveConnector: async (id, c) =>
      done({
        connectors: (status.connectors ?? []).map((x) =>
          x.id === id
            ? {
                ...x,
                url: c.url,
                ...(c.access ? { access: c.access } : {}),
                ...(c.headers ? { headers: Object.keys(c.headers) } : {}),
              }
            : x,
        ),
      }),
    removeConnector: async (id) =>
      done({ connectors: (status.connectors ?? []).filter((x) => x.id !== id) }),
    testConnector: async () => {
      await wait(500);
      return { ...ok, detail: 'Answered with 3 tools, 3 read-only.' };
    },
    chats: async () => [
      { id: chat.id, title: chat.title, at: NOW },
      { id: 'c_0', title: 'Plan the offsite', at: NOW - 2 * 86_400_000 },
    ],
    chat: async () => chat,
    removeChat: async () => undefined,
    settleDraft: async (_c, id, action) => {
      await wait(400);
      const d = chat.items.find(
        (i): i is DraftItem => i.kind === 'draft' && i.id === id,
      ) as DraftItem;
      d.status = action === 'save' ? 'saved' : 'dismissed';
      return { ...d };
    },
    requestMore: async (amount, why) => {
      await wait(400);
      const request: AllowanceRequest = {
        id: `ar_${requests.length + 1}`,
        person: 'u_ada',
        who: 'ada@example.com',
        amount,
        why,
        at: Date.now(),
        status: 'open',
      };
      requests.unshift(request);
      return done(status.allowance ? { allowance: { ...status.allowance, request } } : {});
    },
    allowanceRequests: async () => requests.map((r) => ({ ...r })),
    decideRequest: async (id, action, amount) => {
      await wait(400);
      const r = requests.find((x) => x.id === id) as AllowanceRequest;
      Object.assign(r, {
        status: action === 'grant' ? 'granted' : 'declined',
        ...(action === 'grant' ? { granted: amount ?? r.amount } : {}),
        decided_at: Date.now(),
        decided_by: 'ada@example.com',
      });
      const a = status.allowance;
      if (a && r.person === 'u_ada') {
        const total = a.total + (action === 'grant' ? (amount ?? r.amount) : 0);
        await done({
          allowance: { ...a, total, left: total - a.used, request: { ...r } },
          ...(action === 'grant' ? { wait: null } : {}),
        });
      }
      return { ...r };
    },
    undoWrite: async (_c, id) => {
      await wait(400);
      const st = chat.items.find(
        (i): i is StepItem => i.kind === 'step' && i.id === id,
      ) as StepItem;
      st.write = { undo: true, status: 'undone' };
      return { ...st };
    },
    // Steer: a message for the running answer, read at its next step (here, the next event).
    steer: async (_c, message) => {
      if (!running) return { steered: false };
      steers.push(message);
      return { steered: true };
    },
    async send(msg, on, signal) {
      on({ event: 'chat', data: { id: chat.id, title: chat.title } });
      if (fails > 0) {
        fails--;
        await wait(300);
        on({
          event: 'error',
          data: {
            message:
              'Your own keys reached their monthly cap. Raise it in Settings ▸ Model providers.',
          },
        });
        on({
          event: 'done',
          data: { id: chat.id, usage: CHAT.usage as NonNullable<AssistantChat['usage']> },
        });
        return;
      }
      running = true;
      try {
        for (const e of SCRIPT) {
          await wait(350);
          signal?.throwIfAborted();
          for (const text of steers.splice(0))
            on({ event: 'steered', data: { text, at: Date.now() } });
          on(e);
        }
      } finally {
        running = false;
      }
      const unread = steers.splice(0);
      if (unread.length) on({ event: 'unsteered', data: { texts: unread } });
      for (const word of `I checked your ${msg.message.length > 40 ? 'notes' : 'notes again'}: the Q4 numbers and the venue are still open. Want me to draft a reminder for each?`.split(
        ' ',
      )) {
        await wait(40);
        signal?.throwIfAborted();
        on({ event: 'text', data: { delta: `${word} ` } });
      }
      on({ event: 'text_end', data: {} });
      on({
        event: 'done',
        data: {
          id: chat.id,
          usage: {
            ...(CHAT.usage as NonNullable<AssistantChat['usage']>),
            calls: 6,
            usd: 0.027,
            context: 21_000,
          },
        },
      });
    },
  };
}

const nav = (
  <NavGroup
    label="Sample app"
    items={[
      { title: 'Home', to: '/', icon: HomeIcon, exact: true },
      { title: 'Notes', to: '/notes', icon: BookOpenIcon },
    ]}
  />
);

function Docked({
  adapter,
  openChat,
  openPanel = true,
  chatId = 'c_1',
  allowance = false,
}: {
  adapter: AssistantAdapter;
  openChat: boolean;
  openPanel?: boolean;
  chatId?: string;
  allowance?: boolean;
}) {
  const dock = useLumenAssistantDock(adapter, {
    name: 'Helper',
    context: { label: 'Home' },
    sources: [NOTES_SOURCE],
  });
  const [sections] = useState<SettingsSectionDef[]>(() =>
    // The admin's shared keys sit in the app's admin settings; the story lists them last.
    [
      ...assistantSettingsSections({ client: adapter, name: 'Helper', allowance }),
      ...assistantAdminSections({ client: adapter, allowance, connectors: true }),
    ],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: open the story's chat once on mount
  useEffect(() => {
    dock.setOpen(openPanel);
    if (openChat) void dock.chat.open(chatId);
  }, []);
  return (
    <LumenShell
      app="sample"
      appLabel="Sample app"
      brand={<span className="px-2 font-semibold">Sample app</span>}
      nav={nav}
      user={{ email: 'ada@example.com', name: 'Ada Lovelace' }}
      headerActions={dock.button}
      panel={dock.panel}
      shared={sections}
      sharedLabel="All apps"
    >
      <div className="flex flex-col gap-3 p-6 text-sm">
        <p className="text-muted-foreground">The app's page sits here.</p>
        {/* Marked sections: `#` lists them under On this page, and Point at… picks them. */}
        <section
          data-assistant-section="Goals"
          data-assistant-kind="plan section"
          data-assistant-id="goals"
          className="max-w-prose"
        >
          <h3 className="font-medium">Goals</h3>
          <p data-assistant-where="Launch plan ▸ Goals">
            Ship the beta to forty teams by March, then open sign-ups once support can answer within
            a day.
          </p>
        </section>
        <section
          data-assistant-section="Risks"
          data-assistant-kind="plan section"
          data-assistant-id="risks"
          className="max-w-prose"
        >
          <h3 className="font-medium">Risks</h3>
          <p>Support may not keep up with forty teams at once.</p>
        </section>
        <Button
          size="sm"
          variant="outline"
          className="self-start"
          onClick={() =>
            composeAssistant({
              refs: [
                selectionRef({
                  text: 'Ship the beta to forty teams by March',
                  where: 'Launch plan ▸ Goals',
                }),
              ],
              text: '',
            })
          }
        >
          Ask Helper about the goal
        </Button>
      </div>
    </LumenShell>
  );
}

/**
 * An app's assistant: the chat panel docked in LumenShell and its Settings sections, over
 * `assistantClient('/api/assistant')` and the routes of `@columenlabs/lumen-ai/assistant`. The app
 * names the assistant and its tiers. These stories run on an in-memory adapter.
 */
const meta: Meta = {
  title: 'Blocks/Assistant',
  parameters: { layout: 'fullscreen' },
};
export default meta;

/** A chat with tool calls and a drafted note to Save or Dismiss. Send a message to watch an answer stream. */
export const Chat: StoryObj = {
  render: () => {
    const [adapter] = useState(() => mockAdapter());
    return <Docked adapter={adapter} openChat />;
  },
};

/** Retry: the first message fails (own keys at their cap); ⟳ on the failed turn sends it again. */
export const Retry: StoryObj = {
  render: () => {
    const [adapter] = useState(() => mockAdapter({ failFirst: true }));
    return <Docked adapter={adapter} openChat />;
  },
};

/** Many cards: drafts in a row stack into one list with Save all; a change made at once has Undo. */
export const ManyCards: StoryObj = {
  render: () => {
    const [adapter] = useState(() => mockAdapter({ chat: MANY }));
    return <Docked adapter={adapter} openChat chatId="c_2" />;
  },
};

/** Lookups: read-only calls in a row fold into one line (in a task's card and a plain turn) that opens to what they read. */
export const Lookups: StoryObj = {
  render: () => {
    const [adapter] = useState(() => mockAdapter({ chat: LOOKUPS }));
    return <Docked adapter={adapter} openChat chatId="c_3" />;
  },
};

/** No key yet: the panel says what to do and links to Settings. */
export const NotConnected: StoryObj = {
  render: () => {
    const [adapter] = useState(() =>
      mockAdapter({
        status: {
          wait: 'not_connected',
          wait_provider: 'anthropic',
          providers: STATUS.providers.map((p) => ({ ...p, app: { set: false } })),
        },
      }),
    );
    return <Docked adapter={adapter} openChat={false} />;
  },
};

/** The Settings sections: open Settings from the profile menu, then the assistant under All apps. */
export const Settings: StoryObj = {
  render: () => {
    const [adapter] = useState(() => mockAdapter());
    return <Docked adapter={adapter} openChat={false} openPanel={false} />;
  },
};

const CREDITS = { one: 'credit', many: 'credits', usd: 0.01 };

/**
 * An allowance in credits, used up: the panel offers Request more, Settings ▸ Allowance asks, and
 * Allowance requests (an approver's) grants or declines.
 */
export const Allowance: StoryObj = {
  render: () => {
    const [adapter] = useState(() =>
      mockAdapter({
        status: {
          wait: 'app_cap',
          wait_provider: 'anthropic',
          allowance: {
            unit: CREDITS,
            period: 'once',
            total: 500,
            used: 500,
            left: 0,
            request: null,
            amounts: [250, 500, 1000],
            approver: true,
            waiting: 1,
          },
        },
        requests: [
          {
            id: 'ar_0',
            person: 'u_grace',
            who: 'grace@example.com',
            amount: 500,
            why: 'Drafting the launch notes for every team this week.',
            at: NOW - 3 * 3_600_000,
            status: 'open',
          },
        ],
      }),
    );
    return <Docked adapter={adapter} openChat={false} allowance />;
  },
};

/** Read-only lookups, worded the way an app's `stepFold` words them. */
const kb = (id: string, what: string): AssistantEvent[] => [
  {
    event: 'step_start',
    data: {
      id,
      tool: 'docs__guide_read',
      title: `Reading the ${what}`,
      fold: { group: 'Knowledge base', what, one: 'the {what}', many: 'the knowledge base' },
    },
  },
  {
    event: 'step',
    data: {
      kind: 'step',
      id,
      tool: 'docs__guide_read',
      title: `Read the ${what}`,
      ok: true,
      ms: 240,
      fold: { group: 'Knowledge base', what, one: 'the {what}', many: 'the knowledge base' },
    },
  },
];
const say = (text: string): AssistantEvent[] => [
  ...text.split(' ').map((w): AssistantEvent => ({ event: 'text', data: { delta: `${w} ` } })),
  { event: 'text_end', data: {} },
];
const tool = (id: string, title: string, ms: number, edit = true): AssistantEvent[] => [
  { event: 'step_start', data: { id, tool: 'parts__part_edit', title, write: edit } },
  {
    event: 'step',
    data: {
      kind: 'step',
      id,
      tool: 'parts__part_edit',
      title,
      ok: true,
      ms,
      ...(edit ? { write: { undo: true, status: 'done' as const } } : {}),
    },
  },
];
/** A long task that keeps adding steps (and two Steer messages) for about a minute. */
const LIVE_TASK: (AssistantEvent | 'pause' | { steer: string })[] = [
  { event: 'task', data: { id: 't_live', label: 'Editing the bracket', state: 'open' } },
  ...kb('k1', 'specs'),
  ...kb('k2', 'fillet guide'),
  'pause',
  ...say(
    'Edges: the bracket looks square at a glance, but every outer edge carries a small 0.5 mm round so it does not chip. The inside corners are sharp, and the two mounting holes are 4.2 mm through with a 0.3 mm chamfer on the top face. The base is 3 mm thick and the upright 2.5 mm.',
  ),
  'pause',
  { steer: 'we need a tiny fillet - can you look it up?' },
  ...kb('k3', 'specs'),
  ...kb('k4', 'fillet guide'),
  'pause',
  ...say(
    'I checked the reference drawing for this bracket: the outer edges take a 0.5 mm fillet, the inside bend a 1 mm fillet so the print does not crack there, and the holes keep their chamfer. A fillet smaller than 0.4 mm would not show on a 0.4 mm nozzle, so 0.5 mm is the smallest that prints.',
  ),
  'pause',
  { steer: "let's do that then" },
  ...tool('p1', 'Looked up the bracket', 585, false),
  'pause',
  ...tool('p2', 'Measured the outer edges', 410, false),
  'pause',
  ...say(
    'Plan: fillet the 12 outer edges at 0.5 mm, the inside bend at 1 mm, then build and check the holes kept their chamfer.',
  ),
  'pause',
  ...tool('p3', 'Filleted the outer edges', 1290),
  'pause',
  ...tool('p4', 'Filleted the inside bend', 980),
  'pause',
  ...tool('p5', 'Built the bracket', 2400, false),
  'pause',
  ...tool('p6', 'Checked the hole chamfers', 310, false),
  'pause',
  ...say(
    'Result: all 12 outer edges now carry a 0.5 mm fillet and the inside bend a 1 mm fillet. The holes kept their 0.3 mm chamfer and the part is one valid solid. Accept to keep it, or tell me what to change.',
  ),
];

/**
 * A long task that keeps adding steps: open any step (the Result, a Steer, the lookups) and it stays
 * open as new steps arrive. Scroll up and the chat stops following; ↓ Jump to latest goes back down.
 * `follow` picks whether opening a step also stops the following (`open`) or only scrolling up does.
 */
export const LiveTask: StoryObj<{ follow: 'scroll' | 'open' }> = {
  args: { follow: 'open' },
  argTypes: { follow: { control: 'inline-radio', options: ['scroll', 'open'] } },
  render: ({ follow }) => {
    const [adapter] = useState(() => {
      // An earlier answer above, so the chat already scrolls when the task starts.
      const base = mockAdapter({ chat: { ...LOOKUPS, id: 'c_live', title: 'Fillet the bracket' } });
      return {
        ...base,
        async send(msg, on, signal) {
          on({ event: 'chat', data: { id: 'c_live', title: 'Fillet the bracket' } });
          for (const e of LIVE_TASK) {
            await wait(e === 'pause' ? 2200 : 'steer' in (e as object) ? 600 : 70);
            signal?.throwIfAborted();
            if (e === 'pause') continue;
            if ('steer' in e) on({ event: 'steered', data: { text: e.steer, at: Date.now() } });
            else on(e);
          }
          on({
            event: 'done',
            data: { id: 'c_live', usage: CHAT.usage as NonNullable<AssistantChat['usage']> },
          });
          void msg;
        },
      } satisfies AssistantAdapter;
    });
    return <LiveDock adapter={adapter} follow={follow} />;
  },
};

function LiveDock({ adapter, follow }: { adapter: AssistantAdapter; follow: 'scroll' | 'open' }) {
  const dock = useLumenAssistantDock(adapter, { name: 'Helper', follow });
  // biome-ignore lint/correctness/useExhaustiveDependencies: start the task once on mount
  useEffect(() => {
    dock.setOpen(true);
    void dock.chat
      .open('c_live')
      .then(() => dock.chat.send('Fillet the bracket so it does not chip'));
  }, []);
  return (
    <LumenShell
      app="sample"
      appLabel="Sample app"
      brand={<span className="px-2 font-semibold">Sample app</span>}
      nav={nav}
      user={{ email: 'ada@example.com', name: 'Ada Lovelace' }}
      headerActions={dock.button}
      panel={dock.panel}
    >
      <div className="p-6 text-muted-foreground text-sm">The app's page sits here.</div>
    </LumenShell>
  );
}
