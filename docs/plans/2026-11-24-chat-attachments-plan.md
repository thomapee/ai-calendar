# Attachments in the chat box (plan 9)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this
> plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The student pastes, drags in or picks images and files in the AI message box, as in
the Gemini app; the model sees images at once and can work on any file with its tools.

**Spec:** [product.md](../product.md) §3, [vision.md](../vision.md). Deleted after the merge.

## Facts

- Pi 1.6.0: `session.prompt(text, { images })` and `session.steer(text, images)` take
  `ImageContent[]` (`{ type: "image", data: base64, mimeType }`); they are stored in the session
  file with the user message. Pi exports `resizeImage` (the same limits its `read` tool uses).
- The preload already exposes `api.pathForFile(file)` (`webUtils.getPathForFile`); a pasted
  clipboard image has no path (empty string).
- Each user message already carries a `<context>` block (time, 作業, 時段) that the chat hides
  (`main/agent/context.ts`); `edit` reuses the old block with a fresh time.

## Rulings (copied from the Gemini app and Claude Code)

- **Ways in:** Ctrl+V (images and files on the clipboard), drag and drop onto the panel, and a
  paper-clip button (multi-select file picker). Each attachment shows as a chip above the box
  (image thumbnail or file icon, name, ×). The message can be sent with attachments and no text.
  At most 10 attachments per message; more shows a toast.
- **Files on disk stay where they are:** a dragged or picked file is referenced by its absolute
  path; nothing is copied.
- **Pasted data without a path** (a screenshot) is saved by main to
  `<conversations dir>\attachments\<yyyyMMdd-HHmmss>-<n>.png` (the app's data folder, beside the
  conversations; product.md leaves their place open).
- **To the model:** the `<context>` block gains one line per attachment, `附件：<absolute path>`.
  Images (png, jpeg, webp, up to 20 MB each) are also sent inline, resized with Pi's
  `resizeImage`, so the model sees them without a tool call. Other files (PDF, Word, …) go by path
  only; the existing prompt already tells it how to read them. Steering a running reply carries
  attachments too.
- **In the chat:** the student's message shows its attachments as chips under the text:
  thumbnail (images, made in main with Electron `nativeImage`, about 96 px high, cached per
  entry) or file icon, and the name; clicking one opens the file in its default app (main checks
  the path is one this message carries). A missing file shows the chip greyed, 「檔案已不在」.
- **Editing** a message keeps its attachments (paths and inline images).
- **Prompt:** one line: 訊息的 附件 是學生附上的檔案，圖片已經直接給你看了，其他檔案用工具讀.

## Review focus

1. A pasted screenshot and a dragged PDF in one message: the model answers about the image
   without a `read` call and opens the PDF by path.
2. Reopening a conversation and editing an older message: attachments still shown and still sent.
3. Opening an attachment chip cannot open an arbitrary path the renderer names.
4. A huge image (e.g. 8000×8000) does not blow the request; a non-image file is never inlined.
5. 教材 stays read-only: an attached 教材 file is readable, never writable.

---

### Task 1: Main side

- [ ] `context.ts`: `contextBlock` takes `attachments: string[]` and adds the `附件：` lines;
      `splitContext` also returns them. Tests.
- [ ] `agent.ts`: `send(text, ctx, attachments)` and `edit` build the images (read, check type and
      size, `resizeImage`) and pass `images` to `prompt`/`steer`; edit reuses the old message's
      paths and images. A `saveAttachment(bytes, ext)` for pasted data. Tests with the faux
      provider (images reach the request; edit keeps them).
- [ ] `view.ts`: `UserView.attachments: { path, name, isImage, thumbnail?, missing }[]` from the
      block and the message's images (thumbnail dep injected). `api`: `agentSend(text, ctx,
    attachments)`, `agentSaveAttachment(bytes, name)`, `agentOpenAttachment(entryId, path)`.
      Tests.
- [ ] Prompt line. Commit `feat: attach files and images to ai messages`.

### Task 2: Renderer, docs, live check

- [ ] `Composer`: paste, drop, paper-clip, chips, send with attachments only. `UserMessage`:
      attachment chips. Tests.
- [ ] product.md §3 and architecture.md.
- [ ] Live check (about US$0.02): a pasted screenshot question; a dragged PDF summary; reopen and
      edit. Screenshot.
- [ ] Whole-branch review; fixes test-first; merge on the owner's word.
