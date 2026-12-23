/**
 * 鍵の登録と、「誰が・どこへ」使えるかの判定。
 */
import { generateKeyPair } from "./keypair.js";
import { KeyRepository } from "./repository.js";
import { KeyAccess, KeyRecord, KeyViewer, SshKeyError, Target } from "./schema.js";

function sameTarget(allowed: Target, requested: Target): boolean {
  return (
    allowed.host.toLowerCase() === requested.host.toLowerCase() &&
    allowed.port === requested.port &&
    allowed.username === requested.username
  );
}

export class SshKeyService {
  constructor(
    private readonly repository: KeyRepository,
    private readonly knownUserLabels: () => readonly string[],
  ) {}

  create(name: string, access: KeyAccess): KeyRecord {
    const registry = this.repository.readRegistry();
    if (registry.keys.some((key) => key.name === name)) {
      throw new SshKeyError(`A key named '${name}' already exists`);
    }
    this.assertKnownLabels(access.allowedUserLabels);

    const pair = generateKeyPair(`ssh-mcp:${name}`);
    const record: KeyRecord = {
      name,
      publicKey: pair.publicKey,
      allowedUserLabels: access.allowedUserLabels,
      allowedTargets: access.allowedTargets,
      createdAt: new Date().toISOString(),
    };
    this.repository.writePrivateKey(name, pair.privateKey);
    this.repository.writeRegistry({ ...registry, keys: [...registry.keys, record] });
    console.error(`[SshKeys] Created key '${name}'`);
    return record;
  }

  setAccess(name: string, access: KeyAccess): KeyRecord {
    const registry = this.repository.readRegistry();
    const current = registry.keys.find((key) => key.name === name);
    if (!current) throw new SshKeyError(`Key '${name}' not found`);
    this.assertKnownLabels(access.allowedUserLabels);

    const updated: KeyRecord = {
      ...current,
      allowedUserLabels: access.allowedUserLabels,
      allowedTargets: access.allowedTargets,
    };
    this.repository.writeRegistry({
      ...registry,
      keys: registry.keys.map((key) => (key.name === name ? updated : key)),
    });
    console.error(`[SshKeys] Updated access of key '${name}'`);
    return updated;
  }

  delete(name: string): void {
    const registry = this.repository.readRegistry();
    if (!registry.keys.some((key) => key.name === name)) {
      throw new SshKeyError(`Key '${name}' not found`);
    }
    this.repository.writeRegistry({
      ...registry,
      keys: registry.keys.filter((key) => key.name !== name),
    });
    this.repository.removePrivateKey(name);
    console.error(`[SshKeys] Deleted key '${name}'`);
  }

  list(viewer: KeyViewer): KeyRecord[] {
    const { keys } = this.repository.readRegistry();
    if (viewer.isAdmin) return keys;
    return keys.filter((key) =>
      key.allowedUserLabels.some((label) => viewer.userLabels.includes(label)),
    );
  }

  /**
   * 接続に使う秘密鍵を返す。ssh_connect の中だけで使い、結果としては返さない。
   */
  privateKeyForConnection(name: string, userLabel: string, target: Target): string {
    const record = this.repository.readRegistry().keys.find((key) => key.name === name);
    if (!record || !record.allowedUserLabels.includes(userLabel)) {
      throw new SshKeyError(`No stored key '${name}' is available to this User Key`);
    }
    if (!record.allowedTargets.some((allowed) => sameTarget(allowed, target))) {
      throw new SshKeyError(
        `Key '${name}' is not allowed for ${target.username}@${target.host}:${target.port}`,
      );
    }
    return this.repository.readPrivateKey(name);
  }

  private assertKnownLabels(labels: readonly string[]): void {
    const known = new Set(this.knownUserLabels());
    const unknown = labels.filter((label) => !known.has(label));
    if (unknown.length > 0) {
      throw new SshKeyError(`No User Key has the label: ${unknown.join(", ")}`);
    }
  }
}
