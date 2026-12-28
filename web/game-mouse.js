import { readStorage, writeStorage } from './api.js';

const SENSITIVITY_KEY = 'tailremote.gameMouseSensitivity';
export const MIN_SENSITIVITY = 25;
export const MAX_SENSITIVITY = 200;

function parseSensitivity(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= MIN_SENSITIVITY && n <= MAX_SENSITIVITY ? n : 100;
}

// Game mouse: Pointer Lock capture so 3D games keep receiving motion past the screen edge.
// Hosts that report a hidden cursor ('none') drive capture automatically once armed: capture while
// the game hides the cursor, hand back the normal cursor when a menu shows it.
export function createGameMouse({ stage, doc = document, onCapture, onRelease, onBrowserRelease, onChange }) {
  const supported = typeof stage.requestPointerLock === 'function';
  let sensitivity = parseSensitivity(readStorage('localStorage', SENSITIVITY_KEY));
  let remainderX = 0;
  let remainderY = 0;
  let armed = false;
  let locked = false;
  let pending = false;
  let hostCursor = 'default';
  let hostHidesCursor = false;
  let releasing = false;
  // Once the user releases the mouse, only a click captures it again.
  let needsClick = true;
  // Set by the release key: clicks go to the host until the key is pressed again.
  let released = false;

  const wantsCapture = () => armed && !released && (!hostHidesCursor || hostCursor === 'none');

  async function requestLock() {
    try {
      // Raw deltas: the host applies its own pointer acceleration.
      await stage.requestPointerLock({ unadjustedMovement: true });
    } catch (error) {
      if (error?.name !== 'NotSupportedError') throw error;
      await stage.requestPointerLock();
    }
  }
  function capture() {
    if (!supported || locked || pending || !wantsCapture()) return;
    pending = true;
    requestLock().catch(() => {}).finally(() => {
      pending = false;
      if (locked && !wantsCapture()) release();
    });
  }
  function release(byUser = false) {
    if (!locked) return;
    needsClick = byUser;
    releasing = true;
    doc.exitPointerLock();
  }
  doc.addEventListener('pointerlockchange', () => {
    const next = doc.pointerLockElement === stage;
    if (next === locked) return;
    if (next) {
      locked = true;
      remainderX = remainderY = 0;
      releasing = false;
      needsClick = true; // Stays true if the browser, not release(), ends the lock.
      onCapture?.();
      if (!wantsCapture()) release();
    } else {
      onRelease?.();
      locked = false;
      if (!releasing) onBrowserRelease?.();
    }
    onChange?.();
  });

  return {
    supported,
    get armed() { return armed; },
    get locked() { return locked; },
    get sensitivity() { return sensitivity; },
    setSensitivity(value) {
      sensitivity = parseSensitivity(value);
      remainderX = remainderY = 0;
      writeStorage('localStorage', SENSITIVITY_KEY, String(sensitivity));
    },
    scaleMotion(dx, dy) {
      if (!locked || sensitivity === 100) return { dx, dy };
      // Keep hundredths between events so slow, single-count motion isn't lost.
      const x = dx * sensitivity + remainderX;
      const y = dy * sensitivity + remainderY;
      const moveX = Math.round(x / 100);
      const moveY = Math.round(y / 100);
      remainderX = x - moveX * 100;
      remainderY = y - moveY * 100;
      return { dx: moveX, dy: moveY };
    },
    // True when a click on the stage should capture the mouse instead of reaching the host.
    get wantsClick() { return supported && !locked && wantsCapture(); },
    capture,
    get released() { return released; },
    // Release key: free the mouse, e.g. for a menu, or capture it again.
    toggle() {
      if (locked) {
        released = true;
        release(true);
      } else if (released) {
        released = false;
        needsClick = false;
        capture();
        onChange?.();
      }
    },
    setArmed(next) {
      armed = Boolean(next) && supported;
      released = false;
      hostHidesCursor = armed && hostCursor === 'none';
      if (armed) capture();
      else release();
      onChange?.();
    },
    setHostCursor(shape) {
      hostCursor = shape;
      if (!armed) return;
      if (shape === 'none') {
        hostHidesCursor = true;
        if (!needsClick) capture();
      } else if (hostHidesCursor) {
        release();
      }
    },
    // Session ended: free the mouse so the viewer UI stays usable.
    reset() {
      hostCursor = 'default';
      hostHidesCursor = false;
      released = false;
      release();
    },
  };
}
