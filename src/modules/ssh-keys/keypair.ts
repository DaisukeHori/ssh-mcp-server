/**
 * ed25519 の鍵の組を作る。
 *
 * ssh2 の generateKeyPairSync('ed25519') は、まれに読み込めない鍵を返すことがある
 * （https://github.com/mscdex/ssh2/issues/1390）。そのため、作った鍵で署名して
 * 検証できることを確かめ、だめなら作り直す。
 */
import { randomBytes } from "crypto";
import ssh2, { type ParsedKey } from "ssh2";
import { SshKeyError } from "./schema.js";

const MAX_ATTEMPTS = 20;
const PROBE_BYTES = 32;
// SSH の公開鍵の中身: 長さ4 + "ssh-ed25519"(11) + 長さ4 + 鍵32
const ED25519_PUBLIC_BLOB_BYTES = 51;

export interface KeyPair {
  readonly privateKey: string;
  readonly publicKey: string;
}

function parseSingle(data: string): ParsedKey | undefined {
  const parsed = ssh2.utils.parseKey(data);
  if (parsed instanceof Error) return undefined;
  return Array.isArray(parsed) ? parsed[0] : parsed;
}

export function isUsableKeyPair(pair: KeyPair): boolean {
  const privateKey = parseSingle(pair.privateKey);
  const publicKey = parseSingle(pair.publicKey);
  if (!privateKey || !publicKey || !privateKey.isPrivateKey()) return false;
  if (publicKey.getPublicSSH().length !== ED25519_PUBLIC_BLOB_BYTES) return false;
  if (!privateKey.getPublicSSH().equals(publicKey.getPublicSSH())) return false;
  const probe = randomBytes(PROBE_BYTES);
  return publicKey.verify(probe, privateKey.sign(probe)) === true;
}

export function generateKeyPair(comment: string): KeyPair {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const generated = ssh2.utils.generateKeyPairSync("ed25519", { comment });
    const pair: KeyPair = { privateKey: generated.private, publicKey: generated.public };
    if (isUsableKeyPair(pair)) return pair;
  }
  throw new SshKeyError("Failed to generate a usable ed25519 key pair");
}
