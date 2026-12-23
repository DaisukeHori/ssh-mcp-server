/**
 * サーバー保管の SSH 鍵の型定義（このモジュールの正）。
 * 秘密鍵の中身はここで定義する型のどれにも含めない。
 */
import { z } from "zod";

export const DEFAULT_SSH_PORT = 22;
const MAX_PORT = 65535;
const KEY_NAME_MAX_LENGTH = 64;
const USER_LABEL_MAX_LENGTH = 100;
const HOST_MAX_LENGTH = 253;
const USERNAME_MAX_LENGTH = 32;
const MAX_ALLOWED_USERS = 20;
const MAX_ALLOWED_TARGETS = 20;

export const KeyNameSchema = z
  .string()
  .min(1)
  .max(KEY_NAME_MAX_LENGTH)
  .regex(/^[a-z0-9][a-z0-9_-]*$/, "Use lowercase letters, digits, '-' or '_'");

export const UserLabelSchema = z.string().min(1).max(USER_LABEL_MAX_LENGTH);

export const TargetSchema = z.object({
  host: z
    .string()
    .min(1)
    .max(HOST_MAX_LENGTH)
    .regex(/^[A-Za-z0-9.:_-]+$/, "Hostname or IP address only"),
  port: z.number().int().min(1).max(MAX_PORT).default(DEFAULT_SSH_PORT),
  username: z
    .string()
    .min(1)
    .max(USERNAME_MAX_LENGTH)
    .regex(/^[A-Za-z_][A-Za-z0-9_.-]*$/, "Invalid SSH username"),
});

export const AllowedUserLabelsSchema = z
  .array(UserLabelSchema)
  .min(1)
  .max(MAX_ALLOWED_USERS);

export const AllowedTargetsSchema = z
  .array(TargetSchema)
  .min(1)
  .max(MAX_ALLOWED_TARGETS);

export const KeyRecordSchema = z.object({
  name: KeyNameSchema,
  publicKey: z.string().startsWith("ssh-ed25519 "),
  allowedUserLabels: AllowedUserLabelsSchema,
  allowedTargets: AllowedTargetsSchema,
  createdAt: z.string().datetime(),
});

export const RegistrySchema = z.object({
  version: z.literal(1),
  keys: z.array(KeyRecordSchema),
});

export const KeyAccessSchema = z.object({
  allowedUserLabels: AllowedUserLabelsSchema,
  allowedTargets: AllowedTargetsSchema,
});

export type Target = z.infer<typeof TargetSchema>;
export type KeyRecord = z.infer<typeof KeyRecordSchema>;
export type Registry = z.infer<typeof RegistrySchema>;
export type KeyAccess = z.infer<typeof KeyAccessSchema>;

/** 呼び出した人（APIキー）の情報のうち、このモジュールが使う分だけ。 */
export interface KeyViewer {
  readonly isAdmin: boolean;
  readonly userLabels: readonly string[];
}

/** 呼び出した側へそのまま返してよいエラー。 */
export class SshKeyError extends Error {
  override readonly name = "SshKeyError";
}
