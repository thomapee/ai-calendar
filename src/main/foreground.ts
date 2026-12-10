import koffi from "koffi";

/** ASFW_ANY: every process may bring a window to the front. */
const ANY = 0xffffffff;

let allow: ((processId: number) => boolean) | null = null;

/**
 * Lets the next window another process opens come to the front, as the student's next click
 * would. agy opens Google's sign-in page from the background, and Windows keeps a background
 * process's window behind the app: the page opened unseen. Works only while the app is in front,
 * which it is when the student has just picked Antigravity or sent a message.
 */
export function allowForeground(): void {
  if (process.platform !== "win32") return;
  try {
    allow ??= koffi
      .load("user32.dll")
      .func(
        "bool __stdcall AllowSetForegroundWindow(uint32_t dwProcessId)",
      ) as (processId: number) => boolean;
    allow(ANY);
  } catch (err) {
    // The page still opens, behind the app.
    console.error("AllowSetForegroundWindow:", err);
  }
}
