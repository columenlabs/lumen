/**
 * The kit's tool sources (MCP servers, plain functions) as an AI SDK tool set, with the person's
 * access applied: Off leaves a group out, Read keeps its reads, Read + draft adds its writes as
 * drafts (a card the person saves; nothing changes), Read + write runs writes at once.
 */
import type { AssistantAccess } from '@columenlabs/lumen-ui-types/assistant';
import { type JSONSchema7, type ToolSet, jsonSchema, tool } from 'ai';
import { type OpenTools, type ToolDef, type ToolSource, toolName } from '../assistant/tools';

/** A group's tools to open for one answer, at the person's access. */
export interface SourceAt {
  group: string;
  access: AssistantAccess;
  source: ToolSource;
  /** The group runs writes at once on Read + write; else a write drafts. */
  writes?: boolean;
  /**
   * An outside server's group (a connector's): its tools' own titles are never shown as a step's
   * words. Its tools are on the prompt like every other (no tool search).
   */
  lazy?: boolean;
  /** The group's name ("ScrapeQL"). */
  label?: string;
}

/** A write the model asked for while its group drafts: the card's content. */
export interface DraftCall {
  /** The model's tool call id: a card keeps it as its own. */
  call?: string;
  group: string;
  tool: string;
  args: unknown;
}

export interface AiToolsOptions {
  /** A draft's card was made: return what the model is told (its id, "a card is on screen"). */
  draft?: (d: DraftCall) => Promise<unknown>;
  /** A write ran at once: what it did, for Undo. Its answer is added to the model's result. */
  wrote?: (w: DraftCall & { result: unknown }) => Promise<unknown>;
  /** Every call's outcome, for the app's meter: shapes only. */
  called?: (c: { group: string; tool: string; ok: boolean; ms: number; error?: string }) => void;
  /** A result handed to the model is cut past this many characters. */
  maxChars?: number;
}

/** One tool offered this answer, as the instructions describe the set. */
export interface ToolInfo {
  name: string;
  group: string;
  kind: 'read' | 'draft' | 'write';
  find: boolean;
  /** The tool's own title, in words a person reads ("Read the design guide"). */
  title?: string;
  /** From an outside server's group (`SourceAt.lazy`). */
  lazy?: boolean;
}

/** Tools open for one answer, as the AI SDK's set, and how to let them go. */
export interface OpenedTools {
  tools: ToolSet;
  /** Names of the reads. */
  reads: string[];
  /** Each tool offered: its name, group, kind and whether it is an app's find. */
  info: ToolInfo[];
  /** Each labelled group's name (`SourceAt.label`). */
  labels?: Record<string, string>;
  failed: number;
  close(): Promise<void>;
}

/** A picture a tool result carries for the model (`ToolDef.images`). */
export interface ToolImage {
  media_type: string;
  data: string;
}

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
/** Most pictures one result hands the model, and their total base64 size. */
export const TOOL_IMAGES_MAX = 8;
export const TOOL_IMAGE_CHARS = 4_000_000;

/** A result's pictures (a `ToolDef.images` tool), checked and capped, and the rest of it. */
export function splitImages(out: unknown): { rest: unknown; images: ToolImage[] } {
  if (!out || typeof out !== 'object' || Array.isArray(out) || !('images' in out))
    return { rest: out, images: [] };
  const { images: raw, ...rest } = out as { images?: unknown };
  const images: ToolImage[] = [];
  let chars = 0;
  for (const i of Array.isArray(raw) ? raw : []) {
    const img = i as Partial<ToolImage> | null;
    if (!img || typeof img.data !== 'string' || !IMAGE_TYPES.has(String(img.media_type))) continue;
    if (images.length >= TOOL_IMAGES_MAX || chars + img.data.length > TOOL_IMAGE_CHARS) break;
    chars += img.data.length;
    images.push({ media_type: String(img.media_type), data: img.data });
  }
  return { rest, images };
}

const withoutMeta = (schema: Record<string, unknown>) => {
  const { $schema: _, ...rest } = schema;
  return { type: 'object', ...rest };
};

function describe(def: ToolDef, kind: 'read' | 'draft' | 'write') {
  const lead =
    kind === 'draft'
      ? "DRAFT ONLY: this call changes nothing. It puts a card on the person's screen that they Save or Dismiss. "
      : kind === 'write'
        ? 'WRITES AT ONCE: this call makes the change now; the person can undo it. '
        : '';
  return `${lead}${def.title ? `${def.title}. ` : ''}${def.description ?? ''}`.slice(0, 4000);
}

