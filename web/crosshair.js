// Center crosshair drawn by the viewer over the remote picture while the game mouse is captured.
export const MAX_THICKNESS = 10;
export const DEFAULT_CROSSHAIR = { on: false, thickness: 2 };

export function parseCrosshair(raw) {
  const match = /^([01]):(\d{1,2})$/.exec(raw || '');
  if (!match) return { ...DEFAULT_CROSSHAIR };
  return { on: match[1] === '1', thickness: Math.max(1, Math.min(MAX_THICKNESS, Number(match[2]))) };
}

export const serializeCrosshair = ({ on, thickness }) => (on ? '1' : '0') + ':' + thickness;

// Same parity as the thickness, so the bars cross exactly in the middle.
export const crosshairSize = (thickness) => 18 + 3 * thickness;

export function styleCrosshair(element, thickness) {
  element.style.setProperty('--size', crosshairSize(thickness) + 'px');
  element.style.setProperty('--thickness', thickness + 'px');
}

export function installCrosshair({ element, stage, video, zoom, get, isActive }) {
  function refresh() {
    const { on, thickness } = get();
    const { frame } = zoom;
    element.hidden = !on || !frame || !isActive();
    if (element.hidden) return;
    const size = crosshairSize(thickness);
    const dpr = window.devicePixelRatio || 1;
    const snap = (value) => Math.round(value * dpr) / dpr;
    const origin = element.offsetParent?.getBoundingClientRect() || { left: 0, top: 0 };
    styleCrosshair(element, thickness);
    element.style.left = snap(frame.left - origin.left + (frame.width - size) / 2) + 'px';
    element.style.top = snap(frame.top - origin.top + (frame.height - size) / 2) + 'px';
  }
  // Created after the zoom's own observer, so the frame is already up to date here.
  const observer = new ResizeObserver(refresh);
  observer.observe(stage);
  observer.observe(video);
  stage.addEventListener('scroll', refresh, { passive: true });
  return refresh;
}
