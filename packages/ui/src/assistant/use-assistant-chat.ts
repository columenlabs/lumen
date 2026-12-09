// One chat with the assistant in the browser: its items built from the answer's stream as it
// comes, Stop, messages steered into or queued after a running answer, opening an older chat and
// starting anew.
import type {
  AssistantEvent,
  AssistantImage,
  AssistantMessage,
  AssistantScreenOutcome,
  AssistantTask,
  ChatItem,
  ChatUsage,
  DraftItem,
  HandOffItem,
  StepItem,
} from '@columenlabs/lumen-ui-types/assistant';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../api-fetch';
import { errorText, plainError } from '../integrations';
import type { AssistantAdapter } from './client';

/** How long a panel whose stream was cut keeps reading the chat for the answer to end, and how often. */
const RESUME_MS = 5 * 60_000;
const RESUME_EVERY_MS = 2_000;
/** A stream with no event this long is checked against the server's copy of the chat. */
const QUIET_CHECK_MS = 15_000;

/** Steps that have ended, nested ones included: how far an answer has got. */
const endedSteps = (items: readonly ChatItem[] | readonly LiveItem[]): number =>
  (items as readonly LiveItem[]).reduce((n, i) => {
    if (i.kind === 'step') return n + ('live' in i && i.live ? 0 : 1);
    if (i.kind === 'handoff' || i.kind === 'task') return n + endedSteps(i.items as LiveItem[]);
    return n;
  }, 0);

/** The browser's IANA zone, sent with each message for the assistant's bearings. */
function browserZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

// Screen calls' outcomes not yet sent (they go with the next message), kept for this tab so a
// reload neither loses them nor leaves their chips without a result.
const SCREEN_KEY = 'lumen-assistant:screen';
function readOutcomes(): Map<string, AssistantScreenOutcome> {
  try {
    const m = new Map<string, AssistantScreenOutcome>(
      JSON.parse(sessionStorage.getItem(SCREEN_KEY) ?? '[]'),
    );
    return m;
  } catch {
    return new Map();
  }
}
function keepOutcomes(m: Map<string, AssistantScreenOutcome>) {
  try {
    if (m.size) sessionStorage.setItem(SCREEN_KEY, JSON.stringify([...m].slice(-50)));
    else sessionStorage.removeItem(SCREEN_KEY);
  } catch {}
}

/**
 * An item as the panel draws it: a text still streaming, a step still running. `writing` marks a
 * running step whose tool makes a change at once, so an app can show what it changes as changing.
 */
export type LiveItem = ChatItem & { live?: boolean; writing?: boolean };

type Extra = Omit<AssistantMessage, 'message' | 'chat_id'>;

/** A message sent while an answer runs: waiting for it to end, or steered into it. */
export interface QueuedMessage {
  id: string;
  message: string;
  extra?: Extra;
  /** Sent into the running answer, not read by it yet. */
  steering?: boolean;
}

let queuedSeq = 0;
const queuedId = () => `q${++queuedSeq}`;

