Meshwick - quick start
======================

Requires Node.js 22 or newer: https://nodejs.org/

Windows:        double-click "Start Meshwick.cmd"
Linux / macOS:  run ./start-meshwick.sh (or: node start.mjs)

The launcher opens the studio at http://127.0.0.1:8080 and prints the URL.
If port 8080 is already in use, it picks the next free port.
Keep the launcher window open while you use Meshwick. Press Ctrl+C to stop.

Connect an AI agent (MCP)
-------------------------
Add this to your MCP client's config. Clients that accept a URL (Cursor,
VS Code, Codex and others) use the HTTP endpoint directly:

  {
    "mcpServers": {
      "meshwick": { "url": "http://127.0.0.1:8080/api/mcp" }
    }
  }

Clients that only start a command over stdio (Claude Desktop, for example)
use the included bridge instead. Put the full path of meshwick-mcp.mjs here:

  {
    "mcpServers": {
      "meshwick": {
        "command": "node",
        "args": ["C:/path/to/meshwick-mcp.mjs", "http://127.0.0.1:8080/api/mcp"]
      }
    }
  }

If the launcher picked another port, use that port in the URL. In the studio,
the Forge panel -> Wire -> Copy config copies a config that joins the scene
open in your browser.

Projects and traces are saved in the .meshwick folder next to this file.
No API keys are needed. Forge uses its built-in pattern planner unless you set
OPENAI_API_KEY or ANTHROPIC_API_KEY before you start the launcher.

Studio, MCP server and all 83 tools run locally. Forge, full notes and the
source code: https://github.com/OmarTools/Meshwick3D

Licence: Apache-2.0. See LICENSE in this folder.
