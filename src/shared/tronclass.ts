/** What 設定 → TronClass shows; the password is never returned to the renderer. */
export type TronClassStatus = {
  configured: boolean;
  baseUrl: string;
  username: string;
  /** Whether this computer can encrypt credentials (Electron safeStorage). */
  canStore: boolean;
  loggedIn: boolean;
  /** Display name of the logged-in TronClass user, when known. */
  userName: string | null;
};

/** What the student submits in 設定 → TronClass. */
export type TronClassInput = {
  baseUrl: string;
  username: string;
  password: string;
};