export interface AssistantChatState {
  chatId: string | null;
  title: string;
  items: LiveItem[];
  usage: ChatUsage | null;
  /** An answer is streaming. */
  busy: boolean;
  /** The first message waiting for the answer to end (`queue` has them all). */
  queued: string | null;
  /** Messages sent while the answer runs, in order: steering ones first wait to be read. */
  queue: QueuedMessage[];
  /** The adapter takes a message into a running answer (Steer). */
  canSteer: boolean;
  /** The chat is loading. */
  loading: boolean;
  /** The newest task open in this chat (`AssistantTask`): the composer offers to keep the next message on it. */
  task: AssistantTask | null;
  /**
   * Sends now, or while an answer runs: `steer` (the default where the adapter can) into it at its
   * next step, else queued for after it.
   */
  send: (message: string, extra?: Extra, how?: 'steer' | 'queue') => void;
  /**
   * Sends a failed turn again (Retry): `user` is the turn's message, `at` the error it ended in (or the
   * task block it ended inside), which then stops offering Retry. Its words, parts, tier and images go
   * again, with `extra` from now.
   */
  retry: (at: number, user: Extract<ChatItem, { kind: 'user' }>, extra?: Extra) => void;
  /** A queued message steered into the running answer now. */
  steerQueued: (id: string) => void;
  /** Takes a queued message out; its words and extras come back (Edit puts them in the box). */
  unqueue: (id: string) => QueuedMessage | undefined;
  stop: () => void;
  /**
   * Shows a saved chat. An answer still running in it is followed live (busy; Stop and Steer work) until
   * it ends. A read that lands after a newer message, `open` or `reset` changes nothing. Opening the
   * chat already on screen keeps its queued messages, and does nothing while its own answer streams.
   */
  open: (id: string) => Promise<void>;
  /**
   * Empties the panel for a new chat. A running answer stops streaming here but runs on in the server;
   * `open` on its chat follows it again.
   */
  reset: () => void;
  settle: (draft: DraftItem, action: 'save' | 'dismiss') => Promise<void>;
  /** Takes back a change the assistant made at once (Undo on its line). */
  undo: (step: StepItem) => Promise<void>;
  /** A screen call ended in the browser: shown on its chip, and sent with the next message. */
  screenEnded: (outcome: AssistantScreenOutcome) => void;
  /**
   * Answers the fresh-chat card (`fresh` item): `new` sends its message in a new chat, `stay`
   * sends it here again, kept in this chat.
   */
  fresh: (choice: 'new' | 'stay', extra?: Extra) => void;
}

/** What a sent message carried besides its words, to send it again (Retry, a fresh chat). */
function resendOf(user: Extract<ChatItem, { kind: 'user' }>): Extra {
  const images = (user.images ?? []).flatMap((src, i) => {
    const m = /^data:([^;]+);base64,(.*)$/.exec(src);
    const name = user.imageNames?.[i];
    return m ? [{ media_type: m[1], data: m[2], ...(name ? { name } : {}) } as AssistantImage] : [];
  });
  return {
    ...(user.refs?.length ? { refs: user.refs } : {}),
    ...(user.quote ? { quote: user.quote } : {}),
    ...(user.tier ? { tier: user.tier } : {}),
    ...(images.length ? { images } : {}),
  };
}

/**
 * Where an event lands: the chat, the task block this answer runs in, or the last hand-off section
 * when it came from inside one.
 */
function sinkOf(all: LiveItem[], handoff?: boolean): LiveItem[] {
  const top = all[all.length - 1];
  const items = top?.kind === 'task' && top.live ? (top.items as LiveItem[]) : all;
  if (!handoff) return items;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it?.kind === 'handoff') return it.items as LiveItem[];
  }
  return items;
}

