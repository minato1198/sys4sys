import assert from "node:assert/strict";
import test from "node:test";
import {
  ApiError,
  apiErrorMessage,
  apiFetch,
  apiJson,
  fetchAuthUser,
} from "./api.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function withFetch<T>(
  mock: typeof fetch,
  run: () => Promise<T>,
): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

function installWindow(): () => void {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: { location: { href: "" } },
  });
  return () => {
    if (original) {
      Object.defineProperty(globalThis, "window", original);
    } else {
      delete (globalThis as { window?: unknown }).window;
    }
  };
}

test("apiJson fetches JSON with no-store for GET", async () => {
  const captured: { input?: string; init?: RequestInit } = {};
  const result = await withFetch(
    (async (input: RequestInfo | URL, init?: RequestInit) => {
      captured.input = String(input);
      captured.init = init;
      return jsonResponse({ ok: true });
    }) as typeof fetch,
    () => apiJson<{ ok: boolean }>("/api/test"),
  );

  assert.deepEqual(result, { ok: true });
  assert.equal(captured.input, "/api/test");
  assert.equal(captured.init?.cache, "no-store");
});

test("apiFetch turns problem JSON into ApiError", async () => {
  await withFetch(
    (async () =>
      jsonResponse(
        {
          type: "about:blank",
          title: "Conflict",
          status: 409,
          detail: "承認待ちの期限が切れています",
        },
        409,
      )) as typeof fetch,
    async () => {
      await assert.rejects(apiJson("/api/conflict"), (error: unknown) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, 409);
        assert.equal(error.message, "承認待ちの期限が切れています");
        assert.equal(error.problem?.title, "Conflict");
        return true;
      });
      return undefined;
    },
  );
});

test("apiFetch redirects to login on 401 by default", async () => {
  const restoreWindow = installWindow();
  try {
    await withFetch(
      (async () =>
        jsonResponse({ detail: "login required" }, 401)) as typeof fetch,
      async () => {
        await assert.rejects(apiJson("/api/auth/me"), (error: unknown) => {
          assert.ok(error instanceof ApiError);
          assert.equal(error.status, 401);
          return true;
        });
      },
    );
    assert.equal(
      (globalThis.window as unknown as { location: { href: string } }).location
        .href,
      "/login",
    );
  } finally {
    restoreWindow();
  }
});

test("apiFetch can suppress the 401 redirect", async () => {
  const restoreWindow = installWindow();
  try {
    await withFetch(
      (async () =>
        jsonResponse({ detail: "login required" }, 401)) as typeof fetch,
      async () => {
        await assert.rejects(apiJson("/api/login", { redirectOn401: false }));
      },
    );
    assert.equal(
      (globalThis.window as unknown as { location: { href: string } }).location
        .href,
      "",
    );
  } finally {
    restoreWindow();
  }
});

test("fetchAuthUser loads the current user", async () => {
  const user = {
    id: "user-1",
    email: "operator@example.test",
    name: "Operator",
    role: "operator" as const,
  };
  let capturedPath = "";
  const result = await withFetch(
    (async (input: RequestInfo | URL) => {
      capturedPath = String(input);
      return jsonResponse(user);
    }) as typeof fetch,
    () => fetchAuthUser(),
  );

  assert.equal(capturedPath, "/api/auth/me");
  assert.deepEqual(result, user);
});

test("apiErrorMessage handles ApiError, Error, and unknown values", () => {
  assert.equal(
    apiErrorMessage(new ApiError(409, { detail: "conflict detail" })),
    "conflict detail",
  );
  assert.equal(apiErrorMessage(new Error("network error")), "network error");
  assert.equal(apiErrorMessage("unknown failure"), "unknown failure");
});

test("apiFetch returns a successful response for callers that need it", async () => {
  const response = await withFetch(
    (async () => new Response(null, { status: 204 })) as typeof fetch,
    () => apiFetch("/api/logout", { method: "POST" }),
  );
  assert.equal(response.status, 204);
});
