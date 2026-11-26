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

/** A 作業 named in a 登入課程 result. */
export type TronClassCheckItem = { course: string; title: string };

/** What one 登入課程 brought in. */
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
  /** New notices since the last check; `where` is the course name or 學校. */
  notices: { where: string; title: string; time: string; text: string }[];
  /** A course (or the school's notices) that could not be read. */
  errors: { course: string; message: string }[];
};

/** A notice on the TronClass 通知 page; `where` is the course name or 學校. */
export type TronClassNotice = {
  key: string;
  where: string;
  title: string;
  time: string;
  text: string;
};

/** How far a running 登入課程 is: courses read. */
export type TronClassProgress = { done: number; total: number };

/** What 下載 fetches: everything, or one course's 教材 or its 作業' attachments. */
export type TronClassDownloadInput =
  "all" | { courseId: string; kind: "教材" | "作業" };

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
