import {
  constants,
  copyFile,
  mkdir,
  readdir,
  readFile,
  rm,
} from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { TronClassInput, TronClassStatus } from "../../shared/tronclass";
import { ActionError } from "../actions";
import { STOPPED } from "../browser";
import { setReadOnly, uniqueName } from "../courses";
import type { CredentialStore, TronClassCredentials } from "./credentials";
import { normalizeBaseUrl } from "./credentials";
import { createKeepAlive } from "./keep-alive";
import type { TronClassTransport, TronClassUser } from "./electron-session";
import {
  activeCourses,
  formatActivityDetail,
  formatBulletins,
  formatCourses,
  formatCourseSummary,
  formatExams,
  formatHomeworks,
  formatMaterials,
  formatScores,
  formatTodos,
  MAX_DOWNLOAD_BYTES,
  num,
  parseContentDispositionFilename,
  sanitizeDownloadName,
} from "./format";
import { mapLimit } from "./limit";
import type { RawCourse, RawSnapshot } from "./sync";

export type CourseSection =
  | "summary"
  | "homeworks"
  | "materials"
  | "bulletins"
  | "exams"
  | "scores"
  | "activity";

const NOT_CONFIGURED =
  "尚未設定 TronClass 帳號，請先到 設定 → TronClass 填入學校網址與帳號密碼";
const AUTH_FAILED =
  "TronClass 登入失敗或階段已過期，請到 設定 → TronClass 檢查帳號密碼或重新登入";
const NO_COURSE_LIST =
  "找不到 TronClass 課程清單端點，請確認學校網址是否正確。";
const MAX_PAGES = 5;
const PAGE_SIZE = 50;

type JsonResult =
  { ok: true; data: unknown } | { ok: false; status: number; data: unknown };

/** A write to the TronClass API: the method and its JSON body, if any. */
type Write = { method: "POST" | "PUT"; json?: unknown };

type LocalFile = { path: string; name: string; size: number };

const field = (d: unknown, key: string): unknown =>
  d && typeof d === "object" ? (d as Record<string, unknown>)[key] : undefined;

const text = (v: unknown): string => (typeof v === "string" ? v : "");

function isJson(res: Response): boolean {
  return (res.headers.get("content-type") ?? "").toLowerCase().includes("json");
}

/** A 401/403, or a response that ended on a login page. Enough for downloads. */
function looksSignedOut(res: Response): boolean {
  if (res.status === 401 || res.status === 403) return true;
  try {
    return (
      !!res.url &&
      /\/(login|cas\/login|sso|auth\/)/i.test(new URL(res.url).pathname)
    );
  } catch {
    return false;
  }
}

/**
 * For API calls a non-JSON answer from another origin is also a login page. Not for
 * downloads: blobs usually redirect to signed storage on another host.
 */
function looksUnauthenticated(res: Response, baseUrl: string): boolean {
  if (looksSignedOut(res)) return true;
  try {
    return (
      !!res.url &&
      new URL(res.url).origin !== new URL(baseUrl).origin &&
      !isJson(res)
    );
  } catch {
    return false;
  }
}

function pickArray(data: unknown, keys: readonly string[]): unknown[] {
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    for (const k of keys) {
      if (Array.isArray(obj[k])) return obj[k] as unknown[];
    }
  }
  return [];
}

function pageCount(data: unknown): number {
  if (!data || typeof data !== "object") return 1;
  const obj = data as Record<string, unknown>;
  if (typeof obj.pages === "number" && obj.pages > 1) return obj.pages;
  if (
    typeof obj.total === "number" &&
    typeof obj.page_size === "number" &&
    obj.page_size > 0
  ) {
    return Math.ceil(obj.total / obj.page_size);
  }
  return 1;
}

function freeFileName(name: string, taken: string[]): string {
  const { name: base, ext } = path.parse(name);
  const stems = taken
    .filter((t) => path.extname(t).toLowerCase() === ext.toLowerCase())
    .map((t) => t.slice(0, t.length - ext.length));
  return uniqueName(base, stems) + ext;
}

const folderTurns = new Map<string, Promise<unknown>>();

