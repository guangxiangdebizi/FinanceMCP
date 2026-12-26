#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";

async function main() {
  // STDIO reserves stdout for JSON-RPC frames; application logs belong on stderr.
  console.log = (...args: unknown[]) => console.error(...args);
  const { createMcpServer } = await import("./mcpServer.js");
  const { openStore } = await import("./quotes/store.js");
  openStore();

  serveStdio(createMcpServer);
}

main().catch((error) => {
  console.error("Server error:", error);
  process.exit(1);
});
