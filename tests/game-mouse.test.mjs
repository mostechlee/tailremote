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
  assert.equal(mouse.sensitivity.percent, 100);
  mouse.setArmed(true);
  await settle();
  assert.deepEqual(mouse.scaleMotion(2.5, -1.25), { dx: 2.5, dy: -1.25 });
  mouse.sensitivity.set(125);
  assert.deepEqual(mouse.scaleMotion(12, -8), { dx: 15, dy: -10 });
  mouse.toggle();
  assert.deepEqual(mouse.scaleMotion(12, -8), { dx: 12, dy: -8 });
});

test('only captured right-button motion uses the separate sensitivity', async () => {
  const { mouse } = setup();
  mouse.setArmed(true);
  await settle();
  assert.deepEqual(mouse.scaleMotion(100, -200, true), { dx: 100, dy: -200 });
  assert.deepEqual(mouse.scaleMotion(100, -200, false), { dx: 100, dy: -200 });
  mouse.sensitivity.set(110);
  mouse.rightSensitivity.set(90);
  assert.deepEqual(mouse.scaleMotion(100, -200, true), { dx: 90, dy: -180 });
  assert.deepEqual(mouse.scaleMotion(100, -200, false), { dx: 110, dy: -220 });
  mouse.toggle();
  assert.deepEqual(mouse.scaleMotion(100, -200, true), { dx: 100, dy: -200 });
});

test('alternating right-button and normal motion retains separate fractional counts', () => {
  const { mouse } = setup();
  mouse.setArmed(true);
  mouse.sensitivity.set(83);
  mouse.rightSensitivity.set(95);
  let normal = 0, held = 0;
  for (let i = 0; i < 100; i++) {
    held += mouse.scaleMotion(-1, 0, true).dx;
    normal += mouse.scaleMotion(1, 0, false).dx;
  }
  assert.equal(held, -95);
  assert.equal(normal, 83);
});

test('one-count game movements travel as far as a single large movement on both axes', () => {
  const { mouse } = setup();
  mouse.setArmed(true);
  for (const percent of [25, 67, 95, 99, 100, 101, 125, 200]) {
    mouse.sensitivity.set(percent);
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
  mouse.sensitivity.set(40);
  mouse.setArmed(true);
  await settle();
  mouse.scaleMotion(1, 1);
  mouse.toggle();
  mouse.toggle();
  await settle();
  assert.equal(mouse.locked, true);
  assert.deepEqual(mouse.scaleMotion(1, 1), { dx: 0, dy: 0 });
  mouse.sensitivity.set(30);
  assert.deepEqual(mouse.scaleMotion(1, 1), { dx: 0, dy: 0 });
  assert.deepEqual(mouse.scaleMotion(1, 1), { dx: 1, dy: 1 });
});

test('game mouse remembers a valid sensitivity and ignores malformed values', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const saved = new Map();
  const storage = { getItem: (k) => saved.get(k), setItem: (k, v) => saved.set(k, v) };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  try {
    setup().mouse.sensitivity.set('105');
    setup().mouse.rightSensitivity.set('91');
    assert.equal(setup().mouse.sensitivity.percent, 105);
    assert.equal(setup().mouse.rightSensitivity.percent, 91);
    setup().mouse.rightSensitivity.set(100);
    assert.equal(setup().mouse.rightSensitivity.percent, 100);
    assert.equal(setup().mouse.sensitivity.percent, 105);
    for (const bad of ['NaN', '-5', '24', '201', '96.5', '']) {
      saved.set('tailremote.gameMouseSensitivity', bad);
      assert.equal(setup().mouse.sensitivity.percent, 100);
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

test('WASD releases bypass backed-up camera turns without dropping movement or reordering clicks', () => {
  const input = channel();
  const hover = channel();
  const game = channel(64);
  const send = inputSender(input, hover, game);
  send(rel('down', { button: 2 }));
  for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) {
    send({ type: 'key', action: 'down', code });
    for (let i = 0; i < 50; i++) send(rel('move', { dx: 1, dy: -2, buttons: 2 }));
    send({ type: 'key', action: 'up', code });
    const [down, up] = input.frames.slice(-2);
    assert.equal(down[0], 5);
    assert.equal(up[0], 6);
    assert.equal(String.fromCharCode(...up.slice(4)), code);
    assert.deepEqual(game.frames, [[10, 0, 2, 1]]);
  }
  game.bufferedAmount = 0;
  game.onbufferedamountlow();
  send({ type: 'wheel', relative: true, dx: 0, dy: 25 });
  send(rel('up', { button: 2 }));
  assert.deepEqual(game.frames.map(f => f[0]), [10, 11, 4, 10]);
  assert.deepEqual(game.frames[1], [11, 200, -400]);
  assert.deepEqual(game.frames[3], [10, 0, 2, 0]);
  assert.equal(hover.frames.length, 0);
  assert.equal(input.frames.length, 8);
});

test('a late game channel never splits a click, and menu clicks stay on the primary stream', () => {
  const input = channel();
  const game = channel();
  game.readyState = 'connecting';
  const send = inputSender(input, channel(), game);
  send(rel('move', { dx: 0, dy: 0 }));
  send(rel('down', { button: 2 }));
  game.readyState = 'open';
  send(rel('move', { dx: 15, dy: 3, buttons: 2 }));
  send(rel('up', { button: 2 }));
  assert.equal(send.usesGameChannel(), false);
  assert.deepEqual(input.frames, [[10, 0, 2, 1], [11, 15, 3], [10, 0, 2, 0]]);
  send(rel('move', { dx: 0, dy: 0 }));
  send(rel('down', { button: 0 }));
  send(rel('up', { button: 0 }));
  assert.equal(send.usesGameChannel(), true);
  assert.deepEqual(game.frames, [[10, 0, 0, 1], [10, 0, 0, 0]]);
  send({ type: 'pointer', action: 'down', button: 0, x: 0.5, y: 0.5 });
  assert.equal(input.frames.at(-1)[0], 2);
});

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
