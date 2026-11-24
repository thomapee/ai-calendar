import { probeWithFetch } from "./electron-session";

const BASE = "https://tronclass.school.edu.tw";

/** A signed-in TronClass: only real endpoints answer; unknown ones are 404. */
function signedIn(url: string): Promise<Response> {
  const { pathname } = new URL(url);
  if (pathname === "/api/todos")
    return Promise.resolve(
      new Response(JSON.stringify({ todo_list: [] }), {
        headers: { "content-type": "application/json" },
      }),
    );
  return Promise.resolve(new Response("not found", { status: 404 }));
}

/** Signed out: every /api path ends on the school's HTML login page. */
function signedOut(): Promise<Response> {
  return Promise.resolve(
    new Response("<form>login</form>", {
      headers: { "content-type": "text/html" },
    }),
  );
}

test("a signed-in session is recognized from an endpoint TronClass really has", async () => {
  expect(await probeWithFetch(signedIn, BASE)).not.toBeNull();
});

test("a session that lands on the login page is signed out", async () => {
  expect(await probeWithFetch(signedOut, BASE)).toBeNull();
});
