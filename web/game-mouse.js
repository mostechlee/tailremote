import { readStorage, writeStorage } from './api.js';

export const MIN_SENSITIVITY = 25;
export const MAX_SENSITIVITY = 200;

function parseSensitivity(value) {
  const n = Number(value);
  return Number.isInteger(n) && n >= MIN_SENSITIVITY && n <= MAX_SENSITIVITY ? n : 100;
}

// Each mode keeps its own fractional motion, even if button state changes between events.
function createSensitivity(key, initial) {
  const saved = readStorage('localStorage', key);
  let percent = saved === null ? initial : parseSensitivity(saved);
  let remainderX = 0;
  let remainderY = 0;
  function clearMotion() {
    remainderX = remainderY = 0;
  }
  return {
    get percent() { return percent; },
    set(value) {
      percent = parseSensitivity(value);
      clearMotion();
      writeStorage('localStorage', key, String(percent));
    },
    clearMotion,
    scale(dx, dy) {
      if (percent === 100) return { dx, dy };
      // Keep hundredths between events so slow, single-count motion isn't lost.
      const x = dx * percent + remainderX;
      const y = dy * percent + remainderY;
      const moveX = Math.round(x / 100);
      const moveY = Math.round(y / 100);
      remainderX = x - moveX * 100;
      remainderY = y - moveY * 100;
      return { dx: moveX, dy: moveY };
    },
  };
}

// Game mouse: Pointer Lock capture so 3D games keep receiving motion past the screen edge.
// Hosts that report a hidden cursor ('none') drive capture automatically once armed: capture while
// the game hides the cursor, hand back the normal cursor when a menu shows it.
export function createGameMouse({ stage, doc = document, onCapture, onRelease, onBrowserRelease, onChange }) {
  const supported = typeof stage.requestPointerLock === 'function';
  const sensitivity = createSensitivity('tailremote.gameMouseSensitivity', 100);
  const rightSensitivity = createSensitivity('tailremote.gameMouseRightSensitivity', 95);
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
      sensitivity.clearMotion();
      rightSensitivity.clearMotion();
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
    sensitivity,
    rightSensitivity,
    scaleMotion(dx, dy, rightHeld = false) {
      if (!locked) return { dx, dy };
      return (rightHeld ? rightSensitivity : sensitivity).scale(dx, dy);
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
