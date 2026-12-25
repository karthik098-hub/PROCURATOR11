# Procurator

**Procurator** is a local-first personal workspace for academic planning, engineering projects, knowledge notes, inventory tracking, revision scheduling, and personal finance.

## Key Capabilities
- **14 Integrated Modules**: Home Dashboard, Planner, Study Hub (Semester / GATE / Others), Projects, Future Plans, Tools & Components, Money Manager, Study Log, Revision & Review, Progress & Analytics, Other Skills & Books, General Notes (continuous + spatial canvas with KaTeX math & synced child notes), Resources, and 12-category Settings & Personalization.
- **3-Level Theme Engine & Hexagonal Colour Picker**: Global, module, and widget overrides with a 169-swatch hexagonal spectrum, 16 grayscale swatches, 20 vibrant presets, custom HEX/RGB/HSL/Opacity editor, WCAG contrast check, favourites, and recents.
- **9 Global Functions**: Universal Search (`Ctrl+K`), Quick Create (`Ctrl+Shift+Space`), Notification Centre, Global Clipboard (`Ctrl+Shift+V`), Change History Undo, Central Recycle Bin, SHA-256 Verified `.procurator` Backup & Restore, Offline/Opt-in Sync Settings, and Default-Deny Local AI/MCP API with Audit Log.

## Running Locally
```bash
npm install
npm run dev      # Starts Express + Vite + local SQLite on http://localhost:3000
npm test         # Runs automated domain & API test suite
npm run build    # Builds production frontend bundle
npm start        # Runs production server
```

## Runtime Scope Note
This build runs as a laptop-optimized local-first full-stack web application on Linux/Node.js (`node:sqlite` + Express + React 19 on port 3000). Windows `.exe` Electron installer packaging is not built in this Linux web runtime environment.