/** A copy of the items with one event applied (hand-off sections copied too). */
export function applyEvent(prev: LiveItem[], e: AssistantEvent): LiveItem[] {
  const copy = (i: LiveItem): LiveItem =>
    i.kind === 'handoff' || i.kind === 'task'
      ? ({ ...i, items: (i.items as LiveItem[]).map(copy) } as LiveItem)
      : i;
  const items: LiveItem[] = prev.map(copy);
  const inside = 'handoff' in e.data && e.data.handoff === true;
  const sink = sinkOf(items, inside);
  const last = sink[sink.length - 1];
  switch (e.event) {
    case 'text':
      if (last?.kind === 'text' && last.live)
        sink[sink.length - 1] = { ...last, text: last.text + e.data.delta };
      else sink.push({ kind: 'text', text: e.data.delta, live: true });
      break;
    case 'text_end':
      if (last?.kind === 'text') sink[sink.length - 1] = { kind: 'text', text: last.text };
      break;
    case 'step_start': {
      // A second start for the same call words it again, now that its arguments are in.
      const at = sink.findIndex((i) => i.kind === 'step' && i.id === e.data.id);
      const running = at >= 0 ? sink[at] : undefined;
      if (running?.kind === 'step' && 'live' in running && running.live) {
        sink[at] = {
          ...running,
          title: e.data.title,
          ...(e.data.fold ? { fold: e.data.fold } : {}),
        };
        break;
      }
      sink.push({
        kind: 'step',
        id: e.data.id,
        tool: e.data.tool,
        title: e.data.title,
        ok: true,
        ms: 0,
        live: true,
        ...(e.data.write ? { writing: true } : {}),
        ...(e.data.fold ? { fold: e.data.fold } : {}),
      });
      break;
    }
    case 'step': {
      const { handoff: _h, ...step } = e.data;
      const at = sink.findIndex((i) => i.kind === 'step' && i.id === step.id);
      if (at >= 0) sink[at] = step;
      else sink.push(step);
      break;
    }
    case 'draft': {
      const { handoff: _h, ...draft } = e.data;
      sink.push(draft);
      break;
    }
    case 'screen': {
      // Live until the browser runs it: the panel runs a screen call once, while it is new.
      const { handoff: _h, ...call } = e.data;
      sink.push({ ...call, live: true });
      break;
    }
    case 'handoff':
      sink.push({ ...e.data, items: [] } as HandOffItem);
      break;
    case 'task': {
      // This answer runs in a task: the message just sent joins the task's block when the block is
      // right above it, else a new block opens under it; what the answer says lands in the block.
      const user = items.findLastIndex((i) => i.kind === 'user' && !i.steered);
      const above = user > 0 ? items[user - 1] : undefined;
      if (
        user >= 0 &&
        user === items.length - 1 &&
        above?.kind === 'task' &&
        above.id === e.data.id
      ) {
        const u = items.splice(user, 1)[0] as LiveItem;
        items[user - 1] = {
          ...above,
          ...e.data,
          items: [...(above.items as LiveItem[]), u],
          live: true,
        } as LiveItem;
      } else items.push({ kind: 'task', ...e.data, items: [], live: true } as LiveItem);
      break;
    }
    case 'label': {
      // The answer's title, named before it runs: it lands on the message just sent (inside the task's
      // block when the answer runs in a task).
      const mark = (list: LiveItem[]) => {
        const user = list.findLastIndex((i) => i.kind === 'user' && !i.steered);
        const tail = list[list.length - 1];
        if (tail?.kind === 'task' && list.length - 1 > user) return mark(tail.items as LiveItem[]);
        const u = list[user];
        if (u?.kind === 'user') list[user] = { ...u, label: e.data.label } as LiveItem;
      };
      mark(items);
      break;
    }
    case 'handoff_done': {
      const h = [...sink].reverse().find((i): i is HandOffItem => i.kind === 'handoff');
      if (h) h.usage = e.data.usage;
      break;
    }
    case 'advice':
      items.push({ kind: 'advice', tier: e.data.tier, label: e.data.label, live: true });
      break;
    case 'advice_done': {
      const at = items.findLastIndex((i) => i.kind === 'advice');
      const a = items[at];
      if (a?.kind === 'advice')
        items[at] = {
          kind: 'advice',
          tier: a.tier,
          label: a.label,
          ...(e.data.error ? { error: e.data.error } : {}),
        };
      break;
    }
    case 'compacted':
      items.push({ kind: 'compacted' });
      break;
    case 'fresh':
      items.push({ kind: 'fresh' });
      break;
    // A turn's end lands where the turn ran: inside its task's block, as the server keeps it, so the
    // next message for the same task joins that block (one card) instead of opening a second one.
    case 'stopped':
      sink.push({ kind: 'stopped', ...(e.data.reason ? { reason: e.data.reason } : {}) });
      break;
    case 'error':
      sink.push({
        kind: 'error',
        text: plainError(e.data.message),
        ...(e.data.code ? { code: e.data.code } : {}),
      });
      break;
  }
  return items;
}

/** An end the panel itself drew (the stream failed): where the turn ran, as `applyEvent` puts one. */
function endIn(prev: LiveItem[], end: LiveItem): LiveItem[] {
  const top = prev[prev.length - 1];
  if (top?.kind === 'task' && top.live)
    return [
      ...prev.slice(0, -1),
      { ...top, items: [...(top.items as LiveItem[]), end] } as LiveItem,
    ];
  return [...prev, end];
}

/**
 * Nothing streams any more: a text or step cut by Stop ends where it was. A screen call stays live
 * until the browser has run it (`screenEnded`).
 */
const settled = (items: LiveItem[]): LiveItem[] =>
  items.map((i) => {
    if (i.kind === 'handoff') return { ...i, items: settled(i.items as LiveItem[]) };
    if (i.kind === 'task') {
      const { live: _l, ...rest } = i;
      return { ...rest, items: settled(i.items as LiveItem[]) } as LiveItem;
    }
    if (!i.live || i.kind === 'screen') return i;
    const { live: _l, writing: _w, ...rest } = i;
    return rest as LiveItem;
  });

