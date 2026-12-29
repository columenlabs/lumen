// The assistant's Settings sections, for any app on `@columenlabs/lumen-ai/assistant`: the assistant
// itself (tier, hand off, advice, screen), then Model providers (a person's own key for each provider and
// its monthly cap), Models (each tier's model and effort, each task's starting tier), Tools (each group
// Off, Read or Read + draft), Web (fetch, ScrapeQL's token) and Spend (this month). Keys and tokens
// are tested before they are kept and never shown again, only their last characters. The app's
// shared keys and the allowance on them are the admin's section (`assistantAdminSections`).
import type {
  AllowanceRequest,
  AssistantAccess,
  AssistantConnector,
  AssistantEffort,
  AssistantOwnWay,
  AssistantPayer,
  AssistantProviderRow,
  AssistantSettingsPatch,
  AssistantStatus,
  ConnectorAccess,
  HandOffPolicy,
  KeyState,
} from '@columenlabs/lumen-ui-types/assistant';
import { COMPACT_AT, COMPACT_CHOICES } from '@columenlabs/lumen-ui-types/assistant';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChartColumnIcon,
  CoinsIcon,
  GlobeIcon,
  InboxIcon,
  KeyRoundIcon,
  LayersIcon,
  Link2Icon,
  LogInIcon,
  PlugIcon,
  ReceiptIcon,
  SendIcon,
  SparklesIcon,
  WrenchIcon,
} from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import {
  ConnectionLogo,
  type ConnectionTest,
  type ConnectionWay,
  LumenConnection,
} from '../connection';
import { LumenExpandList, LumenExpandRow } from '../expand-list';
import { type FormIssue, SaveButton } from '../form-issues';
import { InfoLabel } from '../info-tip';
import { errorText } from '../integrations';
import { LumenSelector } from '../lumen-selector';
import { useLumenLoad } from '../lumen-source';
import { lumenToast } from '../lumen-toast';
import { LumenPending } from '../pending';
import { SettingColumns, SettingField } from '../setting-parts';
import type { SettingsSectionDef } from '../settings';
import { ShareMeter } from '../share-meter';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Switch } from '../ui/switch';
import { ToggleGroup, ToggleGroupItem } from '../ui/toggle-group';
import type { AssistantAdapter } from './client';
import { allowanceAmount, assistantStatusKey, usd, useAssistantStatus } from './lumen-assistant';
import { AssistantUsageTable, OwnKeyUsage, UsageHistoryView, tokens } from './usage-history';

const EFFORTS: { value: AssistantEffort; label: string }[] = [
  { value: 'default', label: 'Model default' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'max', label: 'Max' },
];

const HAND_OFF: { value: HandOffPolicy; label: string }[] = [
  { value: 'next', label: 'Next tier up' },
  { value: 'any', label: 'Any higher tier' },
  { value: 'ask', label: 'Only when I ask' },
];

const ACCESS: { value: AssistantAccess; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'read', label: 'Read' },
  { value: 'draft', label: 'Read + draft' },
  { value: 'write', label: 'Read + write' },
];

/** Runs a change and keeps the status it returns, or says why it failed. */
function useApply(client: AssistantAdapter) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const apply = async (what: string, run: () => Promise<AssistantStatus>, done?: string) => {
    setBusy(what);
    try {
      qc.setQueryData(assistantStatusKey(client), await run());
      if (done) lumenToast.success(done);
      return true;
    } catch (e) {
      lumenToast.error(errorText(e));
      return false;
    } finally {
      setBusy(null);
    }
  };
  const refresh = () => qc.invalidateQueries({ queryKey: assistantStatusKey(client) });
  const keep = (status: AssistantStatus) => qc.setQueryData(assistantStatusKey(client), status);
  return { apply, busy, refresh, keep };
}

/** The section's body once the status loads; until then its last shape as bars (`LumenPending`). */
function WithStatus({
  id,
  client,
  children,
}: {
  /** Names the section, so its loading shape is kept per device. */
  id: string;
  client: AssistantAdapter;
  children: (s: AssistantStatus) => ReactNode;
}) {
  const q = useAssistantStatus(client);
  const load = useLumenLoad(q);
  return (
    <LumenPending id={`assistant:${id}`} load={load} data={q.data}>
      {children}
    </LumenPending>
  );
}

/** One setting: its label (with an (i) when `info` says more) and its control. */

// ---------------------------------------------------------------- the assistant

function General({ client }: { client: AssistantAdapter }) {
  const { apply } = useApply(client);
  const set = (patch: AssistantSettingsPatch) => apply('settings', () => client.settings(patch));
  return (
    <WithStatus id="general" client={client}>
      {(s) => {
        const above = s.tiers.slice(s.tiers.findIndex((t) => t.id === s.tier) + 1);
        // The app picks each turn's tier (pick_tier false): no tier, hand-off or advice rows.
        const picks = s.pick_tier !== false;
        return (
          <div className="flex flex-col">
            {picks && (
              <SettingField label="Tier">
                <LumenSelector
                  label="Tier"
                  size="sm"
                  className="w-44"
                  value={s.tier}
                  options={s.tiers.map((t) => ({
                    value: t.id,
                    label: t.label,
                    detail: t.model_label,
                  }))}
                  onChange={(tier) => void set({ tier })}
                />
              </SettingField>
            )}
            {picks && s.tiers.length > 1 && (
              <SettingField
                label="Hand off the work"
                info="On its own, a higher tier takes one task in its own section of the chat and sends back a memo. It costs more."
              >
                <LumenSelector
                  label="Hand off the work"
                  size="sm"
                  className="w-44"
                  value={s.hand_off}
                  options={HAND_OFF}
                  onChange={(hand_off) => void set({ hand_off })}
                />
              </SettingField>
            )}
            {picks && s.tiers.length > 1 && (
              <SettingField
                label="Ask for advice"
                info="A bigger tier reads the chat and sends a plan before hard questions. It runs no tools, at most twice an answer."
              >
                <LumenSelector
                  label="Ask for advice"
                  size="sm"
                  className="w-44"
                  value={s.advice}
                  options={[
                    { value: 'off', label: 'Off' },
                    ...(above.length ? above : s.tiers).map((t) => ({
                      value: t.id,
                      label: t.label,
                    })),
                  ]}
                  onChange={(advice) => void set({ advice })}
                />
              </SettingField>
            )}
            <AutoCompactField client={client} />
            <SettingField
              label="Screen"
              info="Takes you to a page, a Settings row, a chart or a card when you ask. Each move has an Undo; nothing is saved."
            >
              <LumenSelector
                label="Screen"
                size="sm"
                className="w-44"
                value={s.screen ?? 'move'}
                options={[
                  { value: 'move', label: 'Move' },
                  { value: 'off', label: 'Off' },
                ]}
                onChange={(screen) => void set({ screen: screen as 'off' | 'move' })}
              />
            </SettingField>
          </div>
        );
      }}
    </WithStatus>
  );
}

