import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameMouse } from '../web/game-mouse.js';
import { inputSender } from '../web/input-sender.js';
import { createJitterBufferController } from '../web/codec.js';

function setup(onMove) {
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
    onMove,
    onCapture: () => events.push('capture'),
    onRelease: () => events.push('release'),
    onBrowserRelease: () => events.push('browser'),
  });
  return { doc, stage, mouse, events, pressEsc: () => change(null) };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('early deltas replace coalesced mousemove only within a working capture', async () => {
  const moves = [];
  const { doc, mouse } = setup(e => moves.push([e.movementX, e.movementY]));
  const raw = (movementX, movementY, pointerType = 'mouse') =>
    doc.dispatchEvent(Object.assign(new Event('pointerrawupdate'), { pointerType, movementX, movementY }));
  const regular = (movementX, movementY) => mouse.mouseMove({ movementX, movementY });
  raw(5, 1);
  mouse.setArmed(true);
  await settle();
  raw(4, 4, 'pen');
  raw(0, 0);
  regular(1, 2);
  raw(-3, 4);
  raw(1, 5);
  regular(-2, 9);
  assert.deepEqual(moves, [[1, 2], [-3, 4], [1, 5]]);
  mouse.toggle();
  raw(30, 0);
  regular(30, 0);
  mouse.toggle();
  regular(3, -1);
  assert.deepEqual(moves, [[1, 2], [-3, 4], [1, 5], [3, -1]]);
});

test('game capture requests minimal video delay and restores the latest network target', async (t) => {
  let tick;
  t.mock.method(globalThis, 'setTimeout', (fn) => { tick = fn; return 0; });
  let rtt = 0.025;
  const pc = {
    connectionState: 'connected',
    getStats: async () => new Map([
      ['ice', { type: 'transport', selectedCandidatePairId: 'selected' }],
      ['selected', { type: 'candidate-pair', currentRoundTripTime: rtt }],
    ]),
  };
  const jb = createJitterBufferController(pc, () => true);
  const receiver = { jitterBufferTarget: null, playoutDelayHint: null };
  jb.setReceiver(receiver);
  jb.start();
  await tick();
  assert.equal(receiver.jitterBufferTarget, 30);
  jb.setGameMouseLocked(true);
  assert.deepEqual(receiver, { jitterBufferTarget: 0, playoutDelayHint: 0 });
  rtt = 0.09;
  await tick();
  assert.equal(receiver.jitterBufferTarget, 0);
  const next = { jitterBufferTarget: null, playoutDelayHint: null };
  jb.setReceiver(next);
  assert.equal(next.jitterBufferTarget, 0);
  jb.setGameMouseLocked(false);
  assert.deepEqual(next, { jitterBufferTarget: 50, playoutDelayHint: 0.05 });
  jb.stop();
});

test('lock before video track arrival resets to browser defaults on release', () => {
  const jb = createJitterBufferController({}, () => true);
  jb.setGameMouseLocked(true);
  const receiver = { jitterBufferTarget: null };
  jb.setReceiver(receiver);
  assert.equal(receiver.jitterBufferTarget, 0);
  jb.setGameMouseLocked(false);
  assert.equal(receiver.jitterBufferTarget, null);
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

test('draining the channel never schedules a timer for fractional motion alone', (t) => {
  t.mock.method(performance, 'now', () => 100);
  const schedule = t.mock.method(globalThis, 'setTimeout', () => 1);
  const reliable = channel();
  const send = inputSender(reliable);
  send(rel('move', { dx: 1.5, dy: -0.5 }));
  reliable.onbufferedamountlow();
  assert.equal(schedule.mock.callCount(), 0);
  send(rel('move', { dx: 0.5, dy: -0.5 }));
  assert.equal(schedule.mock.callCount(), 1);
  send(rel('down', { button: 0 }));
  assert.deepEqual(reliable.frames, [[11, 1, 0], [11, 1, -1], [10, 0, 0, 1]]);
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
