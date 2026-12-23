/**
 * 鍵の保管。一覧は registry.json、秘密鍵は 1 本 1 ファイル（持ち主だけが読める）。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { KeyNameSchema, Registry, RegistrySchema, SshKeyError } from "./schema.js";

const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;
const REGISTRY_FILE = "registry.json";

export class KeyRepository {
  constructor(private readonly directory: string) {}

  readRegistry(): Registry {
    const path = join(this.directory, REGISTRY_FILE);
    if (!existsSync(path)) return { version: 1, keys: [] };
    try {
      return RegistrySchema.parse(JSON.parse(readFileSync(path, "utf-8")));
    } catch (error) {
      // 壊れた一覧を空とみなして上書きすると登録が消えるので、ここで止める
      console.error("[SshKeys] registry.json is unreadable:", error);
      throw new SshKeyError("The stored key registry is unreadable. Fix it on the server.");
    }
  }

  writeRegistry(registry: Registry): void {
    this.ensureDirectory();
    const path = join(this.directory, REGISTRY_FILE);
    const temporary = `${path}.tmp`;
    const checked = RegistrySchema.parse(registry);
    writeFileSync(temporary, `${JSON.stringify(checked, null, "\t")}\n`, { mode: FILE_MODE });
    renameSync(temporary, path);
  }

  writePrivateKey(name: string, privateKey: string): void {
    this.ensureDirectory();
    writeFileSync(this.privateKeyPath(name), privateKey, { mode: FILE_MODE });
  }

  readPrivateKey(name: string): string {
    const path = this.privateKeyPath(name);
    if (!existsSync(path)) {
      throw new SshKeyError(`The private key file for '${name}' is missing on the server`);
    }
    return readFileSync(path, "utf-8");
  }

  removePrivateKey(name: string): void {
    rmSync(this.privateKeyPath(name), { force: true });
  }

  private privateKeyPath(name: string): string {
    // 名前をそのままファイル名にするので、必ずここで形を確かめる
    return join(this.directory, `${KeyNameSchema.parse(name)}.key`);
  }

  private ensureDirectory(): void {
    mkdirSync(this.directory, { recursive: true, mode: DIRECTORY_MODE });
  }
}
