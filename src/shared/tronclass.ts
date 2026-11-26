/** What 設定 → TronClass shows; the password is never returned to the renderer. */
export type TronClassStatus = {
  configured: boolean;
  baseUrl: string;
  username: string;
  /** Whether this computer can encrypt credentials (Electron safeStorage). */
  canStore: boolean;
  /** Null when not asked yet (the quick status answers before TronClass does). */
  loggedIn: boolean | null;
  /** Display name of the logged-in TronClass user, when known. */
  userName: string | null;
};

/** What the student submits in 設定 → TronClass. */
export type TronClassInput = {
  username: string;
  password: string;
};

/** A 作業 named in a 重新整理作業 result. */
export type TronClassCheckItem = { course: string; title: string };

/** What one 重新整理作業 brought in. */
export type TronClassCheckResult = {
  newCourses: string[];
  /** Existing 課程 now linked to a TronClass course. */
  linkedCourses: string[];
  newAssignments: TronClassCheckItem[];
  updatedAssignments: TronClassCheckItem[];
  /** 作業 newly set to 已繳交. */
  submitted: TronClassCheckItem[];
  /** 課程 whose weekly class times were put on the calendar. */
  scheduledCourses: string[];
  /** A course that could not be read. */
  errors: { course: string; message: string }[];
};

/** How far a running 重新整理作業 is: courses read. */
export type TronClassProgress = { done: number; total: number };

/** What 下載 fetches: every course's 教材 and 作業 attachments, or one course's 教材. */
export type TronClassDownloadInput = "all" | { courseId: string };

/** Which 下載 a progress report is about: `all`, or the course's id. */
export const downloadKey = (input: TronClassDownloadInput): string =>
  input === "all" ? "all" : input.courseId;

/** How far a running 下載 is: files fetched of those its folders lacked. */
export type TronClassDownloadProgress = {
  key: string;
  done: number;
  total: number;
};

/** What one 下載 brought in, and what failed. */
export type TronClassDownloadResult = {
  files: { course: string; name: string }[];
  errors: { course: string; message: string }[];
};

/** 繳交到 TronClass: file names in the 作業's 產出, and an optional comment. */
export type TronClassSubmitInput = {
  assignmentId: string;
  files: string[];
  comment: string;
};
