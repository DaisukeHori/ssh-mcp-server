// 実行: npx tsc && node --test test/*.test.mjs
// 本物のサーバー（dist/index.js）を起動し、模擬の SSH 先に保管鍵で接続して確かめる。
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import ssh2 from "ssh2";
import { generateKeyPair, isUsableKeyPair } from "../dist/modules/ssh-keys/keypair.js";

const ADMIN_KEY = "test-admin-key";
const APP_PORT = 39217;
const GENERATIONS = 3000;
const STARTUP_TRIES = 100;
const STARTUP_WAIT_MS = 100;
const dataDir = mkdtempSync(join(tmpdir(), "ssh-mcp-test-"));
// 127.0.0.1 はサーバー側で接続禁止なので、ループバックでないアドレスを使う
const hostAddress = Object.values(networkInterfaces())
  .flat()
  .find((nic) => nic && nic.family === "IPv4" && !nic.internal)?.address;

let app;
let target;
let targetPort;
let authorizedKey;
let userKey;
let otherKey;

async function call(keys, name, args = {}) {
  const query = keys.map((key) => `key=${encodeURIComponent(key)}`).join("&");
  const response = await fetch(`http://127.0.0.1:${APP_PORT}/mcp?${query}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const body = await response.json();
  const text = body.result?.content?.[0]?.text ?? JSON.stringify(body.error);
  const failed = Boolean(body.error || body.result?.isError);
  return { failed, text, json: failed ? undefined : JSON.parse(text) };
}

function startTarget() {
  const hostKey = generateKeyPair("test-host").privateKey;
  target = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
    client.on("authentication", (ctx) => {
      if (ctx.method !== "publickey" || !authorizedKey) return ctx.reject(["publickey"]);
      const allowed = ssh2.utils.parseKey(authorizedKey);
      if (!ctx.key.data.equals(allowed.getPublicSSH())) return ctx.reject(["publickey"]);
      if (ctx.signature && allowed.verify(ctx.blob, ctx.signature, ctx.hashAlgo) !== true) return ctx.reject(["publickey"]);
      return ctx.accept();
    });
    client.on("ready", () => {
      client.on("session", (accept) => {
        accept().on("exec", (acceptExec, _reject, info) => {
          const stream = acceptExec();
          stream.write(`ran:${info.command}`);
          stream.exit(0);
          stream.end();
        });
      });
    });
    client.on("error", () => {});
  });
  return new Promise((resolve) => target.listen(0, "0.0.0.0", () => resolve(target.address().port)));
}

before(async () => {
  assert.ok(hostAddress, "a non-loopback IPv4 address is required");
  targetPort = await startTarget();
  app = spawn(process.execPath, ["dist/index.js"], {
    env: { ...process.env, ADMIN_KEY, DATA_DIR: dataDir, PORT: String(APP_PORT), BLOCKED_HOSTS: "", WEBHOOK_SECRET: "" },
    stdio: "ignore",
  });
  for (let i = 0; i < STARTUP_TRIES; i += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${APP_PORT}/health`)).ok) break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, STARTUP_WAIT_MS));
    }
  }
  userKey = (await call([ADMIN_KEY], "user_key_create", { label: "hori" })).json.key;
  otherKey = (await call([ADMIN_KEY], "user_key_create", { label: "other" })).json.key;
});

after(() => {
  app?.kill();
  target?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const access = () => ({
  allowed_user_labels: ["hori"],
  allowed_targets: [{ host: hostAddress, port: targetPort, username: "ubuntu" }],
});

const connect = (keys, extra = {}) =>
  call(keys, "ssh_connect", { host: hostAddress, port: targetPort, username: "ubuntu", key_name: "scan", ...extra });

test("generated key pairs are always usable", () => {
  for (let i = 0; i < GENERATIONS; i += 1) {
    assert.ok(isUsableKeyPair(generateKeyPair("x")));
  }
});

test("only admin can create, and labels must exist", async () => {
  const byUser = await call([userKey], "ssh_key_create", { name: "scan", ...access() });
  assert.ok(byUser.failed);
  assert.match(byUser.text, /Admin Key required/);
  const unknown = await call([ADMIN_KEY], "ssh_key_create", { name: "scan", ...access(), allowed_user_labels: ["nobody"] });
  assert.match(unknown.text, /No User Key has the label/);
});

test("names that could escape the key directory are refused", async () => {
  const result = await call([ADMIN_KEY], "ssh_key_create", { name: "../x", ...access() });
  assert.ok(result.failed);
});

test("create returns the public key only and stores the private key as owner-only", async () => {
  const created = await call([ADMIN_KEY], "ssh_key_create", { name: "scan", ...access() });
  assert.equal(created.failed, false, created.text);
  assert.match(created.json.public_key, /^ssh-ed25519 /);
  assert.doesNotMatch(created.text, /PRIVATE KEY/);
  authorizedKey = created.json.public_key;
  const file = join(dataDir, "ssh-keys", "scan.key");
  assert.match(readFileSync(file, "utf-8"), /PRIVATE KEY/);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const again = await call([ADMIN_KEY], "ssh_key_create", { name: "scan", ...access() });
  assert.match(again.text, /already exists/);
});

test("allowed user connects with key_name and runs a command", async () => {
  const connected = await connect([userKey]);
  assert.equal(connected.failed, false, connected.text);
  assert.doesNotMatch(connected.text, /PRIVATE KEY/);
  const ran = await call([userKey], "ssh_execute", { session_token: connected.json.session_token, command: "hostname", wait_ms: 5000 });
  assert.equal(ran.json.stdout, "ran:hostname");
});

test("other users, other targets and mixed credentials are refused", async () => {
  assert.match((await connect([otherKey])).text, /available to this User Key/);
  // Admin Key を足しても、使えるのは先頭の User Key の範囲だけ
  assert.match((await connect([ADMIN_KEY, otherKey])).text, /available to this User Key/);
  assert.match((await connect([userKey], { username: "root" })).text, /not allowed for/);
  assert.match((await connect([userKey], { port: targetPort + 1 })).text, /not allowed for/);
  assert.match((await connect([userKey], { password: "p" })).text, /cannot be combined/);
});

test("list hides keys from users without access and never shows private keys", async () => {
  assert.equal((await call([otherKey], "ssh_key_list")).json.keys.length, 0);
  const mine = await call([userKey], "ssh_key_list");
  assert.equal(mine.json.keys.length, 1);
  assert.doesNotMatch(mine.text, /PRIVATE KEY/);
});

test("set_access changes who may use the key, delete removes it", async () => {
  await call([ADMIN_KEY], "ssh_key_set_access", { name: "scan", ...access(), allowed_user_labels: ["other"] });
  assert.match((await connect([userKey])).text, /available to this User Key/);
  assert.equal((await connect([otherKey])).failed, false);
  assert.equal((await call([ADMIN_KEY], "ssh_key_delete", { name: "scan" })).failed, false);
  assert.throws(() => statSync(join(dataDir, "ssh-keys", "scan.key")));
  assert.match((await connect([otherKey])).text, /available to this User Key/);
});

test("password login keeps working", async () => {
  const refused = await call([userKey], "ssh_connect", { host: hostAddress, port: targetPort, username: "ubuntu", password: "p" });
  assert.ok(refused.failed);
  assert.match(refused.text, /Connection failed/);
});
