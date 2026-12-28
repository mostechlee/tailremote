// Game mouse: Pointer Lock capture so 3D games keep receiving motion past the screen edge.
// Hosts that report a hidden cursor ('none') drive capture automatically once armed: capture while
// the game hides the cursor, hand back the normal cursor when a menu shows it.
export function createGameMouse({ stage, doc = document, onCapture, onRelease, onBrowserRelease, onChange, onMove }) {
  const supported = typeof stage.requestPointerLock === 'function';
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
  let usingRawMoves = false;

  // Start with mousemove on every capture. Some browsers expose pointerrawupdate
  // without producing usable deltas under Pointer Lock. Once it works, consume
  // only that stream: mousemove repeats the same motion later, often coalesced.
  function rawMove(event) {
    if (event.pointerType !== 'mouse' || !(event.movementX || event.movementY)) return;
    usingRawMoves = true;
    onMove(event);
  }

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
      usingRawMoves = false;
      if (onMove) doc.addEventListener('pointerrawupdate', rawMove, { passive: true });
      releasing = false;
      needsClick = true; // Stays true if the browser, not release(), ends the lock.
      onCapture?.();
      if (!wantsCapture()) release();
    } else {
      doc.removeEventListener('pointerrawupdate', rawMove);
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
    get released() { return released; },
    mouseMove(event) {
      if (locked && !usingRawMoves) onMove?.(event);
    },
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
