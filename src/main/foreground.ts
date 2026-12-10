import koffi from "koffi";

/** ASFW_ANY: every process may bring a window to the front. */
const ANY = 0xffffffff;

let allow: ((processId: number) => boolean) | null = null;

/**
 * Lets the next window another process opens come to the front, as the student's next click
 * would: the browser opening Google's sign-in page for 登入 Google, which Windows would otherwise
 * keep behind the app. Works only while the app is in front, as it is on that click.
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
