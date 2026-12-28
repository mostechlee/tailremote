import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameMouse } from '../web/game-mouse.js';
import { inputSender } from '../web/input-sender.js';

function setup() {
  const doc = new EventTarget();
  doc.pointerLockElement = null;
  const events = [];
  const change = (element) => {
    doc.pointerLockElement = element;
    doc.dispatchEvent(new Event('pointerlockchange'));
  };
  const stage = {
    requests: 0,
    async requestPointerLock() {
      this.requests++;
      change(stage);
    },
  };
  doc.exitPointerLock = () => change(null);
  const mouse = createGameMouse({
    stage,
    doc,
    onCapture: () => events.push('capture'),
    onRelease: () => events.push('release'),
    onBrowserRelease: () => events.push('browser'),
  });
  return { doc, stage, mouse, events, pressEsc: () => change(null) };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('game sensitivity preserves the original deltas at 100% and never scales menu motion', async () => {
  const { mouse } = setup();
  assert.equal(mouse.sensitivity, 100);
  mouse.setArmed(true);
  await settle();
  assert.deepEqual(mouse.scaleMotion(2.5, -1.25), { dx: 2.5, dy: -1.25 });
  mouse.setSensitivity(125);
  assert.deepEqual(mouse.scaleMotion(12, -8), { dx: 15, dy: -10 });
  mouse.toggle();
  assert.deepEqual(mouse.scaleMotion(12, -8), { dx: 12, dy: -8 });
});

test('one-count game movements travel as far as a single large movement on both axes', () => {
  const { mouse } = setup();
  mouse.setArmed(true);
  for (const percent of [25, 67, 95, 99, 100, 101, 125, 200]) {
    mouse.setSensitivity(percent);
    let x = 0, y = 0;
    for (let i = 0; i < 100; i++) {
      const { dx, dy } = mouse.scaleMotion(1, -1);
      x += dx;
      y += dy;
    }
    assert.equal(x, percent);
    assert.equal(y, -percent);
    assert.deepEqual(mouse.scaleMotion(-100, 100), { dx: -x, dy: -y });
  }
});

test('fractional game motion cannot leak through a menu or a sensitivity change', async () => {
  const { mouse } = setup();
  mouse.setSensitivity(40);
  mouse.setArmed(true);
  await settle();
  mouse.scaleMotion(1, 1);
  mouse.toggle();
  mouse.toggle();
  await settle();
  assert.equal(mouse.locked, true);
  assert.deepEqual(mouse.scaleMotion(1, 1), { dx: 0, dy: 0 });
  mouse.setSensitivity(30);
  assert.deepEqual(mouse.scaleMotion(1, 1), { dx: 0, dy: 0 });
  assert.deepEqual(mouse.scaleMotion(1, 1), { dx: 1, dy: 1 });
});

test('game mouse remembers a valid sensitivity and ignores malformed values', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const saved = new Map();
  const storage = { getItem: (k) => saved.get(k), setItem: (k, v) => saved.set(k, v) };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  try {
    setup().mouse.setSensitivity('105');
    assert.equal(setup().mouse.sensitivity, 105);
    for (const bad of ['NaN', '-5', '24', '201', '96.5', '']) {
      saved.set('tailremote.gameMouseSensitivity', bad);
      assert.equal(setup().mouse.sensitivity, 100);
    }
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  }
});

test('game mouse captures when armed and releases when disarmed', async () => {
  const { mouse, events } = setup();
  assert.equal(mouse.wantsClick, false);
  mouse.setArmed(true);
  await settle();
  assert.equal(mouse.locked, true);
  mouse.setArmed(false);
  assert.equal(mouse.locked, false);
  assert.deepEqual(events, ['capture', 'release']);
});

test('game mouse follows the host cursor between gameplay and menus', async () => {
  const { mouse } = setup();
  mouse.setArmed(true);
  await settle();
  mouse.setHostCursor('default');
  assert.equal(mouse.locked, true, 'a visible cursor alone never releases capture');
  mouse.setHostCursor('none');
  mouse.setHostCursor('default');
  assert.equal(mouse.locked, false);
  assert.equal(mouse.wantsClick, false, 'menu clicks reach the host');
  mouse.setHostCursor('none');
  await settle();
  assert.equal(mouse.locked, true);
});