/**
 * Runs `fn` after every earlier call for the same folder has finished, so picking a free name
 * and renaming into it is never interleaved between two downloads.
 */
function inFolderTurn<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const key = path.resolve(dir).toLowerCase();
  const next = (folderTurns.get(key) ?? Promise.resolve()).then(fn, fn);
  const settled = next.catch(() => undefined);
  folderTurns.set(key, settled);
  void settled.then(() => {
    if (folderTurns.get(key) === settled) folderTurns.delete(key);
  });
  return next;
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new ActionError(STOPPED);
}

/**
 * TronClass service: manages encrypted credentials, auto-login via persistent Electron session,
 * read-only REST queries across courses/homeworks/materials/bulletins/exams/scores/todos, and
 * safe file downloads into course 教材 or assignment 附件 folders.
 */
const KEEP_ALIVE_MS = 20 * 60_000;

export function createTronClass({
  credentials,
  transport,
  upload = (url, init) => fetch(url, init),
}: {
  credentials: CredentialStore;
  transport: TronClassTransport;
  /**
   * Sends a file to the storage URL TronClass returns for an upload: a plain request, never
   * with the TronClass session.
   */
  upload?: (url: string, init: RequestInit) => Promise<Response>;
}) {
  async function requireCreds(): Promise<TronClassCredentials> {
    const creds = await credentials.get();
    if (!creds) throw new ActionError(NOT_CONFIGURED);
    return creds;
  }

  /**
   * Signs in, auto-filling the saved password only until it is refused once, so a wrong password
   * is not re-sent on every expiry (school SSOs lock accounts after a few failures).
   */
  async function signIn(
    creds: TronClassCredentials,
    options: {
      interactive?: boolean;
      silent?: boolean;
      signal?: AbortSignal;
    } = {},
  ): Promise<TronClassUser> {
    const user = await transport.login(creds, {
      ...options,
      autoFill: await credentials.autoLoginAllowed(),
      onAutoFillFailed: () => credentials.markAutoLoginFailed(),
    });
    return user;
  }

  const ensureLoggedIn = (creds: TronClassCredentials, signal?: AbortSignal) =>
    signIn(creds, { interactive: false, signal });

  /**
   * Fetches JSON from a TronClass API path, automatically signing in and retrying once when the
   * session is missing or expired.
   */
  async function requestJson(
    apiPath: string,
    signal?: AbortSignal,
    write?: Write,
  ): Promise<JsonResult> {
    checkAbort(signal);
    const creds = await requireCreds();
    const url = `${creds.baseUrl}${apiPath}`;
    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-Requested-With": "XMLHttpRequest",
    };
    const init: RequestInit = { headers, signal };
    if (write) {
      init.method = write.method;
      if (write.json !== undefined) {
        headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(write.json);
      }
    }
    // A write may answer with no body; for it only a page means signed out.
    const notApi = (res: Response) =>
      res.ok &&
      !isJson(res) &&
      (!write || /html/i.test(res.headers.get("content-type") ?? ""));

    const call = async (): Promise<Response> => {
      try {
        return await transport.fetch(url, init);
      } catch (err) {
        if (signal?.aborted) throw new ActionError(STOPPED);
        if (err instanceof ActionError) throw err;
        throw new ActionError("連不上學校 TronClass 伺服器，請檢查網路或網址");
      }
    };

    // A write TronClass refuses with a JSON 403 is a refusal, not a lost session.
    const signedOut = (res: Response) =>
      !(write && res.status === 403 && isJson(res)) &&
      (looksUnauthenticated(res, creds.baseUrl) || notApi(res));
    let res = await call();
    if (signedOut(res)) {
      await ensureLoggedIn(creds, signal);
      checkAbort(signal);
      res = await call();
      if (signedOut(res)) throw new ActionError(AUTH_FAILED);
    }

    if (!res.ok) {
      const data: unknown = isJson(res)
        ? await res.json().catch(() => null)
        : null;
      return { ok: false, status: res.status, data };
    }
    if (!isJson(res)) return { ok: true, data: null };
    try {
      return { ok: true, data: await res.json() };
    } catch {
      throw new ActionError("TronClass 回傳了無法解析的資料");
    }
  }

  let userIds = new Map<string, number>();

  /**
   * The signed-in student's TronClass user id, which the submission path needs. nelson.py gets
   * it from its app login; a browser session has none, so `/api/profile` is asked, then the
   * home page's markup is searched (both guessed).
   */
  async function userId(signal?: AbortSignal): Promise<number> {
    const creds = await requireCreds();
    const known = userIds.get(creds.baseUrl);
    if (known) return known;
    let id: number | null = null;
    const profile = await requestJson("/api/profile", signal);
    if (profile.ok)
      id =
        num(field(profile.data, "id")) ?? num(field(profile.data, "user_id"));
    if (id === null) {
      const page = await transport
        .fetch(`${creds.baseUrl}/user/index`, { signal })
        .then((r) => (r.ok ? r.text() : ""))
        .catch(() => "");
      const m =
        /currentUserId"?\s*(?:value=|:)\s*"?(\d+)/.exec(page) ??
        /["']?user_?id["']?\s*[:=]\s*["']?(\d+)/i.exec(page);
      id = m ? Number(m[1]) : null;
    }
    if (id === null)
      throw new ActionError(
        "無法取得 TronClass 使用者編號，請改到 TronClass 網站繳交",
      );
    userIds = new Map([[creds.baseUrl, id]]);
    return id;
  }

  /** Why TronClass refused a write, for the student. */
  function refusal(what: string, r: { status: number; data: unknown }): string {
    if (r.status === 403)
      return `TronClass 不接受這次${what}（可能已過截止時間或不開放繳交）`;
    const message =
      text(field(r.data, "message")) || text(field(r.data, "error"));
    return message
      ? `TronClass 拒絕這次${what}：${message.slice(0, 200)}`
      : `TronClass ${what}失敗（HTTP ${r.status}）`;
  }

  /**
   * Uploads one file as nelson.py does: create the upload, PUT the file as multipart `file` to
   * the storage URL TronClass returns (https only, without the session), then mark it uploaded.
   */
  async function uploadFile(
    file: LocalFile,
    signal?: AbortSignal,
  ): Promise<number> {
    const creds = await requireCreds();
    const created = await requestJson("/api/uploads", signal, {
      method: "POST",
      json: {
        name: file.name,
        size: file.size,
        parent_type: null,
        parent_id: 0,
        is_scorm: false,
        is_wmpkg: false,
        source: "",
        is_marked_attachment: false,
        embed_material_type: "",
      },
    });
    if (!created.ok)
      throw new ActionError(refusal(`上傳 ${file.name}`, created));
    const id = num(field(created.data, "id"));
    const rawUrl =
      text(field(created.data, "upload_url")) ||
      text(field(created.data, "url"));
    let target: URL | null = null;
    try {
      target = rawUrl ? new URL(rawUrl, creds.baseUrl) : null;
    } catch {
      target = null;
    }
    if (id === null || !target || target.protocol !== "https:")
      throw new ActionError(`TronClass 沒有給出 ${file.name} 的上傳位置`);

    const form = new FormData();
    form.append(
      "file",
      new Blob([await readFile(file.path)], {
        type: "application/octet-stream",
      }),
      file.name,
    );
    let sent: Response;
    try {
      sent = await upload(target.href, {
        method: "PUT",
        body: form,
        credentials: "omit",
        redirect: "error",
        signal,
      });
    } catch {
      if (signal?.aborted) throw new ActionError(STOPPED);
      throw new ActionError(`上傳 ${file.name} 時連線失敗，請檢查網路`);
    }
    if (!sent.ok)
      throw new ActionError(`上傳 ${file.name} 失敗（HTTP ${sent.status}）`);

    const done = await requestJson(`/api/uploads/${id}/uploaded`, signal, {
      method: "PUT",
    });
    if (!done.ok) throw new ActionError(refusal(`上傳 ${file.name}`, done));
    return id;
  }

  /** Tries candidate TronClass endpoints in order, falling back only on 404/405. */
  async function tryJson(
    paths: readonly string[],
    signal?: AbortSignal,
  ): Promise<unknown> {
    for (const p of paths) {
      const r = await requestJson(p, signal);
      if (r.ok) return r.data;
      if (r.status !== 404 && r.status !== 405)
        throw new ActionError(`TronClass 請求失敗（HTTP ${r.status}）`);
    }
    return null;
  }

  /** Fetches a paginated TronClass list endpoint up to `MAX_PAGES` pages. */
  async function fetchPaginated(
    basePath: string,
    arrayKeys: readonly string[],
    signal?: AbortSignal,
  ): Promise<unknown[] | null> {
    const sep = basePath.includes("?") ? "&" : "?";
    const first = await requestJson(
      `${basePath}${sep}page=1&page_size=${PAGE_SIZE}`,
      signal,
    );
    if (!first.ok) {
      if (first.status === 404 || first.status === 405) return null;
      throw new ActionError(`TronClass 請求失敗（HTTP ${first.status}）`);
    }
    const items = [...pickArray(first.data, arrayKeys)];
    const pages = Math.min(pageCount(first.data), MAX_PAGES);
    for (let page = 2; page <= pages; page++) {
      checkAbort(signal);
      const next = await requestJson(
        `${basePath}${sep}page=${page}&page_size=${PAGE_SIZE}`,
        signal,
      );
      if (!next.ok) break;
      const chunk = pickArray(next.data, arrayKeys);
      if (chunk.length === 0) break;
      items.push(...chunk);
    }
    return items;
  }

  /** A course's bulletins from the first endpoint the school has; null when none. */
  async function bulletinList(
    courseId: number,
    signal?: AbortSignal,
  ): Promise<unknown[] | null> {
    for (const ep of [
      `/api/courses/${courseId}/bulletins`,
      `/api/courses/${courseId}/notices`,
      `/api/courses/${courseId}/announcements`,
    ]) {
      const list = await fetchPaginated(
        ep,
        ["bulletins", "notices", "announcements", "items"],
        signal,
      );
      if (list !== null) return list;
    }
    return null;
  }

  /** The student's courses: `/api/my-courses` answers `{ courses: [...] }`. */
  const courseList = (signal?: AbortSignal): Promise<unknown[] | null> =>
    fetchPaginated("/api/my-courses", ["courses"], signal);

  /**
   * What one current course holds; a failure is kept as the course's error. Submit status comes
   * with each homework (`submitted`), so homework scores are not read.
   */
  async function rawCourse(
    course: Record<string, unknown>,
    id: number,
    signal?: AbortSignal,
  ): Promise<RawCourse> {
    try {
      const [homeworks, activities, bulletins] = await Promise.all([
        fetchPaginated(
          `/api/courses/${id}/homework-activities`,
          ["homework_activities"],
          signal,
        ),
        tryJson([`/api/courses/${id}/activities`], signal),
        bulletinList(id, signal),
      ]);
      return {
        course,
        homeworks: homeworks ?? [],
        activities: pickArray(activities, ["activities"]),
        bulletins: bulletins ?? [],
        error: null,
      };
    } catch (err) {
      if (signal?.aborted) throw new ActionError(STOPPED);
      return {
        course,
        homeworks: [],
        activities: [],
        bulletins: [],
        error: err instanceof ActionError ? err.message : "讀取失敗",
      };
    }
  }

  /**
   * Keeps the sign-in alive while the app runs: a signed-out probe triggers a silent login
   * (Keycloak SSO usually signs in without the student); one that needs the student waits for
   * the next real use.
   */
  const keepAlive = createKeepAlive(async () => {
    const creds = await credentials.get();
    if (!creds) return;
    if (await transport.probe(creds.baseUrl).catch(() => null)) return;
    await signIn(creds, { silent: true });
  }, KEEP_ALIVE_MS);

  async function status(): Promise<TronClassStatus> {
    const [meta, canStore] = await Promise.all([
      credentials.meta(),
      credentials.canStore(),
    ]);
    if (!meta) {
      return {
        configured: false,
        baseUrl: "",
        username: "",
        canStore,
        loggedIn: false,
        userName: null,
      };
    }
    const user = await transport.probe(meta.baseUrl).catch(() => null);
    return {
      configured: true,
      baseUrl: meta.baseUrl,
      username: meta.username,
      canStore,
      loggedIn: user !== null,
      userName: user?.name ?? null,
    };
  }

  return {
    status,

    startKeepAlive: (): void => keepAlive.start(),
    stopKeepAlive: (): void => keepAlive.stop(),

    configured: async (): Promise<boolean> =>
      (await credentials.meta()) !== null,

    async saveAccount(input: TronClassInput): Promise<TronClassStatus> {
      const prev = await credentials.meta();
      const normalizedUrl = normalizeBaseUrl(input.baseUrl);
      const username = input.username.trim();
      if (
        prev &&
        (prev.baseUrl !== normalizedUrl || prev.username !== username)
      ) {
        await transport.clearSession();
      }
      await credentials.set({
        baseUrl: normalizedUrl,
        username,
        password: input.password,
      });
      keepAlive.start();
      await signIn(await requireCreds(), { interactive: false });
      return status();
    },

    async login(options?: {
      interactive?: boolean;
      signal?: AbortSignal;
    }): Promise<TronClassStatus> {
      await signIn(await requireCreds(), options);
      return status();
    },

    async clearAccount(): Promise<void> {
      keepAlive.stop();
      await credentials.clear();
      await transport.clearSession();
    },

    async overview(
      what: "courses" | "todos",
      {
        allSemesters = false,
        signal,
      }: { allSemesters?: boolean; signal?: AbortSignal } = {},
    ): Promise<string> {
      if (what === "todos") {
        const data = await tryJson(["/api/todos"], signal);
        const list = pickArray(data, ["todo_list", "todos", "items"]);
        return formatTodos(list);
      }

      const list = await courseList(signal);
      return list === null
        ? NO_COURSE_LIST
        : formatCourses(list, { allSemesters });
    },

    /**
     * Everything 檢查 TronClass reads, as TronClass sent it: each current course's homeworks,
     * activities and bulletins, four courses at a time (one course failing is kept as its
     * error), and the school's alert messages. `onCourse` hears how many courses are read.
     */
    async snapshot(
      signal?: AbortSignal,
      onCourse?: (done: number, total: number) => void,
    ): Promise<RawSnapshot> {
      const { baseUrl } = await requireCreds();
      const list = await courseList(signal);
      if (list === null) throw new ActionError(NO_COURSE_LIST);
      const current = activeCourses(list).flatMap((course) => {
        const id = num(course.id);
        return id === null ? [] : [{ course, id }];
      });
      let done = 0;
      onCourse?.(0, current.length);
      const courses = await mapLimit(current, 4, async ({ course, id }) => {
        const raw = await rawCourse(course, id, signal);
        onCourse?.(++done, current.length);
        return raw;
      });
      let alerts: unknown[] | null = null;
      let alertsError: string | null = null;
      try {
        const data = await tryJson(["/api/alert/messages"], signal);
        alerts = pickArray(data, ["messages", "alerts", "items"]);
      } catch (err) {
        if (signal?.aborted) throw new ActionError(STOPPED);
        alertsError = err instanceof ActionError ? err.message : "讀取失敗";
      }
      return { baseUrl, courses, alerts, alertsError };
    },

    async course(
      courseId: number,
      section: CourseSection,
      {
        activityId,
        signal,
      }: { activityId?: number; signal?: AbortSignal } = {},
    ): Promise<string> {
      if (!Number.isInteger(courseId) || courseId <= 0)
        throw new ActionError("課程編號不正確");

      switch (section) {
        case "summary": {
          const [detail, modulesData] = await Promise.all([
            tryJson([`/api/courses/${courseId}`], signal),
            tryJson([`/api/courses/${courseId}/modules`], signal),
          ]);
          const modules = pickArray(modulesData, ["modules", "items"]);
          return formatCourseSummary(detail, modules);
        }

        case "homeworks": {
          const [homeworks, scoresData] = await Promise.all([
            fetchPaginated(
              `/api/courses/${courseId}/homework-activities`,
              ["homework_activities", "activities", "items"],
              signal,
            ),
            tryJson([`/api/courses/${courseId}/homework-scores`], signal).catch(
              () => null,
            ),
          ]);
          const scores = pickArray(scoresData, [
            "homework_scores",
            "scores",
            "items",
          ]);
          return formatHomeworks(homeworks ?? [], scores);
        }

        case "materials": {
          const [modulesData, activitiesData, extraMaterials] =
            await Promise.all([
              tryJson([`/api/courses/${courseId}/modules`], signal),
              tryJson([`/api/courses/${courseId}/activities`], signal),
              tryJson([`/api/courses/${courseId}/materials`], signal).catch(
                () => null,
              ),
            ]);
          const modules = pickArray(modulesData, ["modules", "items"]);
          const activities = pickArray(activitiesData, ["activities", "items"]);
          const extra = pickArray(extraMaterials, [
            "materials",
            "uploads",
            "items",
          ]);
          return formatMaterials(modules, activities, extra);
        }

        case "bulletins": {
          const list = await bulletinList(courseId, signal);
          return list === null ? "這門課目前沒有公告。" : formatBulletins(list);
        }

        case "exams": {
          for (const ep of [
            `/api/courses/${courseId}/exams`,
            `/api/courses/${courseId}/online-exams`,
          ]) {
            const list = await fetchPaginated(
              ep,
              ["exams", "online_exams", "items"],
              signal,
            );
            if (list !== null) return formatExams(list);
          }
          return "這門課目前沒有測驗或考試。";
        }

        case "scores": {
          const data = await tryJson(
            [
              `/api/courses/${courseId}/my-score`,
              `/api/courses/${courseId}/scores`,
              `/api/courses/${courseId}/homework-scores`,
            ],
            signal,
          );
          return formatScores(data);
        }

        case "activity": {
          if (
            activityId === undefined ||
            !Number.isInteger(activityId) ||
            activityId <= 0
          )
            throw new ActionError("查詢活動詳情需要提供 activityId");
          const data = await tryJson(
            [
              `/api/activities/${activityId}`,
              `/api/courses/${courseId}/homework-activities/${activityId}`,
              `/api/exams/${activityId}`,
            ],
            signal,
          );
          return formatActivityDetail(data);
        }
      }
    },

    /**
     * Hands in a homework as nelson.py does: each file is uploaded, then the upload ids and the
     * comment are POSTed to the student's submission (PUT when POST is refused, for a
     * resubmission). Throws a message for the student when TronClass refuses.
     */
    async submitHomework({
      activityId,
      files,
      comment,
      signal,
    }: {
      activityId: number;
      files: LocalFile[];
      comment: string;
      signal?: AbortSignal;
    }): Promise<void> {
      if (!Number.isInteger(activityId) || activityId <= 0)
        throw new ActionError("作業編號不正確");
      for (const f of files)
        if (f.size > MAX_DOWNLOAD_BYTES)
          throw new ActionError(
            `${f.name} 超過 200 MB，請直接在 TronClass 網站繳交`,
          );
      const student = await userId(signal);
      const ids: number[] = [];
      for (const f of files) ids.push(await uploadFile(f, signal));
      const submission = `/api/course/activities/${activityId}/students/${student}/submission`;
      const body = {
        comment,
        uploads: ids.map((id) => ({ id })),
        is_draft: false,
      };
      let r = await requestJson(submission, signal, {
        method: "POST",
        json: body,
      });
      if (!r.ok)
        r = await requestJson(submission, signal, {
          method: "PUT",
          json: body,
        });
      if (!r.ok) throw new ActionError(refusal("繳交", r));
    },

    /**
     * Downloads a TronClass upload into `destDir` safely (sanitized unique filename, max size
     * check, atomic write, and Windows read-only attribute when `readOnly` is true for 教材).
     */
    async downloadFile({
      uploadId,
      isReference = false,
      destDir,
      fileName,
      readOnly = false,
      signal,
    }: {
      uploadId: number;
      isReference?: boolean;
      destDir: string;
      fileName?: string;
      readOnly?: boolean;
      signal?: AbortSignal;
    }): Promise<{ path: string; name: string; size: number }> {
      if (!Number.isInteger(uploadId) || uploadId <= 0)
        throw new ActionError("檔案編號不正確");
      checkAbort(signal);
      const creds = await requireCreds();

      const paths = isReference
        ? [
            `/api/uploads/reference/${uploadId}/blob`,
            `/api/uploads/${uploadId}/blob`,
          ]
        : [
            `/api/uploads/${uploadId}/blob`,
            `/api/uploads/reference/${uploadId}/blob`,
          ];

      let res: Response | null = null;
      for (const p of paths) {
        const url = `${creds.baseUrl}${p}`;
        const call = async () => {
          try {
            return await transport.fetch(url, { signal });
          } catch (err) {
            if (signal?.aborted) throw new ActionError(STOPPED);
            if (err instanceof ActionError) throw err;
            throw new ActionError("下載 TronClass 檔案時連線失敗");
          }
        };
        let attempt = await call();
        if (looksSignedOut(attempt)) {
          await ensureLoggedIn(creds, signal);
          checkAbort(signal);
          attempt = await call();
          if (looksSignedOut(attempt)) throw new ActionError(AUTH_FAILED);
        }
        if (attempt.status === 404 || attempt.status === 405) continue;
        if (!attempt.ok)
          throw new ActionError(`下載失敗（HTTP ${attempt.status}）`);
        res = attempt;
        break;
      }

      if (!res || !res.body)
        throw new ActionError(
          "在 TronClass 找不到這個檔案，可能已移除或無權下載",
        );

      const contentLen = Number(res.headers.get("content-length") ?? "0");
      if (Number.isFinite(contentLen) && contentLen > MAX_DOWNLOAD_BYTES)
        throw new ActionError("檔案超過 200 MB，請直接在瀏覽器下載");

      const headerName = parseContentDispositionFilename(
        res.headers.get("content-disposition"),
      );
      const urlName = (() => {
        try {
          const seg = path.basename(new URL(res.url).pathname);
          return seg && seg !== "blob" ? decodeURIComponent(seg) : null;
        } catch {
          return null;
        }
      })();
      const rawName =
        fileName?.trim() || headerName || urlName || `tronclass-${uploadId}`;
      const safe = sanitizeDownloadName(rawName, `tronclass-${uploadId}`);

      await mkdir(destDir, { recursive: true });
      const tempPath = path.join(destDir, `.tronclass-${randomUUID()}.tmp`);
      let finalName = safe;
      let destPath = path.join(destDir, safe);

      let written = 0;
      try {
        const nodeStream = Readable.fromWeb(res.body);
        nodeStream.on("data", (chunk: Buffer) => {
          written += chunk.length;
          if (written > MAX_DOWNLOAD_BYTES) {
            nodeStream.destroy(new ActionError("檔案超過 200 MB，已中止下載"));
          }
        });
        await pipeline(nodeStream, createWriteStream(tempPath), { signal });
        await inFolderTurn(destDir, async () => {
          // Copy without overwriting: a free-looking name can still reach an existing file
          // through its Windows 8.3 short name (HOMEWO~1.PDF), which readdir does not list.
          const taken = await readdir(destDir);
          for (;;) {
            finalName = freeFileName(safe, taken);
            destPath = path.join(destDir, finalName);
            try {
              await copyFile(tempPath, destPath, constants.COPYFILE_EXCL);
              break;
            } catch (err) {
              if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
              taken.push(finalName);
            }
          }
          await rm(tempPath, { force: true });
        });
        if (readOnly) await setReadOnly(destPath, true);
      } catch (err) {
        await rm(tempPath, { force: true }).catch(() => undefined);
        if (signal?.aborted) throw new ActionError(STOPPED);
        if (err instanceof ActionError) throw err;
        throw new ActionError("寫入下載檔案失敗");
      }

      return { path: destPath, name: finalName, size: written };
    },
  };
}

export type TronClass = ReturnType<typeof createTronClass>;
