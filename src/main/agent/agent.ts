import type {
  AgentSession,
  AgentSessionEvent,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import type { Api, ImageContent, Model, Usage } from "@earendil-works/pi-ai";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import type {
  AgentEvent,
  AgentView,
  AiContext,
  ConversationSummary,
  FileRestoreSummary,
} from "../../shared/agent";
import { ActionError } from "../actions";
import { STOPPED } from "../browser";
import { setReadOnly, workspaceRoot, type Disk } from "../courses";
import type { Store } from "../store";
import type { TronClass, TronClassCheck } from "../tronclass";
import {
  attachedImages,
  runsWhenOpened,
  savePasted,
  uniqueAttachments,
} from "./attachments";
import {
  contextBlock,
  refreshBlock,
  splitContext,
  withContext,
} from "./context";
import { createCheckpoints } from "./checkpoints";
import { guardedFileTools } from "./guard";
import { googleToolsExtension, supportsGoogleTools } from "./google-tools";
import type { Keys } from "./keys";
import { providerName } from "./keys";
import { loadPi, loadTransientCheck, type ModelRuntime } from "./pi";
import { materialDirs, systemPrompt } from "./prompt";
import {
  createClassifier,
  GOOGLE_ROUTING,
  isAuto,
  route,
  type Classify,
  type Routing,
} from "./router";
import {
  appTools,
  documentTools,
  pdfTools,
  summarizeTools,
  tronclassTools,
  type PdfDeps,
  type SummarizeRequest,
} from "./tools";
import {
  assistantView,
  buildItems,
  costOf,
  createAttachmentCache,
  friendlyError,
  latestLeaf,
  textOf,
  titleOf,
} from "./view";

export type AgentDeps = {
  /** Where Pi's own files go (`userData/pi`). */
  agentDir: string;
  /** Where conversation files go (`userData/conversations`). */
  conversationsDir: string;
  store: Store;
  defaultRoot: string;
  /** Whether the bundled Python is there; the prompt says so either way. */
  hasPython: boolean;
  /** The bundled Python's folder (`python.exe` is in it). */
  pythonDir: string;
  /** The app's `resources` folder: `skills` (Agent Skills) and `scripts` live in it. */
  resourcesDir: string;
  /** For the AI's 課程 and 作業 changes, which name and rename folders. */
  disk: Disk;
  keys: Keys;
  /** Sends a file to the Recycle Bin (`shell.trashItem`); 還原檔案 removes the AI's new files so. */
  trashItem: (fullPath: string) => Promise<void>;
  /** The hidden-window helper behind export_pdf (`main/browser`). */
  browser: Pick<PdfDeps, "printToPdf">;
  /** Optional university TronClass client (`main/tronclass`). */
  tronclass?: Pick<
    TronClass,
    "configured" | "overview" | "course" | "downloadFile" | "submitHomework"
  > & { check: TronClassCheck };
  /** Which provider and model get Google's built-in search; Gemini 3+ on Google by default. */
  supportsSearch?: typeof supportsGoogleTools;
  runtime: () => Promise<ModelRuntime>;
  /** A data URL about 96 px high for an attached image's bytes, or null when they are not one. */
  thumbnail: (bytes: Uint8Array) => string | null;
  /** Opens a file in its default app; resolves to an error text, empty when it worked. */
  openPath: (path: string) => Promise<string>;
  /** Shows a file in Explorer; for one that would run if it were opened. */
  reveal: (path: string) => void;
  /** The automatic model's provider and model ids (Google's by default). */
  routing?: Routing;
  /** Sorts a message for the automatic model (the cheap model asks, by default). */
  classify?: Classify;
  /** Reads and resizes the images among the attached files (`attachedImages` by default). */
  loadImages?: typeof attachedImages;
  emit: (event: AgentEvent) => void;
  /** Milliseconds between `live` events while text streams. */
  liveInterval?: number;
  /** The clock for the 現在 line of each message. */
  now?: () => Date;
};

export type Agent = ReturnType<typeof createAgent>;

const TOOLS = ["read", "write", "edit", "ls", "powershell"];
const BUSY = "AI 還在做事，請先停止";

/** The open conversation and its Pi session; one run at a time. */
export function createAgent(deps: AgentDeps) {
  const { store, keys, emit } = deps;
  const liveInterval = deps.liveInterval ?? 50;
  const now = deps.now ?? (() => new Date());
  const supportsSearch = deps.supportsSearch ?? supportsGoogleTools;
  const routing = deps.routing ?? GOOGLE_ROUTING;
  let classifier: Classify | null = deps.classify ?? null;
  const attachmentCache = createAttachmentCache(deps.thumbnail);
  const loadImages = deps.loadImages ?? attachedImages;
  const checkpoints = createCheckpoints({
    dir: path.join(deps.conversationsDir, "checkpoints"),
    trashItem: deps.trashItem,
  });
  /** Keys Google refused the built-in tools for; search stays off for them until a restart. */
  const refusedKeys = new Set<string>();

  let manager: SessionManager | null = null;
  let session: AgentSession | null = null;
  /** What the session was built with; a change rebuilds it before the next send. */
  let builtWith = "";
  let unsubscribe: (() => void) | null = null;
  let running = false;
  /** Within a run: whether Pi's prompt has been called (steering needs it). */
  let started = false;
  /** 停止 pressed while the session was still being prepared. */
  let stopRequested = false;
  /** Aborts when 停止 is pressed, also while the run is still being prepared. */
  let runStop = new AbortController();
  let error: string | null = null;
  let liveTimer: ReturnType<typeof setTimeout> | null = null;
  let lastLive = 0;
  let pendingLive: unknown = null;

  /** The model id Google's tools are judged by: both models of the automatic mode take them. */
  const searchModel = (a: { provider: string; model: string }) =>
    isAuto(a, routing) ? routing.strong : a.model;
  const root = () => workspaceRoot(store.data, deps.defaultRoot);
  const ai = () => store.data.settings.ai;
  const materials = () => materialDirs(store.data, deps.defaultRoot);

  /** The student messages of the current branch, oldest first. */
  const userEntries = () =>
    (manager?.getBranch() ?? []).filter(
      (e) => e.type === "message" && e.message.role === "user",
    );

  /**
   * Runs one of the AI's file writes, keeping the file's earlier state for 還原檔案, under the
   * turn of the newest student message on the branch.
   */
  function track(file: string, write: () => Promise<void>): Promise<void> {
    const turn = userEntries().at(-1);
    if (!manager || !turn) return write();
    return checkpoints.track(manager.getSessionId(), turn.id, file, write);
  }

  async function view(): Promise<AgentView> {
    const status = await keys.status();
    const first = manager
      ?.getBranch()
      .find((e) => e.type === "message" && e.message.role === "user");
    const firstText =
      first?.type === "message" && first.message.role === "user"
        ? textOf(first.message.content)
        : "";
    return {
      conversationId: manager?.getSessionId() ?? null,
      title: manager ? titleOf(firstText) : "新對話",
      items: manager
        ? buildItems(manager, {
            running,
            attachments: attachmentCache.lookup,
            restorable: await checkpoints.turns(manager.getSessionId()),
          })
        : [],
      running,
      costUsd: manager ? costOf(manager) : 0,
      error,
      hasKey: status[ai().provider] === true,
      provider: providerName(ai().provider),
    };
  }

  /** Sends the view at once; what the disk says about attached files follows in a second one. */
  async function emitView(): Promise<void> {
    emit({ type: "view", view: await view() });
    const open = manager;
    if (open && (await attachmentCache.resolve(open)) && open === manager)
      emit({ type: "view", view: await view() });
  }

  function sendLive(): void {
    liveTimer = null;
    if (!pendingLive) return;
    lastLive = Date.now();
    emit({ type: "live", message: assistantView("live", pendingLive) });
  }

  function onEvent(e: AgentSessionEvent): void {
    if (e.type === "message_update" && e.message.role === "assistant") {
      pendingLive = e.message;
      const wait = liveInterval - (Date.now() - lastLive);
      if (wait <= 0) sendLive();
      else liveTimer ??= setTimeout(sendLive, wait);
    } else if (e.type === "message_end") {
      if (liveTimer) clearTimeout(liveTimer);
      liveTimer = null;
      pendingLive = null;
      void emitView();
    }
  }

  function dropSession(): void {
    unsubscribe?.();
    unsubscribe = null;
    session?.dispose();
    session = null;
    builtWith = "";
  }

  function refuseWhileRunning(): void {
    if (running) throw new ActionError(BUSY);
  }

  async function conversationManager(): Promise<SessionManager> {
    if (manager) return manager;
    const pi = await loadPi();
    await mkdir(deps.conversationsDir, { recursive: true });
    manager = pi.SessionManager.create(root(), deps.conversationsDir);
    return manager;
  }

  /** The session for the current settings, with the key and model applied. */
  async function ready(): Promise<AgentSession> {
    const settings = ai();
    const key = await keys.get(settings.provider);
    if (!key)
      throw new ActionError(
        `請先到 設定 → AI 貼上 ${providerName(settings.provider)} 的 API 金鑰`,
      );
    const runtime = await deps.runtime();
    const auto = isAuto(settings, routing);
    const model = runtime.getModel(
      settings.provider,
      auto ? startModel() : settings.model,
    );
    if (!model) throw new ActionError("找不到這個模型，請到設定重新選擇");
    const cwd = root();
    await mkdir(cwd, { recursive: true });
    // The built-in tools go with the model and the key, so the prompt line (and with it the
    // session) changes when either does.
    const searchOn =
      supportsSearch(settings.provider, searchModel(settings)) &&
      !refusedKeys.has(key);
    const hasTronClass = Boolean(await deps.tronclass?.configured());
    const prompt = systemPrompt(
      settings,
      cwd,
      deps.hasPython,
      searchOn,
      hasTronClass,
    );
    const want = [settings.provider, key, prompt, cwd].join("\n");
    try {
      await runtime.setRuntimeApiKey(settings.provider, key);
    } catch {
      // Pi's error carries the key; never let it reach a log.
      throw new ActionError("無法套用 API 金鑰，請再試一次");
    }

    if (!session || builtWith !== want) {
      dropSession();
      const pi = await loadPi();
      const transient = await loadTransientCheck();
      const m = await conversationManager();
      const settingsManager = pi.SettingsManager.inMemory({});
      const resourceLoader = new pi.DefaultResourceLoader({
        cwd,
        agentDir: deps.agentDir,
        settingsManager,
        noExtensions: true,
        extensionFactories: [
          googleToolsExtension({
            provider: settings.provider,
            // The model may change without a rebuild, so this is asked at each request.
            enabled: () =>
              supportsSearch(settings.provider, searchModel(ai())) &&
              !refusedKeys.has(key),
            onRefused: () => refusedKeys.add(key),
            isTransient: (message) =>
              // The model in use, which in automatic mode is not the one named `auto`.
              transient(message, session?.model?.contextWindow ?? 0),
            supports: supportsSearch,
          }),
        ],
        // Nothing from the student's own folders, but the skills we bundle.
        noSkills: true,
        additionalSkillPaths: [path.join(deps.resourcesDir, "skills")],
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true,
        systemPrompt: prompt,
      });
      await resourceLoader.reload();
      const python = deps.hasPython
        ? {
            exe: path.join(deps.pythonDir, "python.exe"),
            script: path.join(deps.resourcesDir, "scripts", "read_document.py"),
            env: { ...process.env, PYTHONUTF8: "1", PYTHONNOUSERSITE: "1" },
          }
        : null;
      const tools = [
        ...guardedFileTools(pi, cwd, materials, track),
        ...appTools({ store, disk: deps.disk }),
        ...documentTools({ root: () => cwd, python }),
        ...summarizeTools({ root: () => cwd, python, complete: summarize }),
        ...pdfTools({
          root: () => cwd,
          materialDirs: materials,
          printToPdf: (html, pdf, opts, signal) =>
            track(pdf, () => deps.browser.printToPdf(html, pdf, opts, signal)),
        }),
        // Only with a saved account; the account shows in the prompt, so a change rebuilds this.
        ...(deps.tronclass && hasTronClass
          ? tronclassTools({
              tronclass: deps.tronclass,
              store,
              defaultRoot: () => deps.defaultRoot,
            })
          : []),
      ];
      const created = await pi.createAgentSession({
        cwd,
        agentDir: deps.agentDir,
        model,
        modelRuntime: runtime,
        thinkingLevel: settings.thinking,
        tools: [...TOOLS, ...tools.map((t) => t.name)],
        customTools: tools,
        sessionManager: m,
        settingsManager,
        resourceLoader,
      });
      session = created.session;
      unsubscribe = session.subscribe(onEvent);
      builtWith = want;
    }
    // In automatic mode the model is chosen per message (`applyRoute`).
    if (!auto && session.model !== model) await session.setModel(model);
    session.setThinkingLevel(
      auto && session.model?.id !== routing.strong
        ? routing.cheapThinking
        : settings.thinking,
    );
    return session;
  }

  /**
   * The model a session starts on in automatic mode: the one it is on, else the strong one when
   * the conversation (reopened) has moved to it, else the cheap one.
   */
  function startModel(): string {
    if (session?.model?.provider === routing.provider) return session.model.id;
    const last = manager?.buildSessionContext().model;
    return last?.provider === routing.provider &&
      last.modelId === routing.strong
      ? routing.strong
      : routing.cheap;
  }

  /** The last four things the student and the AI said on this branch, tool parts left out. */
  function recentTexts(): string[] {
    const lines: string[] = [];
    for (const e of manager?.getBranch() ?? []) {
      if (e.type !== "message") continue;
      const m = e.message;
      if (m.role !== "user" && m.role !== "assistant") continue;
      const raw = textOf(m.content);
      const text = (m.role === "user" ? splitContext(raw).text : raw).trim();
      if (text)
        lines.push(
          `${m.role === "user" ? "學生" : "助理"}：${text.slice(0, 600)}`,
        );
    }
    return lines.slice(-4);
  }

  /**
   * Saves what a call beside the replies cost (the classifier, summarize_files) as a usage entry
   * next to the current branch, not in it, so edits keep their versions. `costOf` adds it up.
   */
  function recordUsage(
    kind: string,
    provider: string,
    model: string,
    usage: Usage,
  ): void {
    // A call that reported nothing (cut short before any tokens) is not counted.
    if (!manager || usage.totalTokens === 0) return;
    const leaf = manager.getLeafId();
    manager.appendUsage(kind, provider, model, usage);
    if (leaf) manager.branch(leaf);
    else manager.resetLeaf();
  }

  /**
   * One call for summarize_files: the cheap model when the provider is Google, else the model the
   * session is on. No tools; its cost goes to the conversation.
   */
  async function summarize(
    request: SummarizeRequest,
    signal?: AbortSignal,
  ): Promise<string> {
    const runtime = await deps.runtime();
    const model: Model<Api> | undefined =
      (ai().provider === routing.provider
        ? runtime.getModel(routing.provider, routing.cheap)
        : undefined) ?? session?.model;
    if (!model) throw new ActionError("找不到可用的模型");
    const reply = await runtime.completeSimple(
      model,
      {
        systemPrompt: request.system,
        messages: [
          { role: "user", content: request.user, timestamp: Date.now() },
        ],
      },
      { signal, maxTokens: 2000 },
    );
    recordUsage("summarize_files", model.provider, model.id, reply.usage);
    if (signal?.aborted || reply.stopReason === "aborted")
      throw new ActionError(STOPPED);
    if (reply.stopReason === "error")
      throw new ActionError("摘要失敗，請再試一次");
    return reply.content.map((c) => (c.type === "text" ? c.text : "")).join("");
  }

  /**
   * Automatic mode, before a student's message (a new one or an edit, never a steering one):
   * picks the cheap or the strong model, switching at most once. What the sorting cost is saved
   * in the conversation as a usage entry beside the branch, not in it, so edits keep their
   * versions.
   */
  async function applyRoute(s: AgentSession, text: string): Promise<void> {
    const runtime = await deps.runtime();
    classifier ??= createClassifier(runtime, routing);
    const result = await route(classifier, {
      history: recentTexts(),
      message: text,
      currentModel: s.model?.id,
      strong: routing.strong,
      hasAttachments: splitContext(text).attachments.length > 0,
      signal: runStop.signal,
    });
    if (result.usage)
      recordUsage("router", routing.provider, routing.cheap, result.usage);
    const simple = result.choice === "simple";
    const model = runtime.getModel(
      routing.provider,
      simple ? routing.cheap : routing.strong,
    );
    if (model && s.model?.id !== model.id) await s.setModel(model);
    s.setThinkingLevel(simple && model ? routing.cheapThinking : ai().thinking);
  }

  /**
   * Starts a run with `text` and the `images` it comes with; resolves once it has started, not
   * when it ends.
   */
  async function run(
    text: string,
    images: () => Promise<ImageContent[]>,
    prepare?: (s: AgentSession) => Promise<unknown>,
  ): Promise<void> {
    running = true;
    started = false;
    stopRequested = false;
    runStop = new AbortController();
    error = null;
    await emitView();
    // The read-only attribute is what keeps PowerShell out of 教材; files a student copied in
    // with File Explorer are locked here, before the AI can touch them.
    for (const dir of materialDirs(store.data, deps.defaultRoot))
      await setReadOnly(dir, true);
    let s: AgentSession;
    let attached: ImageContent[];
    try {
      s = await ready();
      attached = await images();
      await prepare?.(s);
      if (isAuto(ai(), routing)) await applyRoute(s, text);
    } catch (err) {
      running = false;
      await emitView();
      throw err;
    }
    if (stopRequested) {
      running = false;
      await emitView();
      return;
    }
    // A message that arrived after the last run's final turn must not leak into this one.
    s.clearQueue();
    started = true;
    void s
      .prompt(text, { expandPromptTemplates: false, images: attached })
      .catch((err: unknown) => {
        error = friendlyError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        running = false;
        void emitView();
      });
    await emitView();
  }

  return {
    view,

    async conversations(): Promise<ConversationSummary[]> {
      const pi = await loadPi();
      await mkdir(deps.conversationsDir, { recursive: true });
      const list = await pi.SessionManager.listAll(deps.conversationsDir);
      return list
        .filter((info) => info.messageCount > 0)
        .sort((a, b) => b.modified.getTime() - a.modified.getTime())
        .map((info) => ({
          id: info.id,
          title: titleOf(info.name ?? info.firstMessage),
          modified: info.modified.toISOString(),
        }));
    },

    async newConversation(): Promise<void> {
      refuseWhileRunning();
      dropSession();
      manager = null;
      error = null;
      await emitView();
    },

    async open(id: string): Promise<void> {
      refuseWhileRunning();
      const pi = await loadPi();
      const list = await pi.SessionManager.listAll(deps.conversationsDir);
      const info = list.find((i) => i.id === id);
      if (!info) throw new ActionError("找不到這段對話");
      dropSession();
      // Files that could not be read before are tried again.
      attachmentCache.reset();
      manager = pi.SessionManager.open(
        info.path,
        deps.conversationsDir,
        root(),
      );
      error = null;
      await emitView();
    },

    /**
     * Idle: starts a run, with what the student is looking at and the files they attached in
     * front of the text. Running: steers the current one with the text and the files.
     */
    async send(
      text: string,
      ctx: AiContext = {},
      attachments: readonly string[] = [],
    ): Promise<void> {
      const files = uniqueAttachments(attachments);
      if (running) {
        if (!started || !session) throw new ActionError("AI 還在準備，請稍候");
        const images = await loadImages(files);
        // The run may have ended while the images were read; then this starts the next one
        // instead of queueing a message nobody would deliver.
        if (running && session) {
          // Always behind a block of our own, so what the student typed is never read as one.
          await session.steer(
            withContext(
              contextBlock(store.data, deps.defaultRoot, {}, now(), files),
              text,
            ),
            images,
          );
          return;
        }
        await run(
          withContext(
            contextBlock(store.data, deps.defaultRoot, ctx, now(), files),
            text,
          ),
          () => Promise.resolve(images),
        );
        return;
      }
      await run(
        withContext(
          contextBlock(store.data, deps.defaultRoot, ctx, now(), files),
          text,
        ),
        () => loadImages(files),
      );
    },

    /** Saves pasted data that has no file (a screenshot); returns the path of the saved file. */
    saveAttachment: (bytes: Uint8Array, name: string): Promise<string> =>
      savePasted(
        path.join(deps.conversationsDir, "attachments"),
        bytes,
        name,
        now(),
      ),

    /** Opens a file of a message; only one that message carries, never any other path. */
    async openAttachment(userEntryId: string, file: string): Promise<void> {
      const entry = manager?.getEntry(userEntryId);
      const carried =
        entry?.type === "message" && entry.message.role === "user"
          ? splitContext(textOf(entry.message.content)).attachments
          : [];
      if (!carried.includes(file)) throw new ActionError("找不到這個附件");
      if (!(await stat(file).catch(() => null))?.isFile())
        throw new ActionError("檔案已不在");
      // A program or script would run, not open: the student sees where it is instead.
      if (runsWhenOpened(file)) deps.reveal(file);
      else if (await deps.openPath(file))
        throw new ActionError("無法開啟這個檔案");
    },

    /** Replaces an earlier message of the student's and answers again, as a new branch. */
    async edit(userEntryId: string, text: string): Promise<void> {
      refuseWhileRunning();
      const entry = manager?.getEntry(userEntryId);
      if (entry?.type !== "message" || entry.message.role !== "user")
        throw new ActionError("找不到這則訊息");
      const { block: old, attachments } = splitContext(
        textOf(entry.message.content),
      );
      if (text === "" && attachments.length === 0)
        throw new ActionError("請輸入訊息");
      const block = old
        ? refreshBlock(old, store.data, now())
        : contextBlock(store.data, deps.defaultRoot, {}, now());
      // The images the model saw stay with the message, even if a file has gone since.
      const images = Array.isArray(entry.message.content)
        ? entry.message.content.filter((c) => c.type === "image")
        : [];
      await run(
        withContext(block, text),
        () => Promise.resolve(images),
        (s) => s.navigateTree(userEntryId, { summarize: false }),
      );
    },

    /**
     * 還原檔案: puts back the files the AI's write, edit and export_pdf changed in this message's
     * turn and every later turn on the branch. PowerShell's changes are not included.
     */
    async restoreFiles(userEntryId: string): Promise<FileRestoreSummary> {
      refuseWhileRunning();
      const ids = userEntries().map((e) => e.id);
      const at = ids.indexOf(userEntryId);
      if (!manager || at < 0) throw new ActionError("找不到這則訊息");
      const summary = await checkpoints.restore(
        manager.getSessionId(),
        ids.slice(at),
        materials(),
      );
      await emitView();
      return summary;
    },

    /** Shows another version of a message (‹ ›): the newest end of its branch. */
    async showBranch(userEntryId: string): Promise<void> {
      refuseWhileRunning();
      if (!manager?.getEntry(userEntryId))
        throw new ActionError("找不到這則訊息");
      const leaf = latestLeaf(manager, userEntryId);
      if (session) await session.navigateTree(leaf, { summarize: false });
      else manager.branch(leaf);
      await emitView();
    },

    async stop(): Promise<void> {
      if (!running) return;
      if (!started) {
        stopRequested = true;
        runStop.abort();
        return;
      }
      // Steering not yet delivered is dropped with the run.
      session?.clearQueue();
      await session?.abort();
    },

    /** Called when settings or keys change, so the panel shows whether a key is set. */
    refresh: emitView,

    /** Whether a run or a session is alive, that is, whether `dispose` has work to do. */
    active: () => running || session !== null,

    /** Aborts a running run (Pi kills its PowerShell tree on abort) and drops the session. */
    async dispose(): Promise<void> {
      if (running) await session?.abort();
      dropSession();
    },

    /** For tests: the conversation file, once written. */
    file: () => manager?.getSessionFile(),

    /** For tests: a request payload as the session's extensions would change it. */
    beforeRequest: (payload: unknown) =>
      session?.extensionRunner.emitBeforeProviderRequest(payload),
  };
}
