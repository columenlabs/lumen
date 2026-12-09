import {
  Annotorious,
  type AnnotoriousImageAnnotator,
  type ImageAnnotation,
  ImageAnnotator,
  useAnnotations,
  useAnnotator,
} from '@annotorious/react';

type Annotator = AnnotoriousImageAnnotator<ImageAnnotation>;
import {
  ASSISTANT_IMAGE_MARKS_MAX,
  ASSISTANT_IMAGE_MARK_NOTE_MAX,
  type AssistantImage,
  type AssistantImageMark,
} from '@columenlabs/lumen-ui-types/assistant';
import { CheckIcon, PentagonIcon, SquareDashedIcon, Trash2Icon, XIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { IconButton } from '../icon-button';
import { cn } from '../lib/utils';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/dialog';
import { Input } from '../ui/input';

/** The colour marks are drawn in, on screen and on the saved image. */
const MARK = '#a855f7' as const;
/** How marks are drawn while marking (one object, so the annotator is never restyled on a render). */
const MARK_STYLE = { fill: MARK, fillOpacity: 0.15, stroke: MARK, strokeWidth: 2 };
/** A drag shorter than this (image pixels) is a click, not a mark. */
const MARK_MIN = 4;

const urlOf = (i: AssistantImage) => `data:${i.media_type};base64,${i.data}`;

/** A marked image's unmarked picture, so marking it again starts from the clean image with its marks to edit. */
const originals = new Map<string, string>();
const keyOf = (data: string) => `${data.length}:${data.slice(-64)}`;
/** The image as it was before any marks were drawn on it (itself when it has none). */
export function unmarkedImage(img: AssistantImage): AssistantImage {
  const data = img.marks?.length ? originals.get(keyOf(img.data)) : undefined;
  return data ? { ...img, data, marks: undefined } : img;
}

type Geo = {
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  points?: number[][];
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  rot?: number;
};

/** A box turned by `rot` (radians, about its centre) as its four corners. */
function corners(g: Geo): [number, number][] | undefined {
  if (!g.rot || g.x === undefined || g.y === undefined || !g.w || !g.h) return undefined;
  const cx = g.x + g.w / 2;
  const cy = g.y + g.h / 2;
  const c = Math.cos(g.rot);
  const s = Math.sin(g.rot);
  return (
    [
      [g.x, g.y],
      [g.x + g.w, g.y],
      [g.x + g.w, g.y + g.h],
      [g.x, g.y + g.h],
    ] as const
  ).map(([x, y]) => [
    Math.round(cx + (x - cx) * c - (y - cy) * s),
    Math.round(cy + (x - cx) * s + (y - cy) * c),
  ]);
}

function markOf(a: ImageAnnotation, n: number, note: string): AssistantImageMark {
  const g = a.target.selector.geometry as Geo;
  const b = g.bounds;
  const pts = g.points
    ? g.points.map(([x = 0, y = 0]) => [Math.round(x), Math.round(y)] as [number, number])
    : corners(g);
  return {
    n,
    box: [
      Math.round(b.minX),
      Math.round(b.minY),
      Math.round(b.maxX - b.minX),
      Math.round(b.maxY - b.minY),
    ],
    ...(pts && { pts }),
    note: note.trim().slice(0, ASSISTANT_IMAGE_MARK_NOTE_MAX),
  };
}

/** A saved mark back as an annotation, so it can be moved, resized or removed again. */
function annotationOf(m: AssistantImageMark): ImageAnnotation {
  const id = `mark-${m.n}`;
  const [x, y, w, h] = m.box;
  const bounds = { minX: x, minY: y, maxX: x + w, maxY: y + h };
  const selector = m.pts?.length
    ? { type: 'POLYGON', geometry: { points: m.pts, bounds } }
    : { type: 'RECTANGLE', geometry: { x, y, w, h, bounds } };
  return { id, bodies: [], target: { annotation: id, selector } } as unknown as ImageAnnotation;
}

/** The clean image with each mark's outline and number drawn on it, as the model will see it. */
async function drawMarks(
  img: AssistantImage,
  marks: AssistantImageMark[],
): Promise<AssistantImage> {
  const el = new Image();
  el.src = urlOf(img);
  await el.decode();
  const canvas = document.createElement('canvas');
  canvas.width = el.naturalWidth;
  canvas.height = el.naturalHeight;
  const g = canvas.getContext('2d');
  if (!g) return img;
  g.drawImage(el, 0, 0);
  const s = Math.max(2, canvas.width / 400);
  g.lineWidth = s;
  for (const m of marks) {
    g.strokeStyle = MARK;
    g.beginPath();
    if (m.pts?.length) m.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    else g.rect(...m.box);
    g.closePath();
    g.stroke();
    const r = s * 6;
    const cx = Math.max(r, m.box[0]);
    const cy = Math.max(r, m.box[1]);
    g.fillStyle = MARK;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fff';
    g.font = `600 ${Math.round(s * 7)}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(m.n), cx, cy);
  }
  const url = canvas.toDataURL(img.media_type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.9);
  const parts = /^data:([^;]+);base64,(.*)$/.exec(url);
  if (!parts?.[1] || !parts[2]) return img;
  return { ...img, media_type: parts[1] as AssistantImage['media_type'], data: parts[2] };
}

function Seed({
  marks,
  held,
}: { marks: AssistantImageMark[]; held: { current: Annotator | undefined } }) {
  const anno = useAnnotator<Annotator | undefined>();
  held.current = anno;
  const seeded = useRef(false);
  useEffect(() => {
    if (!anno || seeded.current) return;
    seeded.current = true;
    if (marks.length) anno.setAnnotations(marks.map(annotationOf), true);
  }, [anno, marks]);
  useEffect(() => {
    if (!anno) return;
    // A click without a drag leaves a mark too small to see: it is taken back at once.
    const made = (x: unknown) => {
      const a = x as ImageAnnotation;
      const b = (a.target.selector.geometry as Geo).bounds;
      if (b.maxX - b.minX < MARK_MIN || b.maxY - b.minY < MARK_MIN) anno.removeAnnotation(a.id);
      else if (anno.getAnnotations().length > ASSISTANT_IMAGE_MARKS_MAX)
        anno.removeAnnotation(a.id);
      // A new mark is let go at once, so the next drag draws the next one (a click on a mark edits it).
      else setTimeout(() => anno.cancelSelected(), 0);
    };
    anno.on('createAnnotation', made);
    return () => anno.off('createAnnotation', made);
  }, [anno]);
  return null;
}

function MarkList({
  notes,
  setNotes,
}: {
  notes: Record<string, string>;
  setNotes: (n: Record<string, string>) => void;
}) {
  const list = useAnnotations<ImageAnnotation>();
  const anno = useAnnotator();
  if (!list.length)
    return <p className="text-sm text-muted-foreground">Drag on the image to mark an area.</p>;
  return (
    <ol className="flex flex-col gap-1.5" aria-label="Marked areas">
      {list.map((a, i) => (
        <li key={a.id} className="flex items-center gap-2">
          <span
            className="num grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold text-white"
            style={{ background: MARK }}
          >
            {i + 1}
          </span>
          <Input
            className="h-8"
            aria-label={`Note for area ${i + 1}`}
            placeholder="What about this area?"
            maxLength={ASSISTANT_IMAGE_MARK_NOTE_MAX}
            value={notes[a.id] ?? ''}
            onFocus={() => anno?.setSelected(a.id)}
            onChange={(e) => setNotes({ ...notes, [a.id]: e.target.value })}
          />
          <IconButton
            icon={Trash2Icon}
            label={`Remove area ${i + 1}`}
            onClick={() => anno?.removeAnnotation(a.id)}
          />
        </li>
      ))}
    </ol>
  );
}

function SaveMarks({
  clean,
  notes,
  onSave,
  release,
}: {
  clean: AssistantImage;
  notes: Record<string, string>;
  onSave: (img: AssistantImage) => void;
  /** Lets go of the mark being edited before the dialog closes (its handles would be drawn at no size). */
  release: () => void;
}) {
  const list = useAnnotations<ImageAnnotation>();
  const [busy, setBusy] = useState(false);
  return (
    <IconButton
      icon={CheckIcon}
      label="Save marks"
      variant="default"
      busy={busy}
      onClick={async () => {
        release();
        const marks = list.map((a, i) => markOf(a, i + 1, notes[a.id] ?? ''));
        if (!marks.length) return onSave({ ...clean, marks: undefined });
        setBusy(true);
        try {
          const drawn = await drawMarks(clean, marks);
          originals.set(keyOf(drawn.data), clean.data);
          onSave({ ...drawn, marks });
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}

/**
 * Mark areas on an image (Annotorious): a box or an outline per area, each numbered with its own note.
 * Saving draws the numbered outlines on the image and keeps them as `marks`, which the model reads as
 * text beside it; opening a marked image again edits the same marks on the clean picture.
 */
export function ImageMarkup({
  image,
  open,
  onOpenChange,
  onSave,
}: {
  image: AssistantImage;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (image: AssistantImage) => void;
}) {
  const clean = unmarkedImage(image);
  const marks = clean === image ? [] : (image.marks ?? []);
  const [tool, setTool] = useState<'rectangle' | 'polygon'>('rectangle');
  const [notes, setNotes] = useState<Record<string, string>>(() =>
    Object.fromEntries(marks.map((m) => [`mark-${m.n}`, m.note])),
  );
  const held = useRef<Annotator | undefined>(undefined);
  const release = () => held.current?.cancelSelected();
  const close = (o: boolean) => {
    if (!o) release();
    onOpenChange(o);
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-4xl" showCloseButton={false}>
        <Annotorious>
          <Seed marks={marks} held={held} />
          <div className="flex min-w-0 items-center gap-1">
            <DialogTitle className="mr-auto min-w-0 truncate" title={image.name}>
              Mark areas
            </DialogTitle>
            <DialogDescription className="sr-only">
              Drag on the image to mark areas, then add a note to each.
            </DialogDescription>
            <IconButton
              icon={SquareDashedIcon}
              label="Box"
              pressed={tool === 'rectangle'}
              onClick={() => setTool('rectangle')}
            />
            <IconButton
              icon={PentagonIcon}
              label="Outline"
              pressed={tool === 'polygon'}
              onClick={() => setTool('polygon')}
            />
            <IconButton icon={XIcon} label="Cancel" onClick={() => close(false)} />
            <SaveMarks clean={clean} notes={notes} onSave={onSave} release={release} />
          </div>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_18rem]">
            <div className="min-w-0 touch-none overflow-hidden rounded-md border">
              <ImageAnnotator tool={tool} drawingEnabled drawingMode="drag" style={MARK_STYLE}>
                <img
                  src={urlOf(clean)}
                  alt={image.name || 'Image to mark'}
                  className="block max-h-[60dvh] w-full object-contain"
                />
              </ImageAnnotator>
            </div>
            <MarkList notes={notes} setNotes={setNotes} />
          </div>
        </Annotorious>
      </DialogContent>
    </Dialog>
  );
}

/**
 * An image waiting to be sent, as a thumbnail: a click opens `ImageMarkup`, a badge counts its marks
 * and its × takes it off. The assistant's composer and an app's own comment boxes share it.
 */
export function MarkableImage({
  image,
  index,
  onChange,
  onRemove,
  className,
}: {
  image: AssistantImage;
  index: number;
  onChange: (image: AssistantImage) => void;
  onRemove: () => void;
  /** The thumbnail's size and fit (default a 48px square). */
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const n = image.marks?.length ?? 0;
  return (
    <span className="relative">
      <button
        type="button"
        aria-label={`Mark areas on image ${index + 1}`}
        title={n ? `${n} marked · click to change` : 'Mark areas'}
        className="block rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        onClick={() => setOpen(true)}
      >
        <img
          src={urlOf(image)}
          alt={image.name || `Image ${index + 1}`}
          className={cn('size-12 rounded-md border object-cover', className)}
        />
      </button>
      {n > 0 && (
        <span className="num pointer-events-none absolute bottom-0.5 left-0.5 rounded bg-background/90 px-1 text-xs leading-4 font-medium whitespace-nowrap">
          {n} marked
        </span>
      )}
      <button
        type="button"
        aria-label={`Remove image ${index + 1}`}
        className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full border bg-background text-muted-foreground hover:text-foreground"
        onClick={onRemove}
      >
        <XIcon className="size-3" />
      </button>
      {open && (
        <ImageMarkup
          image={image}
          open
          onOpenChange={setOpen}
          onSave={(next) => {
            onChange(next);
            setOpen(false);
          }}
        />
      )}
    </span>
  );
}
