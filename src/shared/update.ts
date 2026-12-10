/** 檢查更新: the app's version, and the newest one when it is newer. */
export type UpdateCheck = { current: string; latest: string | null };

/** How much of the new installer has been downloaded, in bytes. */
export type UpdateProgress = { received: number; total: number };