/**
 * Settings: the context size past which a chat is summarized out of sight (Auto-compact), the
 * person's own; the app's default until they pick. An app that shows only some of the kit's
 * sections puts this row in its own.
 */
export function AutoCompactField({ client }: { client: AssistantAdapter }) {
  const { apply } = useApply(client);
  const s = useAssistantStatus(client).data;
  if (!s) return null;
  const now = s.compact_at ?? COMPACT_AT;
  const choices: number[] = [...COMPACT_CHOICES];
  if (!choices.includes(now)) choices.push(now);
  return (
    <SettingField
      label="Auto-compact"
      info="Past this much context, the chat's older part is summarized out of sight, so long chats stay quick."
    >
      <LumenSelector
        label="Auto-compact"
        size="sm"
        className="w-44"
        value={String(now)}
        options={choices
          .sort((a, b) => a - b)
          .map((n) => ({ value: String(n), label: `At ${tokens(n)}` }))}
        onChange={(v) => void apply('settings', () => client.settings({ compact_at: Number(v) }))}
      />
    </SettingField>
  );
}

// ---------------------------------------------------------------- model providers

/** A dollar cap a month, saved on Enter or leaving the field. */
function CapInput({
  label,
  value,
  onSave,
}: { label: string; value: number; onSave: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  const commit = () => {
    const n = Number(text);
    if (Number.isFinite(n) && n >= 0 && n !== value) onSave(Math.round(n * 100) / 100);
    else setText(String(value));
  };
  return (
    <div className="flex items-center gap-1 text-sm">
      <span className="text-muted-foreground">$</span>
      <Input
        aria-label={label}
        inputMode="decimal"
        className="h-8 w-20 text-right tabular-nums"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
      <span className="text-muted-foreground">/ month</span>
    </div>
  );
}

/** A key's last test as a connection way shows it; a plan that failed asks for a new sign-in. */
const wayTest = (k: KeyState | undefined, plan = false): ConnectionTest | null =>
  k?.test
    ? {
        at: k.test.at,
        ok: k.test.ok,
        detail: k.test.detail,
        error: k.test.ok ? null : k.test.detail,
        expired: plan && !k.test.ok,
      }
    : null;

/** A provider's mark: its initial on a tile. */

/**
 * Whether the app lets this person use `w` of their own on `p` (the app's `ownWays`, the same
 * rule the server pays by). A way it does not allow never shows, even when one is still stored:
 * the server would not run on it, so Settings never says it works.
 */
const mayOwn = (p: AssistantProviderRow, w: AssistantOwnWay) =>
  !p.own_ways || p.own_ways.includes(w);

/** Whether the person has a way of their own on `p` that the app lets them use. */
const ownUsable = (p: AssistantProviderRow) =>
  (mayOwn(p, 'key') && p.own.set) || (mayOwn(p, 'plan') && !!p.plan?.set);

/** One provider, collapsed to a row: the person's own key and, where it has one, their plan sign-in. */
function OwnProviderKey({ client, p }: { client: AssistantAdapter; p: AssistantProviderRow }) {
  const { apply, refresh, keep } = useApply(client);
  const ways: ConnectionWay[] = [];
  const may = (w: AssistantOwnWay) => mayOwn(p, w);
  const poll = client.pollSignin?.bind(client);
  if (p.signin === 'grok' && poll && may('plan'))
    ways.push({
      id: 'plan',
      label: 'Grok plan',
      icon: LogInIcon,
      info: 'Run Grok models on your own SuperGrok or X Premium plan instead of an API key.',
      set: !!p.plan?.set,
      ident: p.plan?.hint,
      test: wayTest(p.plan, true),
      signin: {
        start: () => client.startSignin(p.id),
        provider: 'Grok',
        poll: async () => {
          const r = await poll(p.id);
          if (!r.done) return false;
          keep(r.status);
          lumenToast.success('Signed in');
          return true;
        },
      },
      onTest: () => client.testOwnKey(p.id, 'plan').finally(refresh),
      onRemove: () => apply(`plan:${p.id}`, () => client.signOut(p.id), 'Signed out'),
      removeTitle: 'Sign out of your Grok plan?',
      removeText: 'Your API key, if you set one, runs from then on.',
      removeLabel: 'Sign out',
    });
  if (p.signin === 'chatgpt' && may('plan'))
    ways.push({
      id: 'plan',
      label: 'ChatGPT plan',
      icon: LogInIcon,
      info: 'Run OpenAI models on your own ChatGPT plan instead of an API key.',
      set: !!p.plan?.set,
      ident: p.plan?.hint,
      test: wayTest(p.plan, true),
      signin: { start: () => client.startSignin(p.id), provider: 'ChatGPT' },
      onFinish: (url) => apply(`signin:${p.id}`, () => client.finishSignin(p.id, url), 'Signed in'),
      onTest: () => client.testOwnKey(p.id, 'plan').finally(refresh),
      onRemove: () => apply(`plan:${p.id}`, () => client.signOut(p.id), 'Signed out'),
      removeTitle: 'Sign out of your ChatGPT plan?',
      removeText: 'Your API key, if you set one, runs from then on.',
      removeLabel: 'Sign out',
    });
  if (may('key'))
    ways.push({
      id: 'key',
      label: 'API key',
      icon: KeyRoundIcon,
      info: `Your own ${p.label} key, billed by ${p.label}.`,
      set: p.own.set,
      ident: p.own.hint,
      test: wayTest(p.own),
      fields: [{ id: 'key', label: `${p.label} API key`, secret: true, prefix: p.prefix }],
      getUrl: p.keys_url,
      onSave: (v) => apply(`own:${p.id}`, () => client.ownKey(p.id, v.key ?? ''), 'Key saved'),
      onTest: () => client.testOwnKey(p.id, 'key').finally(refresh),
      onRemove: () => apply(`own:${p.id}`, () => client.ownKey(p.id, null), 'Key removed'),
      removeTitle: `Remove your ${p.label} key?`,
    });
  return (
    <LumenConnection
      id={p.id}
      name={p.label}
      ways={ways}
      use={p.use}
      onUse={(use) =>
        apply(`use:${p.id}`, () => client.settings({ own_use: { [p.id]: use as AssistantOwnWay } }))
      }
    />
  );
}

/** A person's own keys, one row a provider, and what they may spend on them. */
function Providers({ client, usage }: { client: AssistantAdapter; usage?: boolean }) {
  const { apply } = useApply(client);
  return (
    <WithStatus id="providers" client={client}>
      {(s) => {
        // A provider the app gives this person no way of their own on shows no row: what shows here
        // is exactly what the server may pay with.
        const rows = s.providers.filter((p) => !p.own_ways || p.own_ways.length > 0);
        const ownSet = rows.some(ownUsable);
        return (
          <div className="flex flex-col">
            <LumenExpandList>
              {rows.map((p) => (
                <OwnProviderKey key={p.id} client={client} p={p} />
              ))}
            </LumenExpandList>
            {ownSet && (
              <SettingField
                label="Answers run on"
                info="Your own key or plan first, with the shared credits behind it; or the shared credits first."
              >
                <ToggleGroup
                  type="single"
                  variant="outline"
                  size="sm"
                  spacing={0}
                  value={s.pay}
                  aria-label="Answers run on"
                  onValueChange={(pay) =>
                    pay && void apply('pay', () => client.settings({ pay: pay as AssistantPayer }))
                  }
                >
                  <ToggleGroupItem value="own">Your own first</ToggleGroupItem>
                  <ToggleGroupItem value="app">Credits first</ToggleGroupItem>
                </ToggleGroup>
              </SettingField>
            )}
            {ownSet && (
              <SettingField
                label="Your keys may spend"
                info="On your keys, every provider together."
              >
                <CapInput
                  label="Your monthly cap"
                  value={s.caps.own}
                  onSave={(n) => void apply('own', () => client.ownCap(n))}
                />
              </SettingField>
            )}
            {ownSet && <OwnCapUse s={s} />}
            {!usage && (
              <OwnKeyUsage
                client={client}
                always={ownSet}
                usable={rows.filter(ownUsable).map((p) => p.id)}
              />
            )}
          </div>
        );
      }}
    </WithStatus>
  );
}

/**
 * How much of the person's own monthly cap is used: the same spend rows the cap is checked
 * against, so this and the switch to shared credits never disagree.
 */
function OwnCapUse({ s }: { s: AssistantStatus }) {
  // The server's own count (key calls only, on providers still set); older servers sum own rows.
  const used =
    s.spend.own_used ??
    s.spend.rows.filter((r) => r.payer === 'own' && !r.free).reduce((a, r) => a + r.usd, 0);
  const cap = s.caps.own;
  const full = cap > 0 && used >= cap;
  return (
    <SettingField
      label="Used this month"
      info={
        full
          ? 'Your cap is used up, so the shared credits pay until next month or until you raise the cap.'
          : 'What your own API keys spent this month, against your cap. A plan sign-in counts nothing.'
      }
    >
      <div className="flex w-56 min-w-0 flex-col gap-1">
        <ShareMeter
          value={cap > 0 ? used / cap : 1}
          label={cap > 0 && !full ? undefined : 'All used'}
          wide
          capped
        />
        <span
          className="truncate text-muted-foreground text-xs"
          title={`${usd(used)} of ${usd(cap)}${full ? ' · Cap reached: credits pay' : ''}`}
        >
          <span className="num">
            {usd(used)} of {usd(cap)}
          </span>
          {full && ' · Cap reached: credits pay'}
        </span>
      </div>
    </SettingField>
  );
}

/** One provider's shared key, which an admin sets for everyone. */
function SharedProviderKey({ client, p }: { client: AssistantAdapter; p: AssistantProviderRow }) {
  const { apply, refresh } = useApply(client);
  const env = !p.app.set && !!p.app.from_env;
  return (
    <LumenConnection
      id={p.id}
      name={p.label}
      ways={[
        {
          id: 'key',
          label: 'Shared key',
          icon: KeyRoundIcon,
          info: "Everyone's answers run on it, within the allowance below.",
          set: p.app.set || env,
          ident: env ? 'From the server' : p.app.hint,
          test: wayTest(p.app),
          fields: [{ id: 'key', label: `${p.label} API key`, secret: true, prefix: p.prefix }],
          getUrl: p.keys_url,
          onSave: (v) => apply(`app:${p.id}`, () => client.appKey(p.id, v.key ?? ''), 'Key saved'),
          onTest: () => client.testAppKey(p.id).finally(refresh),
          ...(p.app.set
            ? {
                onRemove: () =>
                  apply(`app:${p.id}`, () => client.appKey(p.id, null), 'Key removed'),
                removeTitle: `Remove the shared ${p.label} key?`,
                removeText: 'Answers on it stop until a key is set again.',
              }
            : {}),
        },
      ]}
    />
  );
}

const adminOnly = <p className="text-muted-foreground text-sm">Only an admin can change these.</p>;

/** What each person may spend on the shared keys. A one-off allowance has no monthly cap: starter and grants set it. */
function SharedCap({ client, s }: { client: AssistantAdapter; s: AssistantStatus }) {
  const { apply } = useApply(client);
  if (s.allowance?.period === 'once') return null;
  return (
    <SettingField
      label="Each person may spend"
      info="A month on the shared keys, every provider together. Past it, a person's own key pays."
    >
      <CapInput
        label="Allowance per person"
        value={s.caps.app}
        onSave={(n) => void apply('cap', () => client.appCap(n))}
      />
    </SettingField>
  );
}

/** Admins only: the app's shared keys and what each person may spend on them. */
function SharedKeys({ client }: { client: AssistantAdapter }) {
  return (
    <WithStatus id="shared-keys" client={client}>
      {(s) =>
        s.admin ? (
          <div className="flex flex-col">
            <LumenExpandList>
              {s.providers.map((p) => (
                <SharedProviderKey key={p.id} client={client} p={p} />
              ))}
            </LumenExpandList>
            <SharedCap client={client} s={s} />
          </div>
        ) : (
          adminOnly
        )
      }
    </WithStatus>
  );
}

/** Admins only: one provider's shared key on a section of its own, open. */
function SharedKey({ client, id }: { client: AssistantAdapter; id: string }) {
  return (
    <WithStatus id={`shared-key:${id}`} client={client}>
      {(s) => {
        const p = s.providers.find((x) => x.id === id);
        if (!s.admin) return adminOnly;
        if (!p) return null;
        return (
          <LumenExpandList defaultOpen={p.id}>
            <SharedProviderKey client={client} p={p} />
          </LumenExpandList>
        );
      }}
    </WithStatus>
  );
}

/** Admins only: the allowance alone, for apps that give each provider its own section. */
function SharedAllowance({ client }: { client: AssistantAdapter }) {
  return (
    <WithStatus id="shared-allowance" client={client}>
      {(s) => (s.admin ? <SharedCap client={client} s={s} /> : adminOnly)}
    </WithStatus>
  );
}

// ---------------------------------------------------------------- models

function Models({ client }: { client: AssistantAdapter }) {
  const { apply } = useApply(client);
  const set = (patch: AssistantSettingsPatch) =>
    void apply('settings', () => client.settings(patch));
  return (
    <WithStatus id="models" client={client}>
      {(s) => {
        const models = s.models.map((m) => ({ value: m.id, label: m.label, group: m.group }));
        const tiers = s.tiers.map((t) => ({ value: t.id, label: t.label }));
        return (
          <div className="flex flex-col">
            <SettingColumns columns={2}>
              {s.tiers.map((t) => {
                const p = s.providers.find((x) => x.id === t.provider);
                const keyless = p && !p.app.set && !p.app.from_env && !p.own.set && !p.plan?.set;
                // The level the provider runs the model at when none is sent reads Default.
                const base = s.models.find((m) => m.id === t.model)?.default_effort;
                const efforts = EFFORTS.map((e) =>
                  e.value === base
                    ? { ...e, detail: 'Default' }
                    : e.value === 'default' && base
                      ? { ...e, detail: EFFORTS.find((x) => x.value === base)?.label }
                      : e,
                );
                return (
                  <SettingField key={t.id} label={t.label} info={t.about}>
                    <div className="flex items-center gap-2">
                      {keyless && <Badge variant="outline">No {p.label} key</Badge>}
                      <LumenSelector
                        label={`${t.label} model`}
                        size="sm"
                        className="min-w-0 flex-1"
                        value={t.model}
                        options={models}
                        onChange={(model) => set({ tiers: { [t.id]: { model } } })}
                      />
                    </div>
                    <LumenSelector
                      label={`${t.label} effort`}
                      size="sm"
                      value={t.effort}
                      options={efforts}
                      onChange={(effort) => set({ tiers: { [t.id]: { effort } } })}
                    />
                  </SettingField>
                );
              })}
            </SettingColumns>
            {s.tasks.length > 1 &&
              s.pick_tier !== false &&
              !s.models_by &&
              s.tasks.map((task) => (
                <SettingField key={task.id} label={`${task.label} starts on`}>
                  <LumenSelector
                    label={`${task.label} starts on`}
                    size="sm"
                    className="w-44"
                    value={task.tier}
                    options={tiers}
                    onChange={(tier) => set({ tasks: { [task.id]: tier } })}
                  />
                </SettingField>
              ))}
          </div>
        );
      }}
    </WithStatus>
  );
}

// ---------------------------------------------------------------- tools

function Tools({ client }: { client: AssistantAdapter }) {
  const { apply } = useApply(client);
  return (
    <WithStatus id="tools" client={client}>
      {(s) =>
        s.groups.length ? (
          <div className="flex flex-col">
            {s.groups.map((g) => (
              <SettingField key={g.id} label={g.label} info={g.about}>
                <ToggleGroup
                  type="single"
                  variant="outline"
                  size="sm"
                  spacing={0}
                  value={g.access}
                  aria-label={g.label}
                  onValueChange={(v) =>
                    v &&
                    void apply('access', () =>
                      client.settings({ access: { [g.id]: v as AssistantAccess } }),
                    )
                  }
                >
                  {ACCESS.filter(
                    (a) => (a.value !== 'draft' || g.drafts) && (a.value !== 'write' || g.writes),
                  ).map((a) => (
                    <ToggleGroupItem key={a.value} value={a.value}>
                      {a.label}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </SettingField>
            ))}
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            This app gives the assistant no tools yet.
          </p>
        )
      }
    </WithStatus>
  );
}

// ---------------------------------------------------------------- web

function ScrapeqlBlock({ client, s }: { client: AssistantAdapter; s: AssistantStatus }) {
  const { apply, refresh } = useApply(client);
  const state = s.web.scrapeql;
  if (!state) return null;
  // Reached over the app's service binding: nothing to paste, only a test.
  if (state.bound)
    return (
      <LumenExpandList>
        <LumenConnection
          id="scrapeql"
          name="ScrapeQL"
          logo={<ConnectionLogo icon={GlobeIcon} />}
          meta="Linked to this app, no token needed"
          ways={[
            {
              id: 'link',
              label: 'App link',
              icon: Link2Icon,
              info: 'This app reaches ScrapeQL over a Cloudflare service binding, so no token is stored.',
              set: true,
              test: wayTest(state),
              note: 'Set by the app',
              readOnly: true,
              ...(s.admin ? { onTest: () => client.testScrapeql().finally(refresh) } : {}),
            },
          ]}
        />
      </LumenExpandList>
    );
  return (
    <LumenExpandList>
      <LumenConnection
        id="scrapeql"
        name="ScrapeQL"
        logo={<ConnectionLogo icon={GlobeIcon} />}
        meta={state.set ? undefined : 'Search and pages that need a real browser'}
        ways={[
          {
            id: 'token',
            label: 'Service token',
            icon: KeyRoundIcon,
            info: 'A Cloudflare Access service token that ScrapeQL lets in.',
            set: state.set,
            ident: state.hint,
            test: wayTest(state),
            readOnly: !s.admin,
            fields: [
              { id: 'client_id', label: 'Client ID' },
              { id: 'client_secret', label: 'Client Secret', secret: true },
            ],
            onSave: (v) =>
              apply(
                'scrapeql',
                () =>
                  client.scrapeql({
                    client_id: v.client_id ?? '',
                    client_secret: v.client_secret ?? '',
                  }),
                'Token saved',
              ),
            ...(s.admin ? { onTest: () => client.testScrapeql().finally(refresh) } : {}),
            onRemove: () => apply('scrapeql', () => client.scrapeql(null), 'Token removed'),
            removeTitle: 'Remove the ScrapeQL token?',
            removeText: 'Search and browser pages stop until a token is set again.',
          },
        ]}
      />
    </LumenExpandList>
  );
}

function Web({ client }: { client: AssistantAdapter }) {
  const { apply } = useApply(client);
  return (
    <WithStatus id="web" client={client}>
      {(s) => (
        <div className="flex flex-col">
          <SettingField
            label="Read the web"
            info="A plain fetch of public pages and APIs from the server, never the app's own pages."
          >
            <Switch
              aria-label="Read the web"
              checked={s.web.fetch}
              onCheckedChange={(fetch) =>
                void apply('web', () => client.settings({ web: { fetch } }))
              }
            />
          </SettingField>
          <ScrapeqlBlock client={client} s={s} />
        </div>
      )}
    </WithStatus>
  );
}

// ---------------------------------------------------------------- connectors

const CONNECTOR_ACCESS_LABELS: { value: ConnectorAccess; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'read', label: 'Read' },
  { value: 'draft', label: 'Read + draft' },
];

/** Name, address and up to two sign-in headers; a pair left empty is not sent. */
const headerFields = (prefix = '') => [
  { id: `${prefix}h1`, label: 'Header', placeholder: 'CF-Access-Client-Id' },
  { id: `${prefix}v1`, label: 'Value', secret: true },
  { id: `${prefix}h2`, label: 'Header', placeholder: 'CF-Access-Client-Secret' },
  { id: `${prefix}v2`, label: 'Value', secret: true },
];
const headersOf = (v: Record<string, string>) => {
  const out: Record<string, string> = {};
  for (const i of [1, 2]) {
    const k = v[`h${i}`]?.trim();
    const val = v[`v${i}`]?.trim();
    if (k && val) out[k] = val;
  }
  return out;
};

function ConnectorRow({ client, c }: { client: AssistantAdapter; c: AssistantConnector }) {
  const { apply, refresh } = useApply(client);
  const reads = c.tools.filter((t) => t.read).length;
  const access = (v: ConnectorAccess) =>
    apply('connector', () =>
      (client.saveConnector as NonNullable<AssistantAdapter['saveConnector']>)(c.id, {
        name: c.name,
        url: c.url,
        access: v,
      }),
    );
  return (
    <LumenConnection
      id={c.id}
      name={c.name}
      logo={<ConnectionLogo icon={PlugIcon} />}
      meta={`${c.tools.length} tool${c.tools.length === 1 ? '' : 's'}${c.access === 'off' ? ' · off' : ''}`}
      ways={[
        {
          id: 'headers',
          label: 'Sign-in headers',
          icon: KeyRoundIcon,
          info: 'Sent with every call to this server, such as a Cloudflare Access service token. Kept sealed on the server and never shown again.',
          set: true,
          ident: c.headers.length ? c.headers.join(', ') : 'None',
          test: c.test
            ? {
                at: c.test.at,
                ok: c.test.ok,
                detail: c.test.detail,
                error: c.test.ok ? null : c.test.detail,
              }
            : null,
          fields: [{ id: 'url', label: 'Address', placeholder: c.url }, ...headerFields()],
          addLabel: 'Replace',
          onSave: (v) =>
            apply(
              'connector',
              () =>
                (client.saveConnector as NonNullable<AssistantAdapter['saveConnector']>)(c.id, {
                  name: c.name,
                  url: v.url?.trim() || c.url,
                  headers: headersOf(v),
                }),
              'Connector saved',
            ),
          ...(client.testConnector
            ? {
                onTest: () =>
                  (client.testConnector as (id: string) => Promise<unknown>)(c.id).finally(refresh),
              }
            : {}),
          onRemove: () =>
            apply(
              'connector',
              () => (client.removeConnector as (id: string) => Promise<AssistantStatus>)(c.id),
              'Connector removed',
            ),
          removeTitle: `Remove ${c.name}?`,
          removeText: 'The assistant stops using its tools.',
        },
      ]}
      lines={[
        { label: 'Address', value: c.url, mono: true },
        {
          label: 'Tools',
          info: 'The assistant finds these only when it needs them, so they cost nothing until used.',
          value: c.tools.length
            ? `${c.tools.map((t) => t.title ?? t.name).join(', ')} (${reads} read-only)`
            : 'None listed',
        },
      ]}
    >
      <SettingField
        label="Use"
        info="Read uses the tools the server marks read-only. Read + draft also lets the others make a card the person saves or dismisses."
      >
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          spacing={0}
          value={c.access}
          aria-label={`Use ${c.name}`}
          onValueChange={(v) => v && void access(v as ConnectorAccess)}
        >
          {CONNECTOR_ACCESS_LABELS.map((a) => (
            <ToggleGroupItem key={a.value} value={a.value}>
              {a.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </SettingField>
    </LumenConnection>
  );
}

/** Admin: the app's connectors, each an MCP server, and a row to add one. */
function Connectors({ client }: { client: AssistantAdapter }) {
  const { apply } = useApply(client);
  return (
    <WithStatus id="connectors" client={client}>
      {(s) => (
        <LumenExpandList>
          {(s.connectors ?? []).map((c) => (
            <ConnectorRow key={c.id} client={client} c={c} />
          ))}
          <LumenConnection
            id="connector-new"
            name="Add connector"
            logo={<ConnectionLogo icon={PlugIcon} />}
            meta="Any MCP server over HTTP"
            ways={[
              {
                id: 'new',
                label: 'MCP server',
                icon: PlugIcon,
                info: 'Its address (Streamable HTTP) and the headers it signs in with. It is tested before it is kept.',
                set: false,
                fields: [
                  { id: 'name', label: 'Name', placeholder: 'Web search' },
                  { id: 'url', label: 'Address', placeholder: 'https://example.com/mcp' },
                  ...headerFields(),
                ],
                addLabel: 'Add connector',
                onSave: (v) =>
                  apply(
                    'connector',
                    () =>
                      (client.addConnector as NonNullable<AssistantAdapter['addConnector']>)({
                        name: v.name?.trim() ?? '',
                        url: v.url?.trim() ?? '',
                        headers: headersOf(v),
                      }),
                    'Connector added',
                  ),
              },
            ]}
          />
        </LumenExpandList>
      )}
    </WithStatus>
  );
}

// ---------------------------------------------------------------- spend

function Spend({ client }: { client: AssistantAdapter }) {
  return (
    <WithStatus id="spend" client={client}>
      {(s) => {
        const sp = s.spend;
        // With the history route: each month, model, chat and run (`UsageHistoryView`).
        if (client.usage)
          return (
            <div className="flex flex-col gap-2">
              {sp.cap != null && sp.payer && (
                <p className="text-muted-foreground text-sm">
                  {`${usd(sp.cap)} a month on ${sp.payer === 'app' ? 'the app key' : 'your key'}`}
                </p>
              )}
              <UsageHistoryView client={client} />
            </div>
          );
        return (
          <div className="flex flex-col gap-3">
            <div className="flex items-baseline gap-2">
              <span className="font-semibold text-2xl tabular-nums">{usd(sp.usd)}</span>
              <span className="text-muted-foreground text-sm">
                {sp.month}
                {sp.cap != null &&
                  sp.payer &&
                  ` · ${usd(sp.cap)} cap on ${sp.payer === 'app' ? 'the app key' : 'your key'}`}
              </span>
            </div>
            {sp.rows.length ? (
              <div className="flex flex-col text-sm">
                {sp.rows.map((r) => (
                  <div
                    key={`${r.label}:${r.payer}`}
                    className="flex items-center gap-2 border-b py-2 last:border-b-0"
                  >
                    <span className="min-w-0 flex-1 truncate">{r.label}</span>
                    <span className="text-muted-foreground text-xs">
                      {r.payer === 'app' ? 'Shared key' : 'Your key'}
                    </span>
                    <span className="w-16 text-right text-muted-foreground text-xs tabular-nums">
                      {r.calls} calls
                    </span>
                    <span className="w-16 text-right tabular-nums">{usd(r.usd)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground text-sm">Nothing spent this month.</p>
            )}
          </div>
        );
      }}
    </WithStatus>
  );
}

// ---------------------------------------------------------------- allowance

const day = (at: number) =>
  new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

function RequestBadge({ r }: { r: AllowanceRequest }) {
  if (r.status === 'open') return <Badge variant="outline">Waiting</Badge>;
  if (r.status === 'granted') return <Badge variant="secondary">Granted</Badge>;
  return <Badge variant="outline">Declined</Badge>;
}

/** A person's allowance on the shared keys, their newest request and Request more. */
function Allowance({ client }: { client: AssistantAdapter }) {
  const { apply, busy } = useApply(client);
  const [amount, setAmount] = useState<string>('');
  const [why, setWhy] = useState('');
  const whyId = useId();
  return (
    <WithStatus id="allowance" client={client}>
      {(s) => {
        const a = s.allowance;
        const requestMore = client.requestMore;
        if (!a || !requestMore)
          return <p className="text-muted-foreground text-sm">This app sets no allowance.</p>;
        const n = (x: number) => allowanceAmount(a.unit, x);
        const r = a.request;
        const pick = amount || String(a.amounts[0] ?? '');
        const issues: FormIssue[] = [
          ...(pick ? [] : [{ where: 'Amount', message: 'Pick how much to ask for' }]),
          ...(why.trim()
            ? []
            : [{ where: 'What for', message: 'Say what it is for', target: whyId }]),
        ];
        const ask = () =>
          void apply('request', () => requestMore(Number(pick), why.trim()), 'Request sent').then(
            (ok) => ok && setWhy(''),
          );
        return (
          <div className="flex flex-col">
            <div className="flex flex-col gap-2 border-b pb-3">
              <div className="flex items-baseline gap-2">
                <span className="font-semibold text-2xl tabular-nums">{n(a.left)}</span>
                <span className="text-muted-foreground text-sm">
                  left of {n(a.total)}
                  {a.period === 'month' ? ' this month' : ''}
                </span>
              </div>
              <ShareMeter
                value={a.total > 0 ? a.used / a.total : 1}
                label={a.used < a.total ? undefined : 'All used'}
                wide
                capped
              />
            </div>
            {r && (
              <SettingField
                label={`Asked for ${n(r.amount)} · ${day(r.at)}`}
                info={r.why || undefined}
              >
                <div className="flex items-center gap-2 text-sm">
                  {r.status === 'granted' && r.granted !== undefined && (
                    <span className="tabular-nums">+{n(r.granted)}</span>
                  )}
                  <RequestBadge r={r} />
                </div>
              </SettingField>
            )}
            {r?.status === 'open' ? (
              <p className="pt-3 text-muted-foreground text-sm">
                You can ask again once this one is decided.
              </p>
            ) : (
              <div className="flex flex-col gap-2 pt-3">
                <Input
                  id={whyId}
                  aria-label="What for"
                  placeholder="What it is for"
                  className="h-8 w-full"
                  maxLength={500}
                  value={why}
                  onChange={(e) => setWhy(e.target.value)}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <LumenSelector
                    label="Amount"
                    size="sm"
                    className="w-40"
                    value={pick}
                    options={a.amounts.map((x) => ({ value: String(x), label: n(x) }))}
                    onChange={(v) => setAmount(v)}
                  />
                  <SaveButton
                    issues={issues}
                    label="Request more"
                    icon={SendIcon}
                    busy={busy === 'request'}
                    onSave={ask}
                  />
                </div>
              </div>
            )}
          </div>
        );
      }}
    </WithStatus>
  );
}

/** One request, opened in place to grant (any amount) or decline. */
function RequestRow({
  client,
  r,
  n,
  onDone,
}: {
  client: AssistantAdapter;
  r: AllowanceRequest;
  n: (x: number) => string;
  onDone: () => void;
}) {
  const [text, setText] = useState(String(r.amount));
  const [busy, setBusy] = useState<string | null>(null);
  const amountId = useId();
  const value = Number(text);
  const decide = async (action: 'grant' | 'decline') => {
    if (!client.decideRequest) return;
    setBusy(action);
    try {
      await client.decideRequest(r.id, action, action === 'grant' ? value : undefined);
      lumenToast.success(action === 'grant' ? `Granted ${n(value)}` : 'Declined');
      onDone();
    } catch (e) {
      lumenToast.error(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const issues: FormIssue[] =
    Number.isFinite(value) && value > 0
      ? []
      : [{ where: 'Grant', message: 'Grant more than 0', target: amountId }];
  return (
    <LumenExpandRow
      id={r.id}
      name={r.who}
      meta={`${n(r.amount)} · ${day(r.at)}`}
      badge={<RequestBadge r={r} />}
    >
      <div className="flex flex-col gap-3 text-sm">
        <p className="whitespace-pre-wrap">{r.why || 'No reason given.'}</p>
        {r.status === 'open' ? (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id={amountId}
              aria-label="Grant"
              inputMode="decimal"
              className="h-8 w-24 text-right tabular-nums"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <SaveButton
              issues={issues}
              label="Grant"
              busy={busy === 'grant'}
              onSave={() => void decide('grant')}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={!!busy}
              onClick={() => void decide('decline')}
            >
              Decline
            </Button>
          </div>
        ) : (
          <p className="text-muted-foreground">
            {r.status === 'granted' ? `Granted ${n(r.granted ?? r.amount)}` : 'Declined'}
            {r.decided_by ? ` by ${r.decided_by}` : ''}
            {r.decided_at ? ` · ${day(r.decided_at)}` : ''}
          </p>
        )}
      </div>
    </LumenExpandRow>
  );
}

/** Approvers: every request for more allowance, open ones first. */
function AllowanceRequests({ client }: { client: AssistantAdapter }) {
  const qc = useQueryClient();
  const key = [...assistantStatusKey(client), 'allowance-requests'];
  const q = useQuery({
    queryKey: key,
    queryFn: () => client.allowanceRequests?.() ?? Promise.resolve([]),
    enabled: !!client.allowanceRequests,
  });
  const requests = useLumenLoad(q);
  return (
    <WithStatus id="allowance-requests" client={client}>
      {(s) => {
        const a = s.allowance;
        if (!a || !client.allowanceRequests)
          return <p className="text-muted-foreground text-sm">This app sets no allowance.</p>;
        if (!a.approver)
          return <p className="text-muted-foreground text-sm">Only an approver can see these.</p>;
        return (
          <LumenPending id="assistant:allowance-requests:list" load={requests} data={q.data}>
            {(list) => {
              if (!list.length)
                return <p className="text-muted-foreground text-sm">No requests yet.</p>;
              const rows = [...list].sort(
                (x, y) => Number(y.status === 'open') - Number(x.status === 'open') || y.at - x.at,
              );
              const done = () => {
                void qc.invalidateQueries({ queryKey: assistantStatusKey(client) });
              };
              return (
                <LumenExpandList>
                  {rows.map((r) => (
                    <RequestRow
                      key={r.id}
                      client={client}
                      r={r}
                      n={(x) => allowanceAmount(a.unit, x)}
                      onDone={done}
                    />
                  ))}
                </LumenExpandList>
              );
            }}
          </LumenPending>
        );
      }}
    </WithStatus>
  );
}

/**
 * The admin's section: the app's shared keys and each person's monthly allowance on them. Put it
 * where the app keeps its admin settings, shown only to admins.
 */
export function assistantAdminSections({
  client,
  allowance = false,
  providers,
  connectors = false,
  models = false,
}: {
  client: AssistantAdapter;
  /**
   * Add Models: each tier's (each job's) model and effort for everyone. For an app whose server
   * sets `modelsBy: 'app'`; pass `models: false` to `assistantSettingsSections` beside it.
   */
  models?: boolean;
  /** Add Allowance requests (the app set `allowance` on the server). */
  allowance?: boolean;
  /** Add Connectors: outside MCP servers the assistant may use (the app set `connectors` on the server). */
  connectors?: boolean;
  /** Give each provider's shared key a section of its own (listed under Allowance) instead of one
   *  Shared model keys section: the app's providers, in order. */
  providers?: { id: string; label: string }[];
}): SettingsSectionDef[] {
  const keys: SettingsSectionDef[] = providers
    ? [
        {
          id: 'assistant-shared-allowance',
          title: 'Allowance',
          icon: CoinsIcon,
          description: 'What each person may spend on the shared keys',
          content: <SharedAllowance client={client} />,
        },
        ...providers.map((p) => ({
          id: `assistant-shared-key-${p.id}`,
          title: p.label,
          icon: KeyRoundIcon,
          description: "The key everyone's answers run on",
          sub: true,
          content: <SharedKey client={client} id={p.id} />,
        })),
      ]
    : [
        {
          id: 'assistant-shared-keys',
          title: 'Shared model keys',
          icon: KeyRoundIcon,
          description: "Keys everyone's answers run on, and the allowance",
          content: <SharedKeys client={client} />,
        },
      ];
  return [
    ...keys,
    ...(models
      ? [
          {
            id: 'assistant-job-models',
            title: 'Models',
            icon: LayersIcon,
            description: "Each job's model and effort, for everyone",
            content: <Models client={client} />,
          },
        ]
      : []),
    ...(allowance
      ? [
          {
            id: 'assistant-allowance-requests',
            title: 'Allowance requests',
            icon: InboxIcon,
            description: 'Grant or decline asks for more allowance',
            content: <AllowanceRequests client={client} />,
          },
        ]
      : []),
    ...(connectors
      ? [
          {
            id: 'assistant-connectors',
            title: 'Connectors',
            icon: PlugIcon,
            description: 'Outside services the assistant may use',
            content: <Connectors client={client} />,
          },
        ]
      : []),
  ];
}

/**
 * The assistant's Settings sections: the assistant, then Model providers, Models, Tools, Web and
 * Spend under it. Pass them to LumenShell's `shared` (or an app's own `settings`).
 */
export function assistantSettingsSections({
  client,
  name,
  web = true,
  allowance = false,
  usage = false,
  models = true,
}: {
  client: AssistantAdapter;
  /** The assistant's name, the parent section's title. */
  name: string;
  /** Show Models (each tier's model, the person's own). False when an admin picks them for
   *  everyone (`modelsBy: 'app'`, `assistantAdminSections` `models`). */
  models?: boolean;
  /** Show the Web section (the app set up `web` on the server). */
  web?: boolean;
  /** Show Allowance: what is left on the shared keys, and Request more (`allowance` on the server). */
  allowance?: boolean;
  /** Show Usage: this month's chats and runs by who paid (key, sign-in or credits); Model
   *  providers then leaves out its own spend table. */
  usage?: boolean;
}): SettingsSectionDef[] {
  return [
    {
      id: 'assistant',
      title: name,
      icon: SparklesIcon,
      description: 'How it answers, compacts and moves the screen',
      content: <General client={client} />,
    },
    {
      id: 'assistant-providers',
      title: 'Model providers',
      icon: KeyRoundIcon,
      sub: true,
      description: 'Your own key for each provider',
      content: <Providers client={client} usage={usage} />,
    },
    ...(models
      ? [
          {
            id: 'assistant-models',
            title: 'Models',
            icon: LayersIcon,
            sub: true,
            description: "Each tier's model and effort",
            content: <Models client={client} />,
          },
        ]
      : []),
    {
      id: 'assistant-tools',
      title: 'Tools',
      icon: WrenchIcon,
      sub: true,
      description: 'What the assistant may read and draft',
      content: <Tools client={client} />,
    },
    ...(web
      ? [
          {
            id: 'assistant-web',
            title: 'Web',
            icon: GlobeIcon,
            sub: true,
            description: 'Reading public pages and search',
            content: <Web client={client} />,
          },
        ]
      : []),
    {
      id: 'assistant-spend',
      title: 'Spend',
      icon: ReceiptIcon,
      sub: true,
      description: 'What each model, chat and run cost',
      content: <Spend client={client} />,
    },
    ...(usage
      ? [
          {
            id: 'assistant-usage',
            title: 'Usage',
            icon: ChartColumnIcon,
            sub: true,
            description: 'Every chat and run this month, and who paid',
            content: <AssistantUsageTable client={client} />,
          },
        ]
      : []),
    ...(allowance
      ? [
          {
            id: 'assistant-allowance',
            title: 'Allowance',
            icon: CoinsIcon,
            sub: true,
            description: 'What is left on the shared keys, and Request more',
            content: <Allowance client={client} />,
          },
        ]
      : []),
  ];
}
