# Understand Anything

A local codebase intelligence tool that parses your TypeScript/JavaScript project into an interactive dependency graph. Uses AST analysis (ts-morph) to extract symbols, classes, functions, interfaces, and import relationships — no AI API needed.

See [ROADMAP.md](./ROADMAP.md) for planned features and competitive analysis.

## Architecture

```
src/
├── shared/types.ts        # Core schemas: CodeNode, CodeEdge, CodebaseGraph
├── parser/                # AST parsing engine (ts-morph)
│   ├── scanner.ts         # Recursive file walker (ignores node_modules, .git, dist)
│   ├── analyzer.ts        # Extracts functions, classes, interfaces, imports
│   ├── graph-builder.ts   # Deduplicates & merges into CodebaseGraph
│   └── index.ts           # parseProject() orchestrator
├── server/                # Express 5 REST API
│   ├── index.ts           # Server entry, static frontend serving, SPA fallback
│   ├── routes.ts          # GET /api/graph, /api/explain, /api/query
│   └── cache.ts           # Persist/load graph from .understand-anything/graph.json
└── frontend/              # React 19 + Vite dashboard
    ├── App.tsx            # Root: loading/error/empty states, wires Sidebar + GraphCanvas
    ├── components/
    │   ├── GraphCanvas.tsx # @xyflow/react canvas, 4 view modes, topological & domain layout
    │   └── Sidebar.tsx    # Search, type/domain filters, node details, view switcher
    └── utils/api.ts       # Typed fetch wrappers
```

## Quick Start

```bash
# Install dependencies
npm install

# Build the frontend
npm run build

# Analyze a project and start the server
npm run dev -- /path/to/your/project --parse

# Open http://localhost:3001
```

## API Endpoints

| Endpoint | Description |
|---|---|
| `GET /api/graph` | Full codebase dependency graph |
| `GET /api/explain?id=<nodeId>` | Explain a node: summary, incoming/outgoing edges |
| `GET /api/query?q=<term>` | Search nodes by name, description, path, domain |

## View Modes

- **Technical** — Full dependency graph with topological layered layout
- **Business Logic** — Nodes grouped by business domain (Authentication, Billing, API, etc.)
- **Guided Tours** — Search and follow paths through the codebase
- **Diff Impact** — See what a selected change would affect

## Controls

- **Left-click drag** on empty space — pan the canvas
- **Scroll** — zoom in/out
- **Shift + drag** a node — move it to a new position
- **Click** a node — view details and explanation in the sidebar
