import { useLayoutEffect, useRef } from "react";

type Point = { x: number; y: number };
type View = Point & { zoom: number };
type Rect = Point & { width: number; height: number };
type OpeningFocus = { zoom: number; root: Rect; group: Rect };
const clampZoom = (zoom: number) => Math.max(0.05, Math.min(4, zoom));
const centered = (area: Rect, width: number, height: number, zoom: number, top: number): View => ({
  x: width / 2 - (area.x + area.width / 2) * zoom,
  y: top + height / 2 - (area.y + area.height / 2) * zoom,
  zoom,
});

/** Shared mouse, keyboard and touch navigation for the two SVG canvases. */
export function useCanvasViewport(width: number, height: number, fullscreen: boolean, openingFocus?: OpeningFocus) {
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const zoomLabelRef = useRef<HTMLOutputElement>(null);
  const fullMapRequested = useRef(false);
  const controls = useRef({ fit: () => {}, zoom: (_factor: number) => {} });

  useLayoutEffect(() => {
    const container = containerRef.current, svg = svgRef.current;
    if (!container || !svg) return;
    let view: View = { x: 0, y: 0, zoom: 1 };
    let frame = 0, autoFit = true;
    let size = { width: container.clientWidth, height: container.clientHeight };
    const toolbar = openingFocus ? container.parentElement?.querySelector<HTMLElement>("[data-map-toolbar]") : null;
    let mouse: { id: number; point: Point } | null = null;
    let gesture: { ids: string; point: Point; distance: number; view: View } | null = null;
    let pendingTouch: { ids: string; point: Point; distance: number; view: View } | null = null;
    let suppressClickUntil = 0;

    const paint = () => {
      frame = 0;
      svg.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
      if (zoomLabelRef.current) zoomLabelRef.current.textContent = `${Math.round(view.zoom * 100)}%`;
    };
    const update = (next: View) => {
      view = next;
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const local = (point: { clientX: number; clientY: number }): Point => {
      const rect = container.getBoundingClientRect();
      return { x: point.clientX - rect.left, y: point.clientY - rect.top };
    };
    const zoomAt = (zoom: number, point: Point) => {
      const nextZoom = clampZoom(zoom), ratio = nextZoom / view.zoom;
      autoFit = false;
      update({ zoom: nextZoom, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio });
    };
    const frameMap = () => {
      autoFit = true;
      const { clientWidth, clientHeight } = container;
      const zoom = clampZoom(Math.min(1, Math.max(1, clientWidth - 24) / width, Math.max(1, clientHeight - 96) / height));
      if (openingFocus && !fullscreen && !fullMapRequested.current && clientWidth < 640 && zoom < openingFocus.zoom) {
        const top = toolbar ? toolbar.offsetTop + toolbar.offsetHeight + 12 : 64;
        const visibleHeight = Math.max(1, clientHeight - top - 36);
        const { root, group } = openingFocus;
        const focusZoom = clampZoom(Math.min(openingFocus.zoom, (clientWidth - 24) / root.width, visibleHeight / root.height));
        const view = centered(group, clientWidth, visibleHeight, focusZoom, top);
        // Include the neighboring branch where space allows while keeping the root inside the canvas.
        update({
          x: Math.min(clientWidth - 12 - (root.x + root.width) * focusZoom, Math.max(12 - root.x * focusZoom, view.x)),
          y: Math.min(top + visibleHeight - (root.y + root.height) * focusZoom, Math.max(top - root.y * focusZoom, view.y)),
          zoom: focusZoom,
        });
        return;
      }
      update(centered({ x: 0, y: 0, width, height }, clientWidth, clientHeight - 96, zoom, 56));
    };
    const fit = () => {
      fullMapRequested.current = true;
      frameMap();
    };
    const stop = () => {
      const pointerId = mouse?.id;
      mouse = null;
      gesture = null;
      pendingTouch = null;
      container.dataset.interacting = "false";
      if (pointerId !== undefined && container.hasPointerCapture(pointerId)) container.releasePointerCapture(pointerId);
    };
    const wheel = (event: WheelEvent) => {
      if (!event.deltaY) return;
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? container.clientHeight : 1);
      const zoom = clampZoom(view.zoom * Math.exp(-Math.max(-200, Math.min(200, delta)) * 0.002));
      if (zoom === view.zoom && !event.ctrlKey) return;
      event.preventDefault();
      zoomAt(zoom, local(event));
    };
    const pointerDown = (event: PointerEvent) => {
      if (event.pointerType === "touch" || mouse || (event.button !== 0 && event.button !== 1)) return;
      if ((event.target as Element).closest("[data-collapse-btn]")) return;
      event.preventDefault();
      container.focus({ preventScroll: true });
      mouse = { id: event.pointerId, point: local(event) };
      container.dataset.interacting = "true";
      try { container.setPointerCapture(event.pointerId); } catch { /* Window listeners also finish drags outside the canvas. */ }
    };
    const pointerMove = (event: PointerEvent) => {
      if (!mouse || mouse.id !== event.pointerId) return;
      const point = local(event);
      autoFit = false;
      update({ ...view, x: view.x + point.x - mouse.point.x, y: view.y + point.y - mouse.point.y });
      mouse.point = point;
    };
    const pointerEnd = (event: PointerEvent) => { if (mouse?.id === event.pointerId) stop(); };

    const touchPoints = (event: TouchEvent) => Array.from(event.touches).filter(touch => container.contains(touch.target as Node));
    const sample = (touches: Touch[]) => {
      const a = local(touches[0]), b = touches[1] ? local(touches[1]) : a;
      return { ids: touches.slice(0, 2).map(touch => touch.identifier).join(","), point: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, distance: Math.hypot(b.x - a.x, b.y - a.y) };
    };
    const touchStart = (event: TouchEvent) => {
      const touches = touchPoints(event);
      // Embedded maps leave one-finger scrolling to the page. Fullscreen supports direct dragging.
      if (!touches.length || (touches.length === 1 && !fullscreen && !gesture)) return;
      if (touches.length === 1 && !gesture && (event.target as Element).closest("[data-collapse-btn]")) {
        pendingTouch = { ...sample(touches), view: { ...view } };
        return;
      }
      pendingTouch = null;
      event.preventDefault();
      gesture = { ...sample(touches), view: { ...view } };
      container.dataset.interacting = "true";
      if (touches.length > 1) suppressClickUntil = performance.now() + 500;
    };
    const touchMove = (event: TouchEvent) => {
      const touches = touchPoints(event);
      if (!touches.length || (!gesture && !pendingTouch && touches.length === 1 && !fullscreen)) return;
      const current = sample(touches);
      if (!gesture && pendingTouch) {
        if (Math.hypot(current.point.x - pendingTouch.point.x, current.point.y - pendingTouch.point.y) < 4) return;
        gesture = pendingTouch;
        pendingTouch = null;
        container.dataset.interacting = "true";
      }
      event.preventDefault();
      if (!gesture || current.ids !== gesture.ids) {
        gesture = { ...current, view: { ...view } };
        return;
      }
      autoFit = false;
      const zoom = clampZoom(gesture.view.zoom * (gesture.distance > 0 ? current.distance / gesture.distance : 1));
      const ratio = zoom / gesture.view.zoom;
      update({ zoom, x: current.point.x - (gesture.point.x - gesture.view.x) * ratio, y: current.point.y - (gesture.point.y - gesture.view.y) * ratio });
      suppressClickUntil = performance.now() + 500;
    };
    const touchEnd = (event: TouchEvent) => {
      pendingTouch = null;
      if (!gesture) return;
      const touches = touchPoints(event);
      if (event.type === "touchcancel" || !touches.length) stop();
      else gesture = { ...sample(touches), view: { ...view } };
    };
    const click = (event: MouseEvent) => {
      if (performance.now() < suppressClickUntil) { event.preventDefault(); event.stopImmediatePropagation(); }
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.target !== container || event.ctrlKey || event.metaKey || event.altKey) return;
      const directions: Record<string, Point> = { ArrowLeft: { x: 40, y: 0 }, ArrowRight: { x: -40, y: 0 }, ArrowUp: { x: 0, y: 40 }, ArrowDown: { x: 0, y: -40 } };
      if (event.key === "+" || event.key === "=") controls.current.zoom(1.2);
      else if (event.key === "-") controls.current.zoom(1 / 1.2);
      else if (event.key === "0" || event.key === "Home") fit();
      else if (directions[event.key]) {
        autoFit = false;
        update({ ...view, x: view.x + directions[event.key].x, y: view.y + directions[event.key].y });
      } else return;
      event.preventDefault();
    };
    const visibility = () => { if (document.hidden) stop(); };
    const observer = new ResizeObserver(() => {
      stop();
      const next = { width: container.clientWidth, height: container.clientHeight };
      if (autoFit) frameMap();
      else update({ ...view, x: view.x + (next.width - size.width) / 2, y: view.y + (next.height - size.height) / 2 });
      size = next;
    });
    controls.current = { fit, zoom: factor => zoomAt(view.zoom * factor, { x: container.clientWidth / 2, y: container.clientHeight / 2 }) };
    frameMap();
    paint();
    observer.observe(container);
    if (toolbar) observer.observe(toolbar);
    container.addEventListener("wheel", wheel, { passive: false });
    container.addEventListener("pointerdown", pointerDown);
    window.addEventListener("pointermove", pointerMove);
    window.addEventListener("pointerup", pointerEnd);
    window.addEventListener("pointercancel", pointerEnd);
    container.addEventListener("lostpointercapture", pointerEnd);
    container.addEventListener("touchstart", touchStart, { passive: false });
    container.addEventListener("touchmove", touchMove, { passive: false });
    container.addEventListener("touchend", touchEnd);
    container.addEventListener("touchcancel", touchEnd);
    container.addEventListener("click", click, true);
    container.addEventListener("keydown", keydown);
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      stop();
      cancelAnimationFrame(frame);
      observer.disconnect();
      container.removeEventListener("wheel", wheel);
      container.removeEventListener("pointerdown", pointerDown);
      window.removeEventListener("pointermove", pointerMove);
      window.removeEventListener("pointerup", pointerEnd);
      window.removeEventListener("pointercancel", pointerEnd);
      container.removeEventListener("lostpointercapture", pointerEnd);
      container.removeEventListener("touchstart", touchStart);
      container.removeEventListener("touchmove", touchMove);
      container.removeEventListener("touchend", touchEnd);
      container.removeEventListener("touchcancel", touchEnd);
      container.removeEventListener("click", click, true);
      container.removeEventListener("keydown", keydown);
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [width, height, fullscreen, openingFocus]);

  return { containerRef, svgRef, zoomLabelRef, fitView: () => controls.current.fit(), zoomBy: (factor: number) => controls.current.zoom(factor) };
}
