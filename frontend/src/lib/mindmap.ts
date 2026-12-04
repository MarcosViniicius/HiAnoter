import type { MindmapNode } from "@/types";

/** Refined executive palette (zero generic purple, balanced contrast in light & dark themes). */
export const MINDMAP_COLORS = [
  "#0f766e", // Deep Teal
  "#d97706", // Warm Amber
  "#2563eb", // Cobalt Blue
  "#059669", // Emerald
  "#e11d48", // Crimson Rose
  "#0891b2", // Steel Cyan
  "#b45309", // Terracotta Bronze
];

export interface MapPosition {
  id: string;
  x: number;
  y: number;
  node: MindmapNode;
  parentId?: string;
  parentPos?: { x: number; y: number };
  color: string;
  order?: number;
  level: number;
  width: number;
  height: number;
  descendantCount: number;
  path: string[];
}

export function normalizeMindmap(input: unknown): MindmapNode | null {
  let count = 0;
  const visit = (value: unknown, depth: number): MindmapNode | null => {
    if (depth > 12 || ++count > 2000 || value == null) return null;
    if (typeof value === "string") return value.trim() ? { name: value.trim(), subbranches: [] } : null;
    if (typeof value !== "object" || Array.isArray(value)) return null;
    const item = value as Record<string, unknown>;
    const name = item.name ?? item.label ?? item.title;
    if (typeof name !== "string" || !name.trim()) return null;
    const children = item.subbranches ?? item.children;
    return {
      name: name.trim(),
      subbranches: Array.isArray(children)
        ? children
            .map((child) => visit(child, depth + 1))
            .filter((child): child is MindmapNode => child !== null)
        : [],
      color:
        typeof item.color === "string" && /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(item.color)
          ? item.color
          : undefined,
      annotation: typeof item.annotation === "string" ? item.annotation.trim() || undefined : undefined,
      order: typeof item.order === "number" && Number.isFinite(item.order) ? item.order : undefined,
      icon: typeof item.icon === "string" ? item.icon : undefined,
    };
  };
  try {
    const value =
      typeof input === "string"
        ? JSON.parse(input.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, ""))
        : input;
    return visit(value, 0);
  } catch {
    return null;
  }
}

