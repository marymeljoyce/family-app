// Tests for the web session storage (largeSecureStore.web.ts).
// Run: deno test --config supabase/functions/weekly-summary/deno.json src/lib/

import { assertEquals } from "@std/assert";
import { LargeSecureStore } from "./largeSecureStore.web.ts";

class FakeStorage {
  private data = new Map<string, string>();
  constructor(private readonly blocked = false) {}
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    if (this.blocked) throw new DOMException("blocked", "SecurityError");
    this.data.set(key, value);
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
}

function withWindow(storage: FakeStorage | undefined, fn: () => Promise<void>) {
  return async () => {
    const g = globalThis as { window?: unknown };
    const previous = g.window;
    g.window = storage ? { localStorage: storage } : undefined;
    try {
      await fn();
    } finally {
      g.window = previous;
    }
  };
}

const SESSION = JSON.stringify({ access_token: "a".repeat(3000), refresh_token: "r" });

Deno.test("keeps the session in localStorage, so it survives a reload", withWindow(new FakeStorage(), async () => {
  const first = new LargeSecureStore();
  await first.setItem("sb-session", SESSION);
  // A new instance stands in for a page reload: it reads the same localStorage.
  const afterReload = new LargeSecureStore();
  assertEquals(await afterReload.getItem("sb-session"), SESSION);
  const ls = (globalThis as unknown as { window: { localStorage: FakeStorage } }).window.localStorage;
  assertEquals(ls.getItem("sb-session"), SESSION);
}));

Deno.test("removing the session clears it", withWindow(new FakeStorage(), async () => {
  const store = new LargeSecureStore();
  await store.setItem("sb-session", SESSION);
  await store.removeItem("sb-session");
  assertEquals(await store.getItem("sb-session"), null);
}));

Deno.test("falls back to memory when localStorage is blocked", withWindow(new FakeStorage(true), async () => {
  const store = new LargeSecureStore();
  await store.setItem("sb-session", SESSION);
  assertEquals(await store.getItem("sb-session"), SESSION);
  await store.removeItem("sb-session");
  assertEquals(await store.getItem("sb-session"), null);
}));

Deno.test("falls back to memory outside a browser", withWindow(undefined, async () => {
  const store = new LargeSecureStore();
  assertEquals(await store.getItem("missing"), null);
  await store.setItem("k", "v");
  assertEquals(await store.getItem("k"), "v");
  await store.removeItem("k");
}));
