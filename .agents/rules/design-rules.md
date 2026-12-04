---
name: design-rules
version: 1.0.0
priority: P0
trigger: glob
globs: "**/*.{tsx,jsx,vue,svelte,css,scss},**/components/**,**/app/**/page.tsx"
---

# Design Rules (TIER 2) - AG Kit

> Loaded when touching UI files. [DESIGN.md](../../DESIGN.md) governs the HiAnoter interface on web, desktop, and Android. The specialist guides below remain applicable to design work.

## 🛑 GATE: DESIGN.md before any UI code (MANDATORY)

Before writing or editing UI (components, pages, styles — web or mobile), a **`DESIGN.md` must exist at the project root**.

1. **Check** for `DESIGN.md` at the project root.
2. **If missing:** infer the design direction from the brief, then **create `DESIGN.md` first** (tokens + rationale) following the `design-spec` skill. Do not write UI code until it exists.
3. **If present:** Read it and use the existing tokens, shared components, interaction patterns, and platform rules.
4. **Keep it in sync** when visuals or shared interaction patterns change. Use the [project checklist](../../AGENTS.md) to verify the result.

> Exception: none for new UI. A genuinely trivial tweak to existing UI (one button color, a spacing nudge) may proceed if a `DESIGN.md` already governs the project. Net-new UI always requires the gate.

| Need | Read |
| ---- | ---- |
| HiAnoter design system | [DESIGN.md](../../DESIGN.md) |
| DESIGN.md format and tokens | [design-spec](../skills/design-spec/SKILL.md) |

---

| Task         | Read                            |
| ------------ | ------------------------------- |
| Web UI/UX    | [Frontend specialist](../agent/frontend-specialist.md) |
| Mobile UI/UX | [Mobile developer](../agent/mobile-developer.md) |

**These agents contain:**

- Purple Ban (no purple by default — brand/brief override allowed)
- Template Ban (no standard layouts)
- Anti-cliché rules
- Deep Design Thinking protocol

> 🔴 **For design work:** Open and READ the agent file. Rules are there.

---
