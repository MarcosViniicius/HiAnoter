import type { MindmapNode } from "@/types";

export const MINDMAP_COLORS = ["#f97316", "#10b981", "#3b82f6", "#ef4444", "#8b5cf6", "#f59e0b", "#06b6d4"];

export interface MapPosition {
  id: string;
  x: number;
  y: number;
  node: MindmapNode;
  parentPos?: { x: number; y: number };
  color: string;
  order?: number;
  level: number;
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
      subbranches: Array.isArray(children) ? children.map((child) => visit(child, depth + 1)).filter((child): child is MindmapNode => child !== null) : [],
      color: typeof item.color === "string" && /^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(item.color) ? item.color : undefined,
      annotation: typeof item.annotation === "string" ? item.annotation : undefined,
      order: typeof item.order === "number" && Number.isFinite(item.order) ? item.order : undefined,
      icon: typeof item.icon === "string" ? item.icon : undefined,
    };
  };
  try {
    const value = typeof input === "string" ? JSON.parse(input.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "")) : input;
    return visit(value, 0);
  } catch { return null; }
}

export function layoutMindmap(root: MindmapNode, radial = false, collapsed: Record<string, boolean> = {}): MapPosition[] {
  const nodes: MapPosition[] = [];
  const leafCount = (node: MindmapNode, id: string): number => collapsed[id] || !node.subbranches?.length
    ? 1 : node.subbranches.reduce((sum, child, i) => sum + leafCount(child, id === "root" ? `branch-${i}` : `${id}-${i}`), 0);
  const leaves = leafCount(root, "root");
  const radiusStep = Math.max(330, leaves * 230 / (2 * Math.PI));
  const walk = (node: MindmapNode, id: string, level: number, start: number, span: number, color: string, parent?: MapPosition) => {
    const center = start + span / 2;
    const angle = center / leaves * Math.PI * 2 - Math.PI / 2;
    const position: MapPosition = {
      id, node, level, color: node.color || color,
      x: radial ? (level === 0 ? 0 : Math.cos(angle) * level * radiusStep) : level * 340,
      y: radial ? (level === 0 ? 0 : Math.sin(angle) * level * radiusStep) : (center - leaves / 2) * 100,
      parentPos: parent ? { x: parent.x, y: parent.y } : undefined,
      order: level === 1 ? node.order ?? Number(id.split("-").pop()) + 1 : undefined,
    };
    nodes.push(position);
    if (collapsed[id]) return;
    let offset = start;
    node.subbranches?.forEach((child, i) => {
      const childId = level === 0 ? `branch-${i}` : `${id}-${i}`;
      const count = leafCount(child, childId);
      walk(child, childId, level + 1, offset, count, level === 0 ? MINDMAP_COLORS[i % MINDMAP_COLORS.length] : position.color, position);
      offset += count;
    });
  };
  walk(root, "root", 0, 0, leaves, "#0f766e");
  return nodes;
}

export function mindmapBounds(nodes: MapPosition[]) {
  if (!nodes.length) return { x: -200, y: -175, width: 400, height: 350 };
  const minX = Math.min(...nodes.map((node) => node.x)) - 180;
  const maxX = Math.max(...nodes.map((node) => node.x)) + 180;
  const minY = Math.min(...nodes.map((node) => node.y)) - 130;
  const maxY = Math.max(...nodes.map((node) => node.y)) + 130;
  return { x: minX, y: minY, width: Math.max(400, maxX - minX), height: Math.max(350, maxY - minY) };
}

export function mindmapMermaid(root: MindmapNode): string {
  const clean = (text: string) => text.replace(/[\r\n\[\]{}()"`]/g, " ").trim();
  const lines = ["mindmap", `  root(("${clean(root.name)}"))`];
  const walk = (node: MindmapNode, depth: number) => {
    lines.push(`${"  ".repeat(depth)}["${clean(node.name)}"]`);
    node.subbranches?.forEach((child) => walk(child, depth + 1));
  };
  root.subbranches?.forEach((child) => walk(child, 2));
  return lines.join("\n");
}