/** Word-aware SVG text wrapper that avoids ugly mid-word truncation. */
export function wrapSvgText(text: string, maxCharsPerLine: number, maxLines = 2): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [""];
  if (clean.length <= maxCharsPerLine) return [clean];

  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
      continue;
    }
    if (lines.length === maxLines - 1) {
      const remaining = current ? `${current} ${words.slice(i).join(" ")}` : words.slice(i).join(" ");
      lines.push(
        remaining.length > maxCharsPerLine
          ? `${remaining.slice(0, Math.max(1, maxCharsPerLine - 1)).trimEnd()}…`
          : remaining,
      );
      return lines;
    }
    if (current) {
      lines.push(current);
      current = word.length > maxCharsPerLine ? `${word.slice(0, maxCharsPerLine - 1)}…` : word;
    } else {
      lines.push(`${word.slice(0, maxCharsPerLine - 1)}…`);
      current = "";
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

function nodeCardSize(node: MindmapNode, level: number): { width: number; height: number } {
  if (level === 0) {
    const lines = wrapSvgText(node.name, 26, 2);
    return { width: 296, height: lines.length > 1 ? 110 : 94 };
  }
  if (level === 1) {
    const lines = wrapSvgText(node.name, 24, 2);
    const hasAnn = Boolean(node.annotation);
    const height = 38 + lines.length * 18 + (hasAnn ? 20 : 0);
    return { width: 264, height: Math.max(66, height) };
  }
  const lines = wrapSvgText(node.name, 25, 2);
  const hasAnn = Boolean(node.annotation);
  const height = 26 + lines.length * 16 + (hasAnn ? 16 : 0);
  return { width: 224, height: Math.max(50, height) };
}

function countDescendants(node: MindmapNode): number {
  const subs = node.subbranches ?? [];
  return subs.reduce((sum, child) => sum + 1 + countDescendants(child), 0);
}

export function layoutMindmap(
  root: MindmapNode,
  radial = false,
  collapsed: Record<string, boolean> = {},
): MapPosition[] {
  const nodes: MapPosition[] = [];

  if (radial) {
    const leafCount = (node: MindmapNode, id: string): number =>
      collapsed[id] || !node.subbranches?.length
        ? 1
        : node.subbranches.reduce(
            (sum, child, i) => sum + leafCount(child, id === "root" ? `branch-${i}` : `${id}-${i}`),
            0,
          );

    const leaves = leafCount(root, "root");
    const mainCount = Math.max(1, (root.subbranches ?? []).length);
    // Keep Ring 1 tight around root (no giant empty void), stagger dense outer leaves for compact zero-overlap fit
    const r1 = Math.max(290, Math.min(410, mainCount * 56));
    const r2 = Math.max(r1 + 275, Math.min(860, (leaves * 82) / (2 * Math.PI)));
    const ringRadius = (level: number) => {
      if (level === 0) return 0;
      if (level === 1) return r1;
      if (level === 2) return r2;
      return r2 + (level - 2) * 265;
    };

    let leafOrder = 0;
    const walkRadial = (
      node: MindmapNode,
      id: string,
      level: number,
      start: number,
      span: number,
      color: string,
      path: string[],
      parent?: MapPosition,
    ) => {
      const center = start + span / 2;
      const angle = (center / leaves) * Math.PI * 2 - Math.PI / 2;
      const { width, height } = nodeCardSize(node, level);
      const isLeaf = collapsed[id] || !node.subbranches?.length;
      const stagger =
        level >= 2 && isLeaf && leaves > 16 ? (leafOrder++ % 2 === 0 ? -42 : 42) : 0;
      const r = ringRadius(level) + stagger;
      // Slight horizontal ellipse (1.18x / 0.92x) matches landscape card aspect ratio cleanly
      const x = level === 0 ? 0 : Math.cos(angle) * r * 1.18;
      const y = level === 0 ? 0 : Math.sin(angle) * r * 0.92;

      const position: MapPosition = {
        id,
        node,
        level,
        color: node.color || color,
        x,
        y,
        parentId: parent?.id,
        parentPos: parent ? { x: parent.x, y: parent.y } : undefined,
        order: level === 1 ? (node.order ?? Number(id.split("-").pop()) + 1) : undefined,
        width,
        height,
        descendantCount: countDescendants(node),
        path,
      };
      nodes.push(position);
      if (collapsed[id]) return;

      let offset = start;
      node.subbranches?.forEach((child, i) => {
        const childId = level === 0 ? `branch-${i}` : `${id}-${i}`;
        const count = leafCount(child, childId);
        walkRadial(
          child,
          childId,
          level + 1,
          offset,
          count,
          level === 0 ? MINDMAP_COLORS[i % MINDMAP_COLORS.length] : position.color,
          [...path, child.name],
          position,
        );
        offset += count;
      });
    };

    walkRadial(root, "root", 0, 0, leaves, "#0f766e", [root.name]);
    return nodes;
  }

  // Compact height-aware Horizontal Tree layout (tight sibling gaps, clean branch separation)
  const siblingGap = 14;
  const branchGroupGap = 28;
  const colGap = 325;

  const measureSubtreeHeight = (node: MindmapNode, id: string, level: number): number => {
    const { height } = nodeCardSize(node, level);
    const subs = collapsed[id] ? [] : (node.subbranches ?? []);
    if (!subs.length) return height;
    const gap = level === 0 ? branchGroupGap : siblingGap;
    const childrenHeight =
      subs.reduce(
        (sum, child, i) =>
          sum + measureSubtreeHeight(child, id === "root" ? `branch-${i}` : `${id}-${i}`, level + 1),
        0,
      ) +
      gap * (subs.length - 1);
    return Math.max(height, childrenHeight);
  };

  const totalHeight = measureSubtreeHeight(root, "root", 0);

  const walkTree = (
    node: MindmapNode,
    id: string,
    level: number,
    topY: number,
    slotHeight: number,
    color: string,
    path: string[],
    parent?: MapPosition,
  ) => {
    const { width, height } = nodeCardSize(node, level);
    const centerY = topY + slotHeight / 2;
    const position: MapPosition = {
      id,
      node,
      level,
      color: node.color || color,
      x: level * colGap,
      y: centerY,
      parentId: parent?.id,
      parentPos: parent ? { x: parent.x, y: parent.y } : undefined,
      order: level === 1 ? (node.order ?? Number(id.split("-").pop()) + 1) : undefined,
      width,
      height,
      descendantCount: countDescendants(node),
      path,
    };
    nodes.push(position);
    if (collapsed[id]) return;

    const subs = node.subbranches ?? [];
    if (!subs.length) return;
    const gap = level === 0 ? branchGroupGap : siblingGap;
    const childHeights = subs.map((child, i) =>
      measureSubtreeHeight(child, level === 0 ? `branch-${i}` : `${id}-${i}`, level + 1),
    );
    const groupHeight = childHeights.reduce((a, b) => a + b, 0) + gap * (subs.length - 1);
    let cursorY = centerY - groupHeight / 2;

    subs.forEach((child, i) => {
      const childId = level === 0 ? `branch-${i}` : `${id}-${i}`;
      const ch = childHeights[i];
      walkTree(
        child,
        childId,
        level + 1,
        cursorY,
        ch,
        level === 0 ? MINDMAP_COLORS[i % MINDMAP_COLORS.length] : position.color,
        [...path, child.name],
        position,
      );
      cursorY += ch + gap;
    });
  };

  walkTree(root, "root", 0, -totalHeight / 2, totalHeight, "#0f766e", [root.name]);
  return nodes;
}

export function mindmapBounds(nodes: MapPosition[]) {
  if (!nodes.length) return { x: -220, y: -180, width: 440, height: 360 };
  const minX = Math.min(...nodes.map((node) => node.x - node.width / 2)) - 90;
  const maxX = Math.max(...nodes.map((node) => node.x + node.width / 2)) + 90;
  const minY = Math.min(...nodes.map((node) => node.y - node.height / 2)) - 90;
  const maxY = Math.max(...nodes.map((node) => node.y + node.height / 2)) + 90;
  return {
    x: minX,
    y: minY,
    width: Math.max(440, maxX - minX),
    height: Math.max(360, maxY - minY),
  };
}

/** Collects all parent node IDs (excluding root) so canvases can Collapse All / Expand All cleanly. */
export function collectCollapsibleIds(root: MindmapNode): string[] {
  const ids: string[] = [];
  const walk = (node: MindmapNode, id: string, level: number) => {
    const subs = node.subbranches ?? [];
    if (level >= 1 && subs.length > 0) ids.push(id);
    subs.forEach((child, i) => {
      const childId = level === 0 ? `branch-${i}` : `${id}-${i}`;
      walk(child, childId, level + 1);
    });
  };
  walk(root, "root", 0);
  return ids;
}

/** Collects active lineage (ancestors + descendants) of a selected node for focus highlighting. */
export function collectLineageIds(nodes: MapPosition[], selectedId: string | null): Set<string> {
  if (!selectedId) return new Set();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const result = new Set<string>([selectedId]);

  let cursor = byId.get(selectedId);
  while (cursor?.parentId) {
    result.add(cursor.parentId);
    cursor = byId.get(cursor.parentId);
  }

  let added = true;
  while (added) {
    added = false;
    for (const node of nodes) {
      if (node.parentId && result.has(node.parentId) && !result.has(node.id)) {
        result.add(node.id);
        added = true;
      }
    }
  }
  return result;
}

export function mindmapMermaid(root: MindmapNode): string {
  const clean = (text: string) => text.replace(/[\r\n\[\]{}()"`]/g, " ").replace(/\s+/g, " ").trim();
  const lines = ["mindmap", `  root(("${clean(root.name)}"))`];
  const walk = (node: MindmapNode, depth: number) => {
    const label = clean(node.name);
    if (depth === 2) {
      lines.push(`${"  ".repeat(depth)}("${label}")`);
    } else {
      lines.push(`${"  ".repeat(depth)}["${label}"]`);
    }
    node.subbranches?.forEach((child) => walk(child, depth + 1));
  };
  root.subbranches?.forEach((child) => walk(child, 2));
  return lines.join("\n");
}

/** Generates a styled Mermaid flowchart LR diagram compatible with GitHub, Notion, Obsidian & Mermaid Live. */
export function mindmapFlowchartMermaid(root: MindmapNode): string {
  const clean = (text: string) => text.replace(/[\r\n\[\]{}()"`]/g, " ").replace(/\s+/g, " ").trim();
  const lines: string[] = ["flowchart LR", `  N0(["${clean(root.name)}"])`];
  const styles: string[] = ["  style N0 fill:#0f766e,stroke:#14b8a6,color:#ffffff,stroke-width:2px"];
  let counter = 0;

  const walk = (node: MindmapNode, parentRef: string, branchColor: string, level: number) => {
    counter += 1;
    const nodeRef = `N${counter}`;
    const label = clean(node.name);
    if (level === 1) {
      lines.push(`  ${parentRef} --> ${nodeRef}["${label}"]`);
      styles.push(`  style ${nodeRef} fill:${branchColor}18,stroke:${branchColor},stroke-width:2px`);
    } else {
      lines.push(`  ${parentRef} -.-> ${nodeRef}("${label}")`);
      styles.push(`  style ${nodeRef} stroke:${branchColor},stroke-width:1.5px`);
    }
    node.subbranches?.forEach((child) => walk(child, nodeRef, branchColor, level + 1));
  };

  (root.subbranches ?? []).forEach((branch, idx) => {
    const color = branch.color || MINDMAP_COLORS[idx % MINDMAP_COLORS.length];
    walk(branch, "N0", color, 1);
  });

  return [...lines, "", ...styles].join("\n");
}

/** Exports the tree as a clean indented Markdown outline with annotations. */
export function mindmapMarkdownOutline(root: MindmapNode): string {
  const lines: string[] = [`# ${root.name}`, ""];
  const walk = (node: MindmapNode, depth: number) => {
    if (depth === 1) {
      lines.push(`## ${node.name}`);
      if (node.annotation) lines.push(`> ${node.annotation}`);
      lines.push("");
    } else {
      const indent = "  ".repeat(depth - 2);
      const suffix = node.annotation ? ` — *${node.annotation}*` : "";
      lines.push(`${indent}- **${node.name}**${suffix}`);
    }
    (node.subbranches ?? []).forEach((child) => walk(child, depth + 1));
    if (depth === 1) lines.push("");
  };
  (root.subbranches ?? []).forEach((branch) => walk(branch, 1));
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Resolves CSS custom properties inside a cloned SVG so exported PNG/SVG renders crisply in any viewer. */
export function resolveSvgThemeForExport(
  svgElement: SVGSVGElement,
  width: number,
  height: number,
): {
  svgString: string;
  bgHex: string;
} {
  const styles = getComputedStyle(document.documentElement);
  const pick = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback;
  const isDark =
    document.documentElement.classList.contains("dark") ||
    document.documentElement.dataset.theme === "dark";

  const card = pick("--diagram-card", isDark ? "#28231c" : "#ffffff");
  const cardSub = pick("--diagram-card-sub", isDark ? "#211d17" : "#fbf9f5");
  const border = pick("--diagram-border", isDark ? "#4a4235" : "#dbd4c5");
  const ink = pick("--diagram-ink", isDark ? "#f4f1ea" : "#1d1a15");
  const inkSoft = pick("--diagram-ink-soft", isDark ? "#c0b7a8" : "#5a544a");
  const pillBg = pick("--diagram-pill-bg", isDark ? "#342e25" : "#f1ede4");
  const paperRgb = pick("--bg-paper", isDark ? "20 18 14" : "245 242 237");
  const bgHex = paperRgb.startsWith("#") ? paperRgb : `rgb(${paperRgb.split(/\s+/).join(", ")})`;

  const clone = svgElement.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(width));
  clone.setAttribute("height", String(height));
  clone.style.transform = "none";
  clone.removeAttribute("style");

  const raw = new XMLSerializer().serializeToString(clone);
  const resolved = raw
    .replace(/var\(--diagram-card\)/g, card)
    .replace(/var\(--diagram-card-sub\)/g, cardSub)
    .replace(/var\(--diagram-border\)/g, border)
    .replace(/var\(--diagram-ink\)/g, ink)
    .replace(/var\(--diagram-ink-soft\)/g, inkSoft)
    .replace(/var\(--diagram-pill-bg\)/g, pillBg);

  return { svgString: resolved, bgHex };
}