test('after Esc the mouse is only captured again by a click', async () => {
  const { mouse, stage, pressEsc } = setup();
  mouse.setArmed(true);
  await settle();
  mouse.setHostCursor('none');
  pressEsc();
  mouse.setHostCursor('default');
  mouse.setHostCursor('none');
  await settle();
  assert.equal(stage.requests, 1);
  assert.equal(mouse.wantsClick, true);
  mouse.capture();
  await settle();
  assert.equal(mouse.locked, true);
});

test('the release key toggles the capture and is not mistaken for a browser Esc', async () => {
  const { mouse, events, pressEsc } = setup();
  mouse.setArmed(true);
  await settle();
  mouse.setHostCursor('none');
  mouse.toggle();
  assert.deepEqual(events, ['capture', 'release']);
  mouse.setHostCursor('default');
  mouse.setHostCursor('none');
  await settle();
  assert.equal(mouse.locked, false);
  assert.equal(mouse.wantsClick, false, 'menu clicks reach the host');
  mouse.capture();
  await settle();
  assert.equal(mouse.locked, false);
  mouse.toggle();
  await settle();
  assert.equal(mouse.locked, true);
  pressEsc();
  assert.deepEqual(events, ['capture', 'release', 'capture', 'release', 'browser']);
});

test('the release key works in menus of games whose cursor is never reported hidden', async () => {
  const { mouse } = setup();
  mouse.setArmed(true);
  await settle();
  mouse.toggle();
  assert.equal(mouse.released, true);
  assert.equal(mouse.wantsClick, false);
  mouse.toggle();
  await settle();
  assert.equal(mouse.locked, true);
  assert.equal(mouse.released, false);
});

test('session reset frees the mouse', async () => {
  const { mouse } = setup();
  mouse.setArmed(true);
  await settle();
  mouse.setHostCursor('none');
  mouse.reset();
  assert.equal(mouse.locked, false);
  assert.equal(mouse.armed, true);
});

test('falls back when raw movement is unsupported', async () => {
  const { mouse, stage } = setup();
  const lock = stage.requestPointerLock;
  stage.requestPointerLock = async function (options) {
    if (options) throw Object.assign(new Error('x'), { name: 'NotSupportedError' });
    return lock.call(this);
  };
  mouse.setArmed(true);
  await settle();
  assert.equal(mouse.locked, true);
});

function channel(bufferedAmount = 0) {
  const frames = [];
  return {
    readyState: 'open',
    bufferedAmount,
    frames,
    send(data) {
      const bytes = data instanceof ArrayBuffer ? new Uint8Array(data.slice(0)) : data.slice();
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      frames.push(bytes[0] === 0x0b ? [bytes[0], view.getInt16(2, true), view.getInt16(4, true)] : [...bytes]);
    },
  };
}
const rel = (action, extra) => ({ type: 'pointer', relative: true, action, modifiers: 0, ...extra });

test('relative moves accumulate without loss under backpressure and flush before buttons', () => {
  const reliable = channel(64);
  const send = inputSender(reliable, channel());
  send(rel('move', { dx: 10.5, dy: -4 }));
  send(rel('move', { dx: 10.75, dy: -4 }));
  assert.deepEqual(reliable.frames, []);
  send(rel('down', { button: 2 }));
  send(rel('move', { dx: 0.75, dy: 0 }));
  send(rel('up', { button: 2 }));
  assert.deepEqual(reliable.frames, [[11, 21, -8], [10, 0, 2, 1], [11, 1, 0], [10, 0, 2, 0]]);
});

test('entering relative mode cancels absolute moves that would warp the cursor', async () => {
  const reliable = channel();
  const hover = channel();
  const send = inputSender(reliable, hover);
  send({ type: 'pointer', action: 'move', buttons: 0, x: 0.5, y: 0.5, modifiers: 0 });
  assert.equal(hover.frames.length, 1);
  send(rel('move', { dx: 0, dy: 0 }));
  send({ type: 'key', action: 'down', code: 'KeyW', modifiers: 0 });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(hover.frames.length, 1);
  assert.deepEqual(reliable.frames.map((frame) => frame[0]), [5]);
});
