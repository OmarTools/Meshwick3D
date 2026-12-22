Meshwick - quick start
======================

Requires Node.js 22 or newer: https://nodejs.org/

Windows:        double-click "Start Meshwick.cmd"
Linux / macOS:  run ./start-meshwick.sh (or: node start.mjs)

The launcher opens the studio at http://127.0.0.1:8080 and prints the URL.
If port 8080 is already in use, it picks the next free port.
Keep the launcher window open while you use Meshwick. Press Ctrl+C to stop.

MCP endpoint for AI agents: http://127.0.0.1:8080/api/mcp
For stdio-only clients:     node meshwick-mcp.mjs http://127.0.0.1:8080/api/mcp

Projects and traces are saved in the .meshwick folder next to this file.
No API keys are needed. Forge uses its built-in pattern planner unless you set
OPENAI_API_KEY or ANTHROPIC_API_KEY before you start the launcher.

Studio, MCP server and all 83 tools run locally. Forge, full notes and the
source code: https://github.com/OmarTools/Meshwick3D

Licence: Apache-2.0. See LICENSE in this folder.