/** A `ToolDef.images` tool's output as the model gets it: its words as JSON, then each picture. */
export function imageOutput(output: unknown) {
  const o = output as { result?: unknown; images?: ToolImage[] } | null;
  const images = o && typeof o === 'object' && Array.isArray(o.images) ? o.images : [];
  if (!images.length)
    return typeof output === 'string'
      ? { type: 'text' as const, value: output }
      : { type: 'json' as const, value: (output ?? null) as never };
  const words = o?.result;
  return {
    type: 'content' as const,
    value: [
      {
        type: 'text' as const,
        text: typeof words === 'string' ? words : JSON.stringify(words ?? null),
      },
      ...images.map((i) => ({
        type: 'image-data' as const,
        data: i.data,
        mediaType: i.media_type,
      })),
    ],
  };
}

/**
 * The same mapping for a saved chat's earlier turns, where the tool that answered may not be open: an output
 * shaped as an images tool gives it (`{ result, images }`, each a picture), so a later turn shows the model the
 * same pictures, not their base64 as JSON text, and its prompt matches the cached one. Any other output is
 * left as the SDK's default.
 */
export function historyOutput({ output }: { output: unknown }) {
  const o = output as Record<string, unknown> | null;
  const pictured =
    !!o &&
    typeof o === 'object' &&
    !Array.isArray(o) &&
    Object.keys(o).every((k) => k === 'result' || k === 'images') &&
    Array.isArray(o.images) &&
    o.images.length > 0 &&
    (o.images as unknown[]).every(
      (i) =>
        !!i &&
        typeof (i as ToolImage).data === 'string' &&
        /^image\//.test(String((i as ToolImage).media_type)),
    );
  if (pictured) return imageOutput(output);
  return typeof output === 'string'
    ? { type: 'text' as const, value: output }
    : { type: 'json' as const, value: (output ?? null) as never };
}

/** Opens every source at once; one that fails is counted and left out. */
export async function openAiTools(
  sources: SourceAt[],
  o: AiToolsOptions = {},
): Promise<OpenedTools> {
  const live = sources.filter((s) => s.access !== 'off');
  const results = await Promise.allSettled(live.map((s) => s.source()));
  const opened: { s: SourceAt; open: OpenTools }[] = [];
  results.forEach((r, i) => {
    const s = live[i];
    if (r.status === 'fulfilled' && s) opened.push({ s, open: r.value });
  });
  const max = o.maxChars ?? 16_000;
  const tools: ToolSet = {};
  const reads: string[] = [];
  const info: ToolInfo[] = [];
  for (const { s, open } of opened)
    for (const def of open.tools) {
      const canWrite = s.access === 'draft' || s.access === 'write';
      if (!def.read && !canWrite) continue;
      const kind = def.read ? 'read' : s.access === 'write' && s.writes ? 'write' : 'draft';
      if (kind === 'draft' && !o.draft) continue;
      const name = toolName(s.group, def.name);
      if (kind === 'read') reads.push(name);
      info.push({
        name,
        group: s.group,
        kind,
        find: !!def.find,
        // A lazy group's titles come from an outside server: never shown as a step's words.
        ...(def.title && !s.lazy ? { title: def.title } : {}),
        ...(s.lazy ? { lazy: true } : {}),
      });
      tools[name] = tool({
        description: describe(def, kind),
        inputSchema: jsonSchema(withoutMeta(def.inputSchema) as JSONSchema7),
        execute: async (args: unknown, { toolCallId }) => {
          const call = toolCallId;
          if (kind === 'draft') return o.draft?.({ call, group: s.group, tool: def.name, args });
          const t0 = Date.now();
          try {
            const out = await open.call(def.name, args);
            o.called?.({ group: s.group, tool: def.name, ok: true, ms: Date.now() - t0 });
            // Pictures never count toward the cut: the rest is cut, then they go back with it.
            const { rest, images } = def.images ? splitImages(out) : { rest: out, images: [] };
            const text = typeof rest === 'string' ? rest : JSON.stringify(rest);
            const cut = text.length > max ? `${text.slice(0, max)} …(cut)` : rest;
            const shown = images.length ? { result: cut, images } : cut;
            if (kind === 'write' && o.wrote) {
              const change = await o.wrote({
                call,
                group: s.group,
                tool: def.name,
                args,
                result: out,
              });
              if (change !== undefined) return { result: shown, change };
            }
            return shown;
          } catch (err) {
            const error = String((err as Error)?.message ?? err).slice(0, 500);
            o.called?.({ group: s.group, tool: def.name, ok: false, ms: Date.now() - t0, error });
            return { error };
          }
        },
        // A tool with pictures hands them to the model as images; the same output always maps to the
        // same parts, so a later turn's prompt is the same and stays cached.
        ...(def.images
          ? { toModelOutput: ({ output }: { output: unknown }) => imageOutput(output) }
          : {}),
      });
    }
  return {
    tools,
    reads,
    info,
    labels: Object.fromEntries(opened.flatMap(({ s }) => (s.label ? [[s.group, s.label]] : []))),
    failed: results.filter((r) => r.status === 'rejected').length,
    close: async () => {
      await Promise.all(opened.map((x) => x.open.close().catch(() => undefined)));
    },
  };
}
