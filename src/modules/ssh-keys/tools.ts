/**
 * MCP ツール。秘密鍵の中身を返すツールは作らない。
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { AllowedTargetsSchema, AllowedUserLabelsSchema, KeyNameSchema, KeyRecord, KeyViewer } from "./schema.js";
import { SshKeyService } from "./service.js";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

/** ツール応答の JSON の字下げ幅（既存ツールと同じ 2 桁） */
const JSON_INDENT = 2;

const ADMIN_REQUIRED = "Admin Key required. This tool requires ?key=ADMIN_KEY in the URL.";

function failure(message: string): ToolResult {
  return { isError: true, content: [{ type: "text", text: message }] };
}

function success(body: object): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(body, null, JSON_INDENT) }] };
}

function view(record: KeyRecord): object {
  return {
    name: record.name,
    public_key: record.publicKey,
    allowed_user_labels: record.allowedUserLabels,
    allowed_targets: record.allowedTargets,
    created_at: record.createdAt,
  };
}

function guarded(run: () => object): ToolResult {
  try {
    return success(run());
  } catch (error) {
    return failure(error instanceof Error ? error.message : String(error));
  }
}

export function registerSshKeyTools(server: McpServer, keys: SshKeyService, viewer: KeyViewer): void {
  server.registerTool(
    "ssh_key_create",
    {
      title: "サーバー保管鍵の作成",
      description: `[ADMIN KEY REQUIRED] Create an ed25519 key pair that stays on the SSH MCP server.

Returns ONLY the public key. The private key is never returned by any tool.

NEXT STEP:
  Add the public key to ~/.ssh/authorized_keys on the target host. Recommended form:
    from="<this server's IP>",restrict ssh-ed25519 AAAA...
  Then connect with: ssh_connect(host, port, username, key_name="<name>")

LIMITS:
  The key can be used only by the listed User Key labels, only for the listed host/port/username.`,
      inputSchema: {
        name: KeyNameSchema.describe("Name used as ssh_connect's key_name (e.g. 'scan-docs')"),
        allowed_user_labels: AllowedUserLabelsSchema.describe("User Key labels that may use this key"),
        allowed_targets: AllowedTargetsSchema.describe("Exact host/port/username combinations this key may connect to"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (params) => {
      if (!viewer.isAdmin) return failure(ADMIN_REQUIRED);
      return guarded(() =>
        view(keys.create(params.name, {
          allowedUserLabels: params.allowed_user_labels,
          allowedTargets: params.allowed_targets,
        })),
      );
    },
  );

  server.registerTool(
    "ssh_key_list",
    {
      title: "サーバー保管鍵の一覧",
      description: `List server-stored SSH keys (name, public key, who may use it, and where it may connect).

Admin Key sees all keys. User Keys see only keys they are allowed to use. Private keys are never shown.`,
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => guarded(() => ({ keys: keys.list(viewer).map(view) })),
  );

  server.registerTool(
    "ssh_key_set_access",
    {
      title: "サーバー保管鍵の利用範囲の変更",
      description: `[ADMIN KEY REQUIRED] Replace who may use a stored key and where it may connect.

The key pair itself does not change. Already open SSH sessions are not closed.`,
      inputSchema: {
        name: KeyNameSchema,
        allowed_user_labels: AllowedUserLabelsSchema,
        allowed_targets: AllowedTargetsSchema,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (params) => {
      if (!viewer.isAdmin) return failure(ADMIN_REQUIRED);
      return guarded(() =>
        view(keys.setAccess(params.name, {
          allowedUserLabels: params.allowed_user_labels,
          allowedTargets: params.allowed_targets,
        })),
      );
    },
  );

  server.registerTool(
    "ssh_key_delete",
    {
      title: "サーバー保管鍵の削除",
      description: `[ADMIN KEY REQUIRED] Permanently delete a stored key (public and private).

Also remove its public key from authorized_keys on the target hosts. Open SSH sessions are not closed.`,
      inputSchema: { name: KeyNameSchema },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async (params) => {
      if (!viewer.isAdmin) return failure(ADMIN_REQUIRED);
      return guarded(() => {
        keys.delete(params.name);
        return { deleted: params.name };
      });
    },
  );
}
