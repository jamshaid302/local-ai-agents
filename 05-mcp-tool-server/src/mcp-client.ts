import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import * as path from "node:path";
import * as readline from "node:readline";

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, { type: string; description: string }>;
    required: string[];
  };
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

export class McpStdioClient {
  private child: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();

  public async connect(serverScriptPath: string): Promise<void> {
    const tsxBin = path.resolve(process.cwd(), "node_modules/.bin/tsx");
    this.child = spawn(tsxBin, ["--experimental-sqlite", serverScriptPath], {
      stdio: ["pipe", "pipe", "inherit"],
    });

    const rl = readline.createInterface({
      input: this.child.stdout,
      crlfDelay: Infinity,
    });
    rl.on("line", (line) => {
      if (!line.trim()) return;
      const msg = JSON.parse(line) as {
        id?: number;
        result?: unknown;
        error?: { message: string };
      };
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const handler = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) handler.reject(new Error(msg.error.message));
        else handler.resolve(msg.result);
      }
    });

    await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "ollama-mcp-host", version: "1.0.0" },
    });
    this.notify("notifications/initialized");
  }

  private notify(method: string, params: Record<string, unknown> = {}): void {
    this.child?.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n",
    );
  }

  private request<T>(
    method: string,
    params: Record<string, unknown> = {},
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!this.child) return reject(new Error("MCP client not connected."));
      const id = this.nextId++;
      this.pending.set(id, {
        resolve: (val) => resolve(val as T),
        reject,
      });
      this.child.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n",
      );
    });
  }

  public async listTools(): Promise<McpToolDefinition[]> {
    const res = await this.request<{ tools: McpToolDefinition[] }>(
      "tools/list",
    );
    return res.tools;
  }

  public async listResources(): Promise<{ uri: string; name: string }[]> {
    const res = await this.request<{
      resources: { uri: string; name: string }[];
    }>("resources/list");
    return res.resources;
  }

  public async callTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<string> {
    const res = await this.request<{
      content: { type: string; text: string }[];
      isError?: boolean;
    }>("tools/call", { name, arguments: args });
    return res.content.map((c) => c.text).join("\n");
  }

  public close(): void {
    this.child?.stdin.end();
    this.child?.kill();
    this.child = null;
  }
}
