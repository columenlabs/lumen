# Image marking: `MarkableImage`, `ImageMarkup`

## Use it for

Letting a person point at areas of an image before it is sent to the assistant: "this corner", "make this part bigger". `LumenComposer` (and so `LumenAssistant`) draws every image waiting to be sent as a `MarkableImage`, so marking works in every app's chat with no code. A box of your own that sends images (a comment, a note) draws its thumbnails with `MarkableImage` too.

It is built on Annotorious (`@annotorious/react`, BSD-3): boxes and outlines on an image, which you can move, resize and remove. It has no freehand pen.

## Anatomy

- Thumbnail: a click opens the dialog. A badge reads "N marked". The × removes the image.
- Dialog "Mark areas": Box and Outline tools, Cancel ×, and Save ✓ (filled). Under the tools is the image you drag on. Beside it (on a phone, under it) is the numbered list: one note field and one Remove per area.
- A click without a drag makes no mark. 20 marks at most, and each note holds up to 500 characters.
- Save draws each numbered outline on the image and keeps the areas as `AssistantImage.marks` (number, box in image pixels, outline points, note). Opening it again edits the same marks on the clean picture (`unmarkedImage`).
- The model gets the drawn image plus one text part listing each mark (lumen-ai `imageMarksText`). The chat panel leaves that text out, because the image already shows the marks.

## Do / Don't

```tsx
// ✓ The images waiting to be sent, each one markable; keep the returned image as it comes (marks included).
{images.map((img, i) => (
  <MarkableImage key={i} image={img} index={i}
    onChange={(next) => setImages((p) => p.map((x, j) => (j === i ? next : x)))}
    onRemove={() => setImages((p) => p.filter((_, j) => j !== i))} />
))}

// ✗ Dropping `marks` when the image is stored or sent: the model then sees numbers with no notes.
// ✗ A drawing tool of your own (canvas, SVG) to mark images.
```

## Checked by

No `lumen-ship check` rule yet.
