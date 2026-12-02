/**
 * Offline tests for the memos credential store and URL normalization.
 *
 * Runs against the built host entry (lib/index.js), with DSH_HOME pointed at a
 * throwaway directory: no network access and no touch of the real user config.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const DSH_HOME = await mkdtemp(path.join(tmpdir(), "dsh-memos-offline-"));
process.env.DSH_HOME = DSH_HOME;
const CONFIG_FILE = path.join(DSH_HOME, "dsh-memos.json");

const { MemosStore, normalizeServerUrl } = await import("../lib/index.js");

after(() => rm(DSH_HOME, { recursive: true, force: true }));

/** Fresh store over a cleared config file. */
async function resetStore() {
	const store = new MemosStore();
	await store.patch({ reset: true });
	return store;
}

test("changing serverUrl without a token clears the stored PAT", async () => {
	const store = await resetStore();
	await store.patch({ serverUrl: "https://old.example.com", accessToken: "token-1234567890" });
	const view = await store.patch({ serverUrl: "https://new.example.com" });
	assert.equal(view.serverUrl, "https://new.example.com");
	assert.equal(view.configured, false);
	assert.equal(view.masked, "");
	const stored = JSON.parse(await readFile(CONFIG_FILE, "utf8"));
	assert.deepEqual(stored, { serverUrl: "https://new.example.com", accessToken: "" });
});

test("serverUrl plus a token in one call keeps the new token", async () => {
	const store = await resetStore();
	await store.patch({ serverUrl: "https://old.example.com", accessToken: "old-token-000000" });
	const view = await store.patch({ serverUrl: "https://new.example.com", accessToken: "new-token-abcdef" });
	assert.equal(view.configured, true);
	assert.equal(view.masked, "new-****cdef");
	const stored = JSON.parse(await readFile(CONFIG_FILE, "utf8"));
	assert.equal(stored.serverUrl, "https://new.example.com");
	assert.equal(stored.accessToken, "new-token-abcdef");
});

test("re-saving the same serverUrl keeps the token", async () => {
	const store = await resetStore();
	await store.patch({ serverUrl: "https://same.example.com", accessToken: "keep-token-1234" });
	const view = await store.patch({ serverUrl: "https://same.example.com" });
	assert.equal(view.configured, true);
	assert.equal(view.masked, "keep****1234");
});

test("reset clears both fields", async () => {
	const store = await resetStore();
	await store.patch({ serverUrl: "https://memos.example.com", accessToken: "token-1234567890" });
	const view = await store.patch({ reset: true });
	assert.equal(view.configured, false);
	assert.equal(view.serverUrl, "");
	assert.equal(view.masked, "");
	assert.deepEqual(JSON.parse(await readFile(CONFIG_FILE, "utf8")), { serverUrl: "", accessToken: "" });
});

test("view masks short and long tokens", async () => {
	const store = await resetStore();
	await store.patch({ serverUrl: "https://memos.example.com", accessToken: "short" });
	assert.equal(store.view().masked, "sh****");
	await store.patch({ accessToken: "abcd-1234567-wxyz" });
	assert.equal(store.view().masked, "abcd****wxyz");
});

test("save tightens an existing config file to mode 0600", async () => {
	await writeFile(CONFIG_FILE, JSON.stringify({ serverUrl: "", accessToken: "" }), { mode: 0o644 });
	await chmod(CONFIG_FILE, 0o644);
	const store = new MemosStore();
	await store.patch({ serverUrl: "https://memos.example.com", accessToken: "token-1234567890" });
	const mode = (await stat(CONFIG_FILE)).mode & 0o777;
	assert.equal(mode, 0o600);
});

test("normalizeServerUrl defaults to https, keeps the path, drops trailing slashes", () => {
	assert.equal(normalizeServerUrl("memos.example.com"), "https://memos.example.com");
	assert.equal(normalizeServerUrl("https://memos.example.com/"), "https://memos.example.com");
	assert.equal(normalizeServerUrl("http://127.0.0.1:5230/"), "http://127.0.0.1:5230");
	assert.equal(normalizeServerUrl("https://memos.example.com/sub/path/"), "https://memos.example.com/sub/path");
	assert.equal(normalizeServerUrl("  "), "");
});

test("normalizeServerUrl rejects garbage and non-URL schemes", () => {
	assert.throws(() => normalizeServerUrl("not a url"), /不是合法 URL/);
	assert.throws(() => normalizeServerUrl("http://"), /不是合法 URL/);
	assert.throws(() => normalizeServerUrl("javascript:alert(1)"), /不是合法 URL/);
	assert.throws(() => normalizeServerUrl("data:text/plain,x"), /不是合法 URL/);
});
