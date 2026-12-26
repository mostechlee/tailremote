import test from 'node:test';
import assert from 'node:assert/strict';
import { createGameMouse } from '../web/game-mouse.js';
import { installInput } from '../web/input.js';
import { inputSender } from '../web/input-sender.js';

function pointerLock() {
  const doc = new EventTarget();
  doc.pointerLockElement = null;
  const change = (element) => {
    doc.pointerLockElement = element;
    doc.dispatchEvent(new Event('pointerlockchange'));
  };
  const stage = Object.assign(new EventTarget(), {
    focus() {},
    requests: 0,
    async requestPointerLock() {
      this.requests++;
      change(stage);
    },
  });
  doc.exitPointerLock = () => change(null);
  return { doc, stage, pressEsc: () => change(null) };
}

function setup() {
  const { doc, stage, pressEsc } = pointerLock();
  const events = [];
  const mouse = createGameMouse({
    stage,
    doc,
    onCapture: () => events.push('capture'),
    onRelease: () => events.push('release'),
    onBrowserRelease: () => events.push('browser'),
  });
  return { doc, stage, mouse, events, pressEsc };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function keyboard(t) {
  const { doc, stage } = pointerLock();
  doc.getElementById = () => null;
  globalThis.document = doc;
  globalThis.window = new EventTarget();
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
  });
  const keys = [];
  const { gameMouse } = installInput({
    stage,
    zoom: {},
    softKeyboard: new EventTarget(),
    getHost: () => ({ platform: 'windows' }),
    send(event) {
      if (event.type === 'key') keys.push([event.action, event.code, event.repeat]);
    },
  });
  function key(type, code, repeat = false) {
    const event = Object.assign(new Event(type, { cancelable: true }), { code, repeat });
    stage.dispatchEvent(event);
    assert.ok(event.defaultPrevented);
  }
  return { gameMouse, stage, keys, key };
}

test('holding F during gameplay sends one down and one up even if a menu opens', (t) => {
  const { gameMouse, keys, key } = keyboard(t);
  gameMouse.setArmed(true);
  gameMouse.setHostCursor('none');
  key('keydown', 'KeyW');
  key('keydown', 'KeyF');
  key('keydown', 'KeyF', true);
  key('keydown', 'KeyF'); // A duplicate without the repeat flag.
  key('keyup', 'KeyW');
  gameMouse.setHostCursor('default');
  assert.equal(gameMouse.locked, false);
  key('keydown', 'KeyF', true);
  assert.deepEqual(keys, [['down', 'KeyW', false], ['down', 'KeyF', false], ['up', 'KeyW', false]]);
  key('keyup', 'KeyF');
  assert.deepEqual(keys.slice(3), [['up', 'KeyF', false]]);

  // A fresh press in the menu still supports normal text entry.
  key('keydown', 'KeyF');
  key('keydown', 'KeyF', true);
  key('keyup', 'KeyF');
  assert.deepEqual(keys.slice(4), [['down', 'KeyF', false], ['down', 'KeyF', true], ['up', 'KeyF', false]]);
});

test('losing focus releases a game key once and a new press can start another hold', (t) => {
  const { gameMouse, stage, keys, key } = keyboard(t);
  gameMouse.setArmed(true);
  key('keydown', 'KeyF');
  stage.dispatchEvent(new Event('blur'));
  key('keydown', 'KeyF', true);
  key('keyup', 'KeyF');
  key('keydown', 'KeyF');
  key('keyup', 'KeyF');
  const press = [['down', 'KeyF', false], ['up', 'KeyF', false]];
  assert.deepEqual(keys, [...press, ...press]);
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
      frames.push(bytes[0] === 0x09 ? [9, view.getInt16(2, true), view.getInt16(4, true)] : [...bytes]);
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
  assert.deepEqual(reliable.frames, [[9, 21, -8], [10, 0, 2, 1], [9, 1, 0], [10, 0, 2, 0]]);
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
