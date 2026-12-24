// Game mouse: Pointer Lock capture so 3D games keep receiving motion past the screen edge.
// Hosts that report a hidden cursor ('none') drive capture automatically once armed: capture while
// the game hides the cursor, hand back the normal cursor when a menu shows it.
export function createGameMouse({ stage, doc = document, onCapture, onRelease, onBrowserRelease, onChange }) {
  const supported = typeof stage.requestPointerLock === 'function';
  let armed = false;
  let locked = false;
  let pending = false;
  let hostCursor = 'default';
  let hostHidesCursor = false;
  let releasing = false;
  // Once the user releases the mouse, only a click captures it again.
  let needsClick = true;

  const wantsCapture = () => armed && (!hostHidesCursor || hostCursor === 'none');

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
    // True when a click on the stage should capture the mouse instead of reaching the host.
    get wantsClick() { return supported && !locked && wantsCapture(); },
    capture,
    releaseByUser: () => release(true),
    setArmed(next) {
      armed = Boolean(next) && supported;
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
      release();
    },
  };
}