/**
 * A steer read by the answer: what ran before it settles, and the steer follows it. When the answer runs
 * in a task block, the steer joins that block and the block stays live, so the rest of the answer lands
 * in it too (never an Ended block with the steer and the rest under it).
 */
function steeredInto(items: LiveItem[], steer: LiveItem): LiveItem[] {
  const top = items[items.length - 1];
  const done = settled(items);
  if (top?.kind !== 'task' || !top.live) return [...done, steer];
  const block = done[done.length - 1] as LiveItem & { items: LiveItem[] };
  return [
    ...done.slice(0, -1),
    { ...block, live: true, items: [...block.items, steer] } as LiveItem,
  ];
}

/** How long Stop waits for the server to end the answer before it stops reading the stream. */
const STOP_WAIT_MS = 8_000;

export function useAssistantChat(client: AssistantAdapter): AssistantChatState {
  const [chatId, setChatId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [items, setItems] = useState<LiveItem[]>([]);
  const [usage, setUsage] = useState<ChatUsage | null>(null);
  const [task, setTask] = useState<AssistantTask | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [queue, setQueue] = useState<QueuedMessage[]>([]);
  // An adapter whose app has no steer route: Steer hides and messages queue.
  const [steerOff, setSteerOff] = useState(false);
  const abort = useRef<AbortController | null>(null);
  /**
   * Who owns the panel now: each message, `open` and `reset` takes the next number. Work started by an
   * earlier owner (a chat read still on its way, a stream that was cut off, a running answer being
   * followed) checks it when it lands and changes nothing once another has taken over, so the newest
   * action always wins and a late read never brings an earlier chat back.
   */
  const gen = useRef(0);
  /** The `open` whose Loading shows: an earlier read that lands late never turns it off. */
  const loadingFor = useRef(0);
  const outcomes = useRef<Map<string, AssistantScreenOutcome> | null>(null);
  outcomes.current ??= readOutcomes();
  const idRef = useRef<string | null>(null);
  idRef.current = chatId;

  const queueRef = useRef<QueuedMessage[]>([]);
  queueRef.current = queue;

  /** Steering messages not read (all, or those `texts`) go back to waiting, first in line. */
  const unsteer = useCallback((texts?: string[]) => {
    setQueue((q) => {
      const left = [...(texts ?? [])];
      const back = q.map((x) => {
        if (!x.steering) return x;
        if (texts) {
          const at = left.indexOf(x.message);
          if (at < 0) return x;
          left.splice(at, 1);
        }
        return { ...x, steering: false };
      });
      return back.some((x, i) => x !== q[i]) ? back : q;
    });
  }, []);

  /**
   * The server's copy shows the steers its answer read: those leave the queue, so a panel that missed
   * the `steered` event (it followed the server's copy instead of the stream) never sends one twice.
   */
  const readSteers = useCallback((list: ChatItem[]) => {
    const read: string[] = [];
    const walk = (xs: ChatItem[]) => {
      for (const x of xs) {
        if (x.kind === 'user' && x.steered) read.push(x.text);
        else if (x.kind === 'task' || x.kind === 'handoff') walk((x.items ?? []) as ChatItem[]);
      }
    };
    walk(list);
    if (!read.length) return;
    setQueue((q) => {
      const left = [...read];
      const kept = q.filter((m) => {
        if (!m.steering) return true;
        const at = left.indexOf(m.message);
        if (at < 0) return true;
        left.splice(at, 1);
        return false;
      });
      return kept.length === q.length ? q : kept;
    });
  }, []);

  // After a stream that ended without the answer's end: the chat read again every RESUME_EVERY_MS. When
  // the server is still running the answer, or holds more of it than the panel showed (`shown` ended
  // steps), the panel follows the server's copy (each read shown) until it ends, then shows it as saved.
  // False when the server has nothing more (the panel keeps what it showed, such as a refusal) or cannot
  // be read in RESUME_MS.
  const resumed = useCallback(
    async (id: string, signal: AbortSignal, shown: number) => {
      const until = Date.now() + RESUME_MS;
      let following = false;
      while (Date.now() < until && !signal.aborted) {
        await new Promise((r) => setTimeout(r, RESUME_EVERY_MS));
        let c: Awaited<ReturnType<typeof client.chat>>;
        try {
          c = await client.chat(id);
        } catch {
          continue;
        }
        if (signal.aborted) return false;
        if (!following && !c.running && endedSteps(c.items) <= shown) return false;
        following = true;
        setItems(c.items);
        readSteers(c.items);
        setUsage(c.usage ?? null);
        setTask(c.task ?? null);
        if (c.running) continue;
        return true;
      }
      return false;
    },
    [client, readSteers],
  );
  const run = useCallback(
    async (message: string, extra?: Extra, retried?: boolean) => {
      const ctl = new AbortController();
      abort.current = ctl;
      const g = ++gen.current;
      // Still this answer's panel: a reset or another chat opened since leaves it alone.
      const mine = () => gen.current === g;
      setBusy(true);
      if (message !== '/compact')
        setItems((p) => [
          ...p,
          {
            kind: 'user',
            text: message,
            at: Date.now(),
            ...(extra?.context ? { context: extra.context.label } : {}),
            ...(extra?.refs?.length ? { refs: extra.refs } : {}),
            ...(extra?.quote ? { quote: extra.quote } : {}),
            ...(extra?.tier ? { tier: extra.tier } : {}),
            ...(retried ? { retried: true } : {}),
            ...(extra?.images?.length
              ? { images: extra.images.map((i) => `data:${i.media_type};base64,${i.data}`) }
              : {}),
            ...(extra?.images?.some((i) => i.name)
              ? { imageNames: extra.images.map((i) => i.name ?? '') }
              : {}),
          },
        ]);
      // Every screen outcome not yet sent goes with this message; kept again if it fails.
      const sent = [...(outcomes.current?.values() ?? [])];
      outcomes.current?.clear();
      keepOutcomes(new Map());
      // The answer's own end reached this tab. Without it (an error, a cut, an app update) the server
      // may still be running it or have kept another end, so the panel follows the server's copy.
      let ended = false;
      // A stream that went quiet while the server's answer moved on (the server keeps each step as it
      // ends): the panel follows the server's copy instead, so the screen never sits behind it.
      let last = Date.now();
      let taken = false;
      let shown = 0;
      setItems((p) => {
        shown = endedSteps(p);
        return p;
      });
      let release: () => void = () => undefined;
      const takenOver = new Promise<void>((r) => {
        release = r;
      });
      let checking = false;
      const watch = setInterval(async () => {
        const id = idRef.current;
        if (taken || checking || !id || ctl.signal.aborted || Date.now() - last < QUIET_CHECK_MS)
          return;
        checking = true;
        try {
          const c = await client.chat(id);
          if (taken || !mine() || Date.now() - last < QUIET_CHECK_MS) return;
          if (c.running && endedSteps(c.items) <= shown) return;
          taken = true;
          setItems(c.items);
          readSteers(c.items);
          setUsage(c.usage ?? null);
          setTask(c.task ?? null);
          let now = c;
          while (now.running && !ctl.signal.aborted) {
            await new Promise((r) => setTimeout(r, RESUME_EVERY_MS));
            try {
              now = await client.chat(id);
            } catch {
              continue;
            }
            if (ctl.signal.aborted || !mine()) break;
            setItems(now.items);
            readSteers(now.items);
            setUsage(now.usage ?? null);
            setTask(now.task ?? null);
          }
          release();
        } catch {
          // a read that fails is tried again on the next check
        } finally {
          checking = false;
        }
      }, QUIET_CHECK_MS / 3);
      try {
        const sending = client.send(
          {
            message,
            ...(idRef.current ? { chat_id: idRef.current } : {}),
            ...(browserZone() ? { time_zone: browserZone() } : {}),
            ...extra,
            ...(sent.length ? { outcomes: sent } : {}),
          },
          (e) => {
            last = Date.now();
            if (taken || !mine()) return;
            if (e.event === 'step') shown += 1;
            if (e.event === 'chat') {
              idRef.current = e.data.id;
              setChatId(e.data.id);
              setTitle(e.data.title);
            } else if (e.event === 'usage') setUsage(e.data);
            else if (e.event === 'task') {
              setTask(e.data.state === 'open' ? e.data : null);
              setItems((p) => applyEvent(p, e));
            } else if (e.event === 'done') {
              ended = true;
              setUsage(e.data.usage);
            } else if (e.event === 'steered') {
              // Read by the answer here: the line moves from the queue into the chat.
              setQueue((q) => {
                const at = q.findIndex((m) => m.steering && m.message === e.data.text);
                return at < 0 ? q : [...q.slice(0, at), ...q.slice(at + 1)];
              });
              setItems((p) =>
                steeredInto(p, { kind: 'user', text: e.data.text, at: e.data.at, steered: true }),
              );
            } else if (e.event === 'unsteered') unsteer(e.data.texts);
            else {
              setItems((p) => applyEvent(p, e));
            }
          },
          ctl.signal,
        );
        // Followed from the server's copy instead: a late end of this stream changes nothing.
        sending.catch(() => undefined);
        await Promise.race([sending, takenOver]);
        if (taken) return;
        // So the panel shows what the server holds (the answer carried on, or its end kept), never
        // only what this stream saw before it was cut.
        const id = idRef.current;
        if (!ended && id && !ctl.signal.aborted) await resumed(id, ctl.signal, shown);
      } catch (err) {
        if (taken || !mine()) return;
        // The stream failed (the network dropped, the server restarted; not Stop): the answer goes on
        // on the server or its end is kept there, so the panel reads the chat again until it ends and
        // shows it as saved, never a cut-off error.
        const id = idRef.current;
        if (id && !ctl.signal.aborted && (await resumed(id, ctl.signal, shown))) return;
        for (const o of sent) if (!outcomes.current?.has(o.id)) outcomes.current?.set(o.id, o);
        if (outcomes.current) keepOutcomes(outcomes.current);
        if (ctl.signal.aborted) setItems((p) => applyEvent(p, { event: 'stopped', data: {} }));
        else setItems((p) => endIn(p, { kind: 'error', text: errorText(err) }));
      } finally {
        clearInterval(watch);
        if (abort.current === ctl) abort.current = null;
        // A reset or another chat took the panel: its answer runs on in the server, and the panel is theirs.
        if (mine()) {
          setItems(settled);
          // Steers the answer never read (Stop, an error) wait for the next answer instead.
          unsteer();
          setBusy(false);
        }
      }
    },
    [client, unsteer, resumed, readSteers],
  );

  // A queued message goes once the answer ends, one an answer.
  useEffect(() => {
    if (busy) return;
    const next = queue[0];
    if (!next || next.steering) return;
    setQueue((q) => q.slice(1));
    void run(next.message, next.extra);
  }, [busy, queue, run]);

  const canSteer = !!client.steer && !steerOff;

  // Into the running answer; refused (none runs, the model reads none) it waits in the queue.
  const steerIn = useCallback(
    async (m: QueuedMessage) => {
      const id = idRef.current;
      let steered = false;
      if (id && client.steer && abort.current)
        try {
          steered = (await client.steer(id, m.message)).steered;
        } catch (err) {
          if (err instanceof ApiError && [404, 405, 410].includes(err.status)) setSteerOff(true);
        }
      if (!steered) setQueue((q) => q.map((x) => (x.id === m.id ? { ...x, steering: false } : x)));
    },
    [client],
  );

  const send = useCallback(
    (message: string, extra?: Extra, how?: 'steer' | 'queue') => {
      const text = message.trim();
      if (!text) return;
      if (!abort.current) return void run(text, extra);
      // A steer carries words only: a message with images or pointed-at things waits for the answer
      // to end and goes whole, so none of them is lost.
      const carries = !!extra?.images?.length || !!extra?.refs?.length;
      const steer = (how ?? 'steer') === 'steer' && !carries && canSteer && !!idRef.current;
      const m: QueuedMessage = {
        id: queuedId(),
        message: text,
        ...(extra ? { extra } : {}),
        ...(steer ? { steering: true } : {}),
      };
      // Steering ones sit first: they are read before anything queued after the answer.
      setQueue((q) =>
        steer ? [...q.filter((x) => x.steering), m, ...q.filter((x) => !x.steering)] : [...q, m],
      );
      if (steer) void steerIn(m);
    },
    [run, canSteer, steerIn],
  );

  const retry = useCallback(
    (at: number, user: Extract<ChatItem, { kind: 'user' }>, extra?: Extra) => {
      if (abort.current) return;
      // `at` is the error, or the task block whose turn failed (its newest error is the one).
      const mark = (x: LiveItem): LiveItem => {
        if (x.kind === 'error') return { ...x, retried: true };
        if (x.kind !== 'task') return x;
        const inner = x.items as LiveItem[];
        const e = inner.findLastIndex((i) => i.kind === 'error');
        return e < 0
          ? x
          : ({ ...x, items: inner.map((i, j) => (j === e ? mark(i) : i)) } as LiveItem);
      };
      setItems((p) => p.map((x, i) => (i === at ? mark(x) : x)));
      void run(user.text, { ...extra, ...resendOf(user) }, true);
    },
    [run],
  );

  const itemsRef = useRef<LiveItem[]>([]);
  itemsRef.current = items;
  const fresh = useCallback(
    (choice: 'new' | 'stay', extra?: Extra) => {
      if (abort.current) return;
      const list = itemsRef.current;
      const card = list.findLastIndex((i) => i.kind === 'fresh');
      const at = list.findLastIndex((i, n) => n < card && i.kind === 'user');
      const user = list[at];
      if (card < 0 || user?.kind !== 'user') return;
      if (choice === 'new') {
        // A new chat, as New chat makes one, and the message is its first.
        setQueue([]);
        setChatId(null);
        idRef.current = null;
        setTitle('');
        setItems([]);
        setUsage(null);
        setTask(null);
        void run(user.text, { ...extra, ...resendOf(user) });
      } else {
        // The message goes again in its place, without the card.
        setItems((p) => p.slice(0, at));
        void run(user.text, { ...extra, ...resendOf(user), stay: true });
      }
    },
    [run],
  );

  const steerQueued = useCallback(
    (id: string) => {
      const m = queueRef.current.find((x) => x.id === id && !x.steering);
      if (!m || !abort.current) return;
      // Images and pointed-at things cannot ride a steer: it stays queued and goes whole.
      if (m.extra?.images?.length || m.extra?.refs?.length) return;
      const on = { ...m, steering: true };
      setQueue((q) => [
        ...q.filter((x) => x.steering),
        on,
        ...q.filter((x) => !x.steering && x.id !== id),
      ]);
      void steerIn(on);
    },
    [steerIn],
  );

  const unqueue = useCallback((id: string) => {
    const m = queueRef.current.find((x) => x.id === id && !x.steering);
    if (m) setQueue((q) => q.filter((x) => x.id !== id));
    return m;
  }, []);

  // Stop asks the server to end the answer, and the stream ends there with what was said and made
  // so far, so nothing it finished is lost. An app with no stop route (or one that does not
  // answer in a few seconds) stops reading the stream instead.
  const stop = useCallback(() => {
    const ctl = abort.current;
    const id = idRef.current;
    if (!ctl) return;
    if (!client.stop || !id) return void ctl.abort();
    const late = setTimeout(() => {
      if (abort.current === ctl) ctl.abort();
    }, STOP_WAIT_MS);
    client.stop(id).catch(() => {
      clearTimeout(late);
      if (abort.current === ctl) ctl.abort();
    });
  }, [client]);

  const reset = useCallback(() => {
    abort.current?.abort();
    abort.current = null;
    gen.current += 1;
    loadingFor.current = 0;
    setBusy(false);
    setLoading(false);
    setQueue([]);
    setChatId(null);
    idRef.current = null;
    setTitle('');
    setItems([]);
    setUsage(null);
    setTask(null);
  }, []);

  const open = useCallback(
    async (id: string) => {
      const same = idRef.current === id;
      // The chat on screen read again while its own answer runs (a queued message just went as the last
      // one ended): that answer's stream brings it up to date, so the read changes nothing and never
      // cuts the message being sent.
      if (same && abort.current) return;
      abort.current?.abort();
      abort.current = null;
      const g = ++gen.current;
      setBusy(false);
      // Messages queued for this chat stay queued when it is read again; another chat starts with none.
      if (!same) setQueue([]);
      // Reading the chat that is on screen again (a task ended, a change was kept) swaps its items in
      // place: the list stays, so the person's place in it stays. Only another chat shows Loading.
      if (idRef.current !== id) {
        loadingFor.current = g;
        setLoading(true);
      }
      let c: Awaited<ReturnType<typeof client.chat>>;
      try {
        c = await client.chat(id);
      } catch (err) {
        if (gen.current === g) setItems([{ kind: 'error', text: errorText(err) }]);
        return;
      } finally {
        if (loadingFor.current === g) {
          loadingFor.current = 0;
          setLoading(false);
        }
      }
      // Anything newer since (a message sent, a reset, another chat opened) wins over the copy this read
      // brings back: a message's own stream brings the chat up to date, and a late copy never shows an
      // earlier chat over the one on screen.
      if (gen.current !== g) return;
      {
        idRef.current = c.id;
        setChatId(c.id);
        setTitle(c.title);
        // A call that ended here but whose outcome is not sent yet shows it already.
        const kept = outcomes.current ?? new Map();
        setItems(
          c.items.map((i) => {
            const o = i.kind === 'screen' && !i.outcome ? kept.get(i.id) : undefined;
            return o && i.kind === 'screen'
              ? { ...i, outcome: { status: o.status, ...(o.text ? { text: o.text } : {}) } }
              : i;
          }),
        );
        setUsage(c.usage ?? null);
        setTask(c.task ?? null);
      }
      // Its answer is still running (opened again mid-answer, from another tab or after leaving it): the
      // panel follows the server's copy until it ends, busy, so Stop and Steer work as on a sent message.
      if (!c.running) return;
      const ctl = new AbortController();
      abort.current = ctl;
      setBusy(true);
      try {
        const until = Date.now() + RESUME_MS;
        let now = c;
        while (now.running && Date.now() < until && !ctl.signal.aborted && gen.current === g) {
          await new Promise((r) => setTimeout(r, RESUME_EVERY_MS));
          try {
            now = await client.chat(id);
          } catch {
            continue;
          }
          if (ctl.signal.aborted || gen.current !== g) break;
          setItems(now.items);
          readSteers(now.items);
          setUsage(now.usage ?? null);
          setTask(now.task ?? null);
        }
      } finally {
        if (abort.current === ctl) abort.current = null;
        if (gen.current === g) {
          setItems(settled);
          unsteer();
          setBusy(false);
        }
      }
    },
    [client, readSteers, unsteer],
  );

  // Puts a settled card or an undone line back in place, in a hand-off section too.
  const replace = useCallback((next: DraftItem | StepItem) => {
    const swap = (list: LiveItem[]): LiveItem[] =>
      list.map((i) =>
        i.kind === next.kind && i.id === next.id
          ? next
          : i.kind === 'handoff' || i.kind === 'task'
            ? ({ ...i, items: swap(i.items as LiveItem[]) } as LiveItem)
            : i,
      );
    setItems(swap);
  }, []);

  const settle = useCallback(
    async (draft: DraftItem, action: 'save' | 'dismiss') => {
      const id = idRef.current;
      if (!id) return;
      replace(await client.settleDraft(id, draft.id, action));
    },
    [client, replace],
  );

  const undo = useCallback(
    async (step: StepItem) => {
      const id = idRef.current;
      if (!id) return;
      replace(await client.undoWrite(id, step.id));
    },
    [client, replace],
  );

  const screenEnded = useCallback((o: AssistantScreenOutcome) => {
    outcomes.current?.set(o.id, o);
    if (outcomes.current) keepOutcomes(outcomes.current);
    const outcome = { status: o.status, ...(o.text ? { text: o.text } : {}) };
    const mark = (list: LiveItem[]): LiveItem[] =>
      list.map((i) =>
        i.kind === 'screen' && i.id === o.id
          ? { kind: 'screen', id: i.id, label: i.label, moves: i.moves, outcome }
          : i.kind === 'handoff' || i.kind === 'task'
            ? ({ ...i, items: mark(i.items as LiveItem[]) } as LiveItem)
            : i,
      );
    setItems(mark);
  }, []);

  return {
    chatId,
    title,
    items,
    usage,
    busy,
    queued: queue[0]?.message ?? null,
    queue,
    canSteer,
    loading,
    task,
    send,
    retry,
    steerQueued,
    unqueue,
    stop,
    open,
    reset,
    settle,
    undo,
    screenEnded,
    fresh,
  };
}
