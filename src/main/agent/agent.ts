import type {
  AgentSession,
  AgentSessionEvent,
  SessionManager,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { ImageContent } from "@earendil-works/pi-ai";
import { mkdir, stat } from "node:fs/promises";
import path from "node:path";
import type {
  AgentEvent,
  AgentView,
  AiContext,
  ConversationSummary,
  FileRestoreSummary,
  SubmitRequest,
  AgyPermission,
  AgyQuota,
} from "../../shared/agent";
import { runsWhenOpened } from "../../shared/attachments";
import { ActionError } from "../actions";
import { setReadOnly, workspaceRoot, type Disk } from "../courses";
import type { Store } from "../store";
import type {
  TronClass,
  TronClassCheck,
  TronClassDownload,
} from "../tronclass";
import {
  attachedImages,
  readableAttachment,
  savePasted,
  uniqueAttachments,
} from "./attachments";
import {
  contextBlock,
  refreshBlock,
  splitContext,
  withContext,
} from "./context";
import {
  agyInstalled,
  ANTIGRAVITY_MODEL,
  ANTIGRAVITY_PROVIDER,
  antigravityProvider,
  installAgy,
  updateAgy,
  isSignInCode,
  type Command,
} from "./antigravity";
import { agySessions } from "./agy-sessions";
import { createCheckpoints } from "./checkpoints";
import {
  guardedFileTools,
  insideAny,
  MATERIALS_REFUSAL,
  writeRefusal,
  type Reach,
} from "./guard";
import { googleToolsExtension } from "./google-tools";
import type { Keys } from "./keys";
import { startToolServer, type ToolServer } from "./mcp";
import { loadPi, type ModelRuntime } from "./pi";
import { powershellTool, isWindowsPowerShell } from "./powershell";
import { materialDirs, systemPrompt } from "./prompt";
import { loadMxc, sandboxedOperations } from "./sandbox";
import {
  appTools,
  documentTools,
  pdfTools,
  tronclassTools,
  withDocuments,
  brief,
  type PdfDeps,
} from "./tools";
import {
  assistantView,
  buildItems,
  costOf,
  createAttachmentCache,
  friendlyError,
  textOf,
  titleOf,
} from "./view";

export type AgentDeps = {
  /**
   * The app's own folder (`userData`): keys, the TronClass account, cookies, data. The AI's tools
   * never read or write it, but for pasted attachments (`conversationsDir/attachments`); its
   * `shell` folder is the scratch folder of the AI's PowerShell container.
   */
  privateDir: string;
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
  /** The app's version, told to agy. */
  version?: string;
  /** For the AI's 課程 and 作業 changes, which name and rename folders. */
  disk: Disk;
  keys: Keys;
  /** Sends a file to the Recycle Bin (`shell.trashItem`); 還原檔案 removes the AI's new files so. */
  trashItem: (fullPath: string) => Promise<void>;
  /** The hidden-window helper behind export_pdf (`main/browser`). */
  browser: Pick<PdfDeps, "printToPdf">;
  /** Optional university TronClass client (`main/tronclass`). */
  tronclass?: Pick<TronClass, "configured" | "submitHomework"> & {
    check: TronClassCheck;
    download: TronClassDownload;
  };
  runtime: () => Promise<ModelRuntime>;
  /** A data URL about 96 px high for an attached image's bytes, or null when they are not one. */
  thumbnail: (bytes: Uint8Array) => string | null;
  /** Opens a file in its default app; resolves to an error text, empty when it worked. */
  openPath: (path: string) => Promise<string>;
  /** Shows a file in Explorer; for one that would run if it were opened. */
  reveal: (path: string) => void;
  /** Another provider in place of Google, with models under the same ids (tests). */
  provider?: string;
  /** Whether the Antigravity CLI is installed, and its installer (`agyInstalled`, `installAgy`). */
  agy?: {
    installed: () => boolean | Promise<boolean>;
    install: () => Promise<void>;
    /** Brings it up to date in the background (`updateAgy`). */
    update?: () => Promise<void>;
    /** The agy to run; `agyCommand()` by default (tests). */
    command?: () => Command;
  };
  /** Lets the browser the app opens next come in front of it (`allowForeground`). */
  beforeSignIn?: () => void;
  /** Opens a web page in the default browser (`shell.openExternal`). */
  openUrl?: (url: string) => Promise<void>;
  /** Reads the clipboard's text, for the code Google's sign-in page copies there. */
  readClipboard?: () => Promise<string>;
  /** Brings the app in front of the browser, once that code has signed agy in. */
  afterSignIn?: () => void;
  /** Milliseconds between looks at the clipboard while 登入 Google waits. */
  clipboardInterval?: number;
  /** Reads and resizes the images among the attached files (`attachedImages` by default). */
  loadImages?: typeof attachedImages;
  emit: (event: AgentEvent) => void;
  /** Milliseconds between `live` events while text streams. */
  liveInterval?: number;
  /** The clock for the 現在 line of each message. */
  now?: () => Date;
};

export type Agent = ReturnType<typeof createAgent>;

/** The AI runs on Google's Gemini models, which search the web. */
export const AI_PROVIDER = "google";

/** How long after 登入 Google the clipboard is still looked at; coming back to the app works later too. */
const CLIPBOARD_WATCH_MS = 10 * 60_000;

const BUSY = "AI 還在做事，請先停止";
const PREPARING = "AI 還在準備，請稍候";

/** The open conversation and its Pi session; one run at a time. */
export function createAgent(deps: AgentDeps) {
  const { store, keys, emit } = deps;
  const liveInterval = deps.liveInterval ?? 50;
  const now = deps.now ?? (() => new Date());
  /** The provider and model in use: the model picked beside the chat, on Google or agy. */
  const chosen = () => ({
    provider:
      deps.provider ??
      (ai().model === ANTIGRAVITY_MODEL ? ANTIGRAVITY_PROVIDER : AI_PROVIDER),
    id: ai().model,
  });
  /** Whether the model runs on the student's Google account through agy, needing no key. */
  const onAgy = () => chosen().provider === ANTIGRAVITY_PROVIDER;
  /** The agy provider, registered with the runtime the first time it is picked. */
  let agy: ReturnType<typeof antigravityProvider> | null = null;
  /** The same, once started: its options go in the view. */
  let agyReady: Awaited<ReturnType<typeof antigravityProvider>> | null = null;
  /** Starting agy ahead of a message (`warmAgy`), one at a time, and what it last started with. */
  let warming: Promise<void> = Promise.resolve();
  let warmedWith = "";
  /** agy's questions waiting for the student, oldest first; the card shows the first. */
  const agyQuestions: {
    request: AgyPermission;
    answer: (optionId: string | null) => void;
  }[] = [];
  /** The app's tools agy gets over MCP: all but those it has its own of. */
  let agyTools: ToolDefinition[] = [];
  const agyCli: NonNullable<AgentDeps["agy"]> = deps.agy ?? {
    installed: agyInstalled,
    install: installAgy,
    update: updateAgy,
  };
  /** agy has been brought up to date since the app started. */
  let agyUpdated = false;
  const sessions = agySessions(
    path.join(deps.conversationsDir, "agy-sessions.json"),
  );
  /** 安裝 Antigravity, while it runs. */
  let installing: Promise<void> | null = null;
  /** Handing a code to agy's sign-in; the codes tried since the last 登入 Google. */
  let finishing = false;
  const tried = new Set<string>();
  let clipboardWatch: ReturnType<typeof setInterval> | null = null;
  let toolServer: Promise<ToolServer> | null = null;
  /** Looked for once: finding the shell holds the whole app up for a tenth of a second. */
  let windowsPowerShell: boolean | null = null;
  const attachmentCache = createAttachmentCache(deps.thumbnail);
  const loadImages = deps.loadImages ?? attachedImages;
  const checkpoints = createCheckpoints({
    dir: path.join(deps.conversationsDir, "checkpoints"),
    trashItem: deps.trashItem,
  });

  let manager: SessionManager | null = null;
  let session: AgentSession | null = null;
  /** What the session was built with; a change rebuilds it before the next send. */
  let builtWith = "";
  let unsubscribe: (() => void) | null = null;
  let running = false;
  /** Within a run: whether Pi's prompt has been called (steering needs it). */
  let started = false;
  /** 停止 pressed, or the AI closed, while the run was still being prepared. */
  let stopRequested = false;
  let error: string | null = null;
  let liveTimer: ReturnType<typeof setTimeout> | null = null;
  let lastLive = 0;
  let pendingLive: unknown = null;
  /** The hand-in the card shows, and what answers it. */
  let submitRequest: {
    request: SubmitRequest;
    answer: (yes: boolean) => void;
  } | null = null;

  const root = () => workspaceRoot(store.data, deps.defaultRoot);
  const ai = () => store.data.settings.ai;
  const materials = () => materialDirs(store.data, deps.defaultRoot);
  const attachments = path.join(deps.conversationsDir, "attachments");
  /**
   * Where the AI's file tools reach: they read and write the 工作資料夾 and read pasted
   * attachments and our skills, never the app's own folder; on a Windows that runs MXC
   * containers, its PowerShell is held to the same.
   */
  const reachOf = (cwd: string): Reach => ({
    read: [cwd, attachments, path.join(deps.resourcesDir, "skills")],
    write: [cwd],
    denied: [deps.privateDir],
  });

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
    // agy lists its options only with a session: one is started as soon as it is the model, which
    // also tells whether it is signed in.
    const missing = onAgy() && !(await agyCli.installed());
    if (onAgy() && !missing) warmAgy();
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
      hasKey: onAgy() || (await keys.has()),
      submitRequest: submitRequest?.request ?? null,
      agyPermission: agyQuestions[0]?.request ?? null,
      agyOptions: onAgy() ? (agyReady?.choices() ?? []) : [],
      agyMissing: missing,
      agyInstalling: installing !== null,
      agySignedOut: onAgy() && !missing && (agyReady?.signedOut() ?? false),
      agySignInUrl: onAgy() ? (agyReady?.signInUrl() ?? null) : null,
    };
  }

  /**
   * Starts agy with its tools and a session, so the first message finds it ready; again when what
   * it starts with has changed (the 權限, a TronClass account, the 工作資料夾), or on `again`, after
   * it signed in. Never during a run, which has agy in use.
   */
  function warmAgy(again = false): void {
    if (again) warmedWith = "";
    warming = warming
      .then(async () => {
        const cwd = root();
        const hasTronClass = Boolean(await deps.tronclass?.configured());
        const want = JSON.stringify([cwd, hasTronClass, ai().agy.permission]);
        if (running || !onAgy() || want === warmedWith) return;
        warmedWith = want;
        const provider = await startAgy();
        await toolsFor(cwd, hasTronClass);
        // Closed meanwhile (`dispose`), agy must not start again.
        if (!running && warmedWith === want) await provider.prepare();
        if (agyUpdated || warmedWith !== want) return;
        agyUpdated = true;
        agyCli
          .update?.()
          .catch((err: unknown) => console.error("Updating agy:", err));
      })
      .catch((err: unknown) => console.error("Starting agy:", err));
  }

  /** Starts agy and its tool server, registering it with Pi. */
  async function startAgy(): Promise<
    Awaited<ReturnType<typeof antigravityProvider>>
  > {
    const runtime = await deps.runtime();
    // agy runs in the 工作資料夾, which a new app has not made yet: without it, it cannot start.
    await mkdir(root(), { recursive: true });
    toolServer ??= startToolServer(() => agyTools, deps.version);
    const starting = toolServer;
    const server = await starting.catch((err: unknown) => {
      // Tried again next time.
      if (toolServer === starting) toolServer = null;
      throw err;
    });
    const tools = {
      type: "http",
      name: "ai-calendar",
      url: server.url,
      headers: [],
    };
    return (agy ??= antigravityProvider({
      ...(deps.agy?.command && { command: deps.agy.command }),
      cwd: root,
      mcpServers: () => [tools],
      toolNames: () => agyTools.map((t) => t.name),
      version: deps.version,
      askPermission: askAgy,
      ownTool: (server, tool) =>
        server === tools.name && agyTools.some((t) => t.name === tool),
      choices: () => ai().agy,
      onOptions: () => void emitView(),
      sessions,
    }).then((p) => {
      runtime.registerProvider(ANTIGRAVITY_PROVIDER, p.config);
      agyReady = p;
      return p;
    }));
  }

  function stopClipboardWatch(): void {
    if (clipboardWatch) clearInterval(clipboardWatch);
    clipboardWatch = null;
  }

  /**
   * While 登入 Google waits: the code the student copied from Google's page since finishes the
   * sign-in. The clipboard is read only then; anything but such a code is left alone. Resolves to
   * whether it signed agy in.
   */
  async function offerSignInCode(): Promise<boolean> {
    if (!agyReady?.signInUrl() || finishing || !deps.readClipboard)
      return false;
    const text = (await deps.readClipboard()).trim();
    // Two looks may read the clipboard at once; the first takes the code.
    if (!isSignInCode(text) || tried.has(text) || finishing) return false;
    try {
      await finishSignIn(text);
      return true;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      void emitView();
      return false;
    }
  }

  /** Takes the code as soon as it is copied, so the student need not come back to the app first. */
  function watchClipboard(): void {
    stopClipboardWatch();
    const until = Date.now() + CLIPBOARD_WATCH_MS;
    clipboardWatch = setInterval(() => {
      if (!agyReady?.signInUrl() || Date.now() > until)
        return stopClipboardWatch();
      offerSignInCode().then(
        (signedIn) => {
          if (signedIn) deps.afterSignIn?.();
        },
        (err: unknown) => console.error("Reading the clipboard:", err),
      );
    }, deps.clipboardInterval ?? 500);
  }

  /** Hands agy the code from Google's page, then loads its options. */
  async function finishSignIn(code: string): Promise<void> {
    const provider = agyReady;
    if (!provider?.signInUrl()) throw new ActionError("請先按「登入 Google」");
    if (finishing || !code.trim()) return;
    finishing = true;
    tried.add(code.trim());
    try {
      await provider.finishSignIn(code);
      error = null;
    } catch (err) {
      console.error("Finishing agy's sign-in:", err);
      throw new ActionError(
        "登入沒有完成：代碼不對或已過期，請再按一次「登入 Google」",
      );
    } finally {
      finishing = false;
      void emitView();
    }
    warmAgy(true);
  }

  /** Puts agy's question on a card and waits for the student; 停止 counts as no answer. */
  function askAgy(
    request: Omit<AgyPermission, "id">,
    signal?: AbortSignal,
  ): Promise<string | null> {
    return new Promise((resolve) => {
      const id = crypto.randomUUID();
      const answer = (optionId: string | null) => {
        signal?.removeEventListener("abort", onAbort);
        const at = agyQuestions.findIndex((q) => q.request.id === id);
        if (at >= 0) agyQuestions.splice(at, 1);
        resolve(optionId);
        void emitView();
      };
      const onAbort = () => answer(null);
      if (signal?.aborted) return answer(null);
      signal?.addEventListener("abort", onAbort);
      agyQuestions.push({ request: { id, ...request }, answer });
      void emitView();
    });
  }

  /**
   * Shows the 確認繳交 card and waits for the student; 停止 counts as no. One card at a time: a
   * second would hide the first, which then could never be answered.
   */
  function confirmSubmit(
    request: Omit<SubmitRequest, "id">,
    signal?: AbortSignal,
  ): Promise<boolean> {
    if (submitRequest)
      return Promise.reject(
        new ActionError(
          "一次只能繳交一份作業，請等學生回覆前一張「確認繳交」卡片",
        ),
      );
    return new Promise((resolve) => {
      const id = crypto.randomUUID();
      const done = (yes: boolean) => {
        signal?.removeEventListener("abort", onAbort);
        if (submitRequest?.request.id === id) submitRequest = null;
        resolve(yes);
        void emitView();
      };
      const onAbort = () => done(false);
      if (signal?.aborted) return done(false);
      signal?.addEventListener("abort", onAbort);
      submitRequest = { request: { id, ...request }, answer: done };
      void emitView();
    });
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

  /**
   * Claims the AI for a run, before anything is awaited, so a second send or a switch of
   * conversation meanwhile is refused and 停止 already finds it running.
   */
  function begin(): void {
    running = true;
    started = false;
    stopRequested = false;
  }

  /** The attached files where the AI may read them: one from elsewhere is copied in. */
  function readableFiles(attached: readonly string[]): Promise<string[]> {
    const readable = [root(), attachments];
    return Promise.all(
      uniqueAttachments(attached).map((file) =>
        readableAttachment(file, readable, attachments),
      ),
    );
  }

  async function conversationManager(): Promise<SessionManager> {
    if (manager) return manager;
    const pi = await loadPi();
    await mkdir(deps.conversationsDir, { recursive: true });
    manager = pi.SessionManager.create(root(), deps.conversationsDir);
    return manager;
  }

  /**
   * The AI's tools in `cwd`. agy's are among them, known before it starts: it lists them once a
   * process, so tools that came later would mean starting it again, two seconds into a message.
   */
  async function toolsFor(
    cwd: string,
    hasTronClass: boolean,
  ): Promise<ToolDefinition[]> {
    const pi = await loadPi();
    const python = deps.hasPython
      ? {
          exe: path.join(deps.pythonDir, "python.exe"),
          script: path.join(deps.resourcesDir, "scripts", "read_document.py"),
        }
      : null;
    const reach = reachOf(cwd);
    const mxc = await loadMxc();
    const sandbox = mxc
      ? sandboxedOperations(mxc, () => pi.getPowerShellConfig(), {
          root: cwd,
          readonly: [deps.pythonDir, attachments],
          denied: [deps.privateDir],
          temp: path.join(deps.privateDir, "shell"),
        })
      : undefined;
    const [read, ...writers] = guardedFileTools(pi, cwd, {
      reach,
      materialDirs: materials,
      track,
    });
    const [document] = documentTools({
      root: () => cwd,
      reach,
      python,
    });
    const [write, edit] = writers;
    const shell = powershellTool(pi, cwd, sandbox);
    const tools = [
      brief(
        withDocuments(read!, document!),
        'Read a file: text, an image, or a PDF, docx, pptx, xlsx or html page (as plain text, its code left out; pages with pictures or little text come with images). Text, or the source of an html page: offset (first line, from 1), limit (lines). A document too long for one call comes as its headings; then section (a heading, e.g. "3.2" or "重點回顧") reads those parts, find ("A|B") the lines around each hit, pages ("3", "5-12") those pages or 段. pageImages: every PDF page as an image.',
      ),
      brief(write!, "Write a file, creating its folders; overwrites."),
      brief(
        edit!,
        "Replace exact text in a file. Each edits[].oldText must be unique in the file and not overlap another; merge nearby changes into one edit.",
      ),
      brief(
        shell,
        "Run a PowerShell command in the 工作資料夾. Output keeps the last 2000 lines or 50KB. timeout in seconds, default 120, at most 600.",
      ),
      ...appTools({ store, disk: deps.disk }),
      ...pdfTools({
        root: () => cwd,
        reach,
        materialDirs: materials,
        printToPdf: (html, pdf, opts, signal) =>
          track(pdf, () => deps.browser.printToPdf(html, pdf, opts, signal)),
      }),
      // Only with a saved account.
      ...(deps.tronclass && hasTronClass
        ? tronclassTools({
            tronclass: deps.tronclass,
            store,
            defaultRoot: () => deps.defaultRoot,
            confirmSubmit,
          })
        : []),
    ];
    const agyHas = new Set([write!.name, edit!.name, shell.name]);
    agyTools = tools.filter((t) => !agyHas.has(t.name));
    return tools;
  }

  /** The session for the current settings, with the key and model applied. */
  async function ready(): Promise<AgentSession> {
    const settings = ai();
    const { provider, id } = chosen();
    const runtime = await deps.runtime();
    if (onAgy()) await startAgy();
    const key = onAgy() ? ANTIGRAVITY_PROVIDER : await keys.get();
    if (!key)
      throw new ActionError("請先到 設定 → AI 貼上 Google Gemini 的 API 金鑰");
    const model = runtime.getModel(provider, id);
    if (!model) throw new ActionError("找不到這個模型，請重新選擇");
    const cwd = root();
    await mkdir(cwd, { recursive: true });
    const hasTronClass = Boolean(await deps.tronclass?.configured());
    const pi = await loadPi();
    const prompt = systemPrompt(settings, {
      python: deps.hasPython,
      windowsPowerShell:
        !onAgy() && (windowsPowerShell ??= isWindowsPowerShell(pi)),
      agy: onAgy(),
    });
    const want = [key, prompt, cwd, hasTronClass].join("\n");
    try {
      await runtime.setRuntimeApiKey(provider, key);
    } catch {
      // Pi's error carries the key; never let it reach a log.
      throw new ActionError("無法套用 API 金鑰，請再試一次");
    }

    if (!session || builtWith !== want) {
      dropSession();
      const m = await conversationManager();
      // Attached images are resized already (`resizedImage`). Pi would do it again and add a line
      // to the message, which then is not the one agy got (`steer`).
      const settingsManager = pi.SettingsManager.inMemory({
        images: { autoResize: false },
      });
      const resourceLoader = new pi.DefaultResourceLoader({
        cwd,
        agentDir: deps.agentDir,
        settingsManager,
        noExtensions: true,
        extensionFactories: [googleToolsExtension()],
        // Nothing from the student's own folders, but the skills we bundle.
        noSkills: true,
        additionalSkillPaths: [path.join(deps.resourcesDir, "skills")],
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true,
        systemPrompt: prompt,
      });
      await resourceLoader.reload();
      const tools = await toolsFor(cwd, hasTronClass);
      const created = await pi.createAgentSession({
        cwd,
        agentDir: deps.agentDir,
        model,
        modelRuntime: runtime,
        thinkingLevel: settings.thinking,
        tools: tools.map((t) => t.name),
        customTools: tools,
        sessionManager: m,
        settingsManager,
        resourceLoader,
      });
      session = created.session;
      unsubscribe = session.subscribe(onEvent);
      builtWith = want;
    }
    if (session.model !== model) await session.setModel(model);
    session.setThinkingLevel(settings.thinking);
    return session;
  }

  /**
   * Starts a run claimed with `begin`, with `text` and the `images` it comes with; resolves once
   * it has started, not when it ends. A stop while it is prepared ends it before the model is
   * asked, and before `prepare` moves the conversation.
   */
  async function run(
    text: string,
    images: () => Promise<ImageContent[]>,
    prepare?: (s: AgentSession) => Promise<unknown>,
  ): Promise<void> {
    error = null;
    let s: AgentSession;
    let attached: ImageContent[];
    try {
      await emitView();
      // The read-only attribute is what keeps PowerShell out of 教材; files a student copied in
      // with File Explorer are locked here, before the AI can touch them.
      for (const dir of materialDirs(store.data, deps.defaultRoot))
        await setReadOnly(dir, true);
      s = await ready();
      attached = await images();
      if (!stopRequested) await prepare?.(s);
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
        // A message sent as the run ended or was stopped, which Pi did not deliver.
        agyReady?.drop(s.sessionId);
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
      // A send may have started a run while the list was read.
      refuseWhileRunning();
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
      attached: readonly string[] = [],
    ): Promise<void> {
      const prompt = (files: string[], c: AiContext) =>
        withContext(
          contextBlock(store.data, deps.defaultRoot, c, now(), files),
          text,
        );
      if (!running) {
        begin();
        let files: string[];
        try {
          files = await readableFiles(attached);
        } catch (err) {
          running = false;
          throw err;
        }
        await run(prompt(files, ctx), () => loadImages(files));
        return;
      }
      if (!started || !session) throw new ActionError(PREPARING);
      const files = await readableFiles(attached);
      const images = await loadImages(files);
      // The run may have ended while the files were read; then this starts the next one instead
      // of queueing a message nobody would deliver.
      if (!running) {
        begin();
        await run(prompt(files, ctx), () => Promise.resolve(images));
        return;
      }
      if (!started || !session) throw new ActionError(PREPARING);
      // Always behind a block of our own, so what the student typed is never read as one.
      const steering = prompt(files, ctx);
      await session.steer(steering, images);
      // Pi delivers it when the model's turn ends, which on agy is the whole of its work: agy gets
      // it now.
      agyReady?.steer(session.sessionId, steering, images);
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
        ? refreshBlock(old, now())
        : contextBlock(store.data, deps.defaultRoot, {}, now());
      // The images the model saw stay with the message, even if a file has gone since.
      const images = Array.isArray(entry.message.content)
        ? entry.message.content.filter((c) => c.type === "image")
        : [];
      begin();
      await run(
        withContext(block, text),
        () => Promise.resolve(images),
        (s) => s.navigateTree(userEntryId, { summarize: false }),
      );
    },

    /**
     * 還原檔案: puts back the files the AI's write, edit and export_pdf changed in this message's
     * turn and every later turn on the branch; a file they created goes to the Recycle Bin.
     */
    async restoreFiles(userEntryId: string): Promise<FileRestoreSummary> {
      refuseWhileRunning();
      const ids = userEntries().map((e) => e.id);
      const at = ids.indexOf(userEntryId);
      if (!manager || at < 0) throw new ActionError("找不到這則訊息");
      // Checked again now: since the AI wrote them, a folder on the way may have become a
      // link to elsewhere, or the 工作資料夾 may have moved.
      const reach = reachOf(root());
      const dirs = materials();
      const summary = await checkpoints.restore(
        manager.getSessionId(),
        ids.slice(at),
        (file) =>
          writeRefusal(file, reach) ??
          (insideAny(file, dirs) ? MATERIALS_REFUSAL : null),
      );
      await emitView();
      return summary;
    },

    /** The student's answer on the 確認繳交 card. */
    answerSubmit(id: string, yes: boolean): void {
      if (submitRequest?.request.id !== id)
        throw new ActionError("這筆繳交已經結束");
      submitRequest.answer(yes);
    },

    /** 安裝 Antigravity: runs agy's own installer, then starts agy, which tells whether it is signed in. */
    async installAgy(): Promise<void> {
      if (installing) return installing;
      installing = agyCli.install();
      void emitView();
      try {
        await installing;
      } catch (err) {
        console.error("Installing agy:", err);
        throw new ActionError("安裝 Antigravity 失敗，請確認網路後再試一次");
      } finally {
        installing = null;
        void emitView();
      }
      warmAgy(true);
    },

    /** 登入 Google: starts agy's sign-in and opens Google's page in the browser, in front of the app. */
    async signInAgy(): Promise<void> {
      const provider = await startAgy();
      tried.clear();
      // A code from an earlier sign-in, still on the clipboard, is not this one's.
      const before = (await deps.readClipboard?.())?.trim() ?? "";
      if (isSignInCode(before)) tried.add(before);
      let url: string;
      try {
        url = await provider.signIn();
      } catch (err) {
        console.error("Starting agy's sign-in:", err);
        throw new ActionError("無法開始登入 Google，請再試一次");
      } finally {
        void emitView();
      }
      watchClipboard();
      deps.beforeSignIn?.();
      try {
        await deps.openUrl?.(url);
      } catch (err) {
        // The panel's link opens it too.
        console.error("Opening Google's sign-in page:", err);
      }
    },

    /** The code from Google's page, pasted, finishes 登入 Google; then agy's options load. */
    finishSignInAgy: finishSignIn,

    /** Ends a sign-in that waits, such as 切換 Google 帳號 thought better of. */
    cancelSignInAgy(): void {
      agyReady?.cancelSignIn();
      void emitView();
    },

    /** Antigravity's quota for the 額度 menu: the account's plan and what is left of each limit. */
    async agyQuota(): Promise<AgyQuota> {
      try {
        return await (await startAgy()).quota();
      } catch (err) {
        console.error("Reading agy's quota:", err);
        throw new ActionError("讀不到 Antigravity 的額度，請稍後再試");
      }
    },

    /** The window came back, perhaps from Google's sign-in page. */
    offerSignInCode,

    /** The option the student picked on agy's question, or null to turn it down. */
    answerAgy(id: string, optionId: string | null): void {
      const question = agyQuestions.find((q) => q.request.id === id);
      if (!question) throw new ActionError("這個問題已經結束");
      question.answer(optionId);
    },

    async stop(): Promise<void> {
      if (!running) return;
      if (!started) {
        stopRequested = true;
        return;
      }
      // Steering not yet delivered is dropped with the run.
      session?.clearQueue();
      (await toolServer)?.abortAll();
      await session?.abort();
    },

    /** Called when settings or keys change, so the panel shows whether a key is set. */
    refresh: emitView,

    /**
     * Whether a run, a session, agy or its tool server is alive, that is, whether `dispose` has
     * work to do. agy starts as soon as it is picked, before any message.
     */
    active: () =>
      running || session !== null || agy !== null || toolServer !== null,

    /** Aborts a running run (Pi kills its PowerShell tree on abort) and drops the session. */
    async dispose(): Promise<void> {
      stopClipboardWatch();
      // A run still being prepared never reaches the model.
      stopRequested = true;
      if (running) {
        // agy ends only once the app's tool it waits on has answered (a 確認繳交 card).
        (await toolServer)?.abortAll();
        await session?.abort();
      }
      dropSession();
      await (await agy)?.close();
      (await toolServer)?.close();
      agy = toolServer = null;
      agyReady = null;
      warmedWith = "";
    },

    /** For tests: the conversation file, once written. */
    file: () => manager?.getSessionFile(),

    /** For tests: a request payload as the session's extensions would change it. */
    beforeRequest: (payload: unknown) =>
      session?.extensionRunner.emitBeforeProviderRequest(payload),
  };
}
