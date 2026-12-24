import test from 'node:test';
import assert from 'node:assert/strict';
import { matchesShortcut, parseShortcut, recordShortcut, serializeShortcut, shortcutLabel } from '../web/shortcut.js';

const key = (type, code, mods = {}) => Object.assign(new Event(type, { cancelable: true }), { code, repeat: false, ...mods });

test('shortcuts round-trip through storage and reject Esc alone or garbage', () => {
  const shortcut = { mods: 6, code: 'KeyG' };
  assert.deepEqual(parseShortcut(serializeShortcut(shortcut)), shortcut);
  for (const bad of [null, '', '0:Escape', 'x', '2:']) assert.equal(parseShortcut(bad), null);
});

test('shortcuts match with extra modifiers held but not with missing ones', () => {
  const shortcut = { mods: 2, code: 'Escape' };
  assert.equal(matchesShortcut({ code: 'Escape', ctrlKey: true, shiftKey: true }, shortcut), true);
  assert.equal(matchesShortcut({ code: 'Escape' }, shortcut), false);
  assert.equal(matchesShortcut({ code: 'ControlRight', ctrlKey: true }, { mods: 0, code: 'ControlRight' }), true);
});

test('shortcut labels', () => {
  assert.equal(shortcutLabel({ mods: 2, code: 'Escape' }), 'Ctrl + Esc');
  assert.equal(shortcutLabel({ mods: 12, code: 'KeyG' }, true), 'Option + Cmd + G');
  assert.equal(shortcutLabel({ mods: 0, code: 'ControlRight' }), 'Control Right');
  assert.equal(shortcutLabel({ mods: 0, code: 'F8' }), 'F8');
});

test('recording captures combinations, lone modifiers, and cancels on Esc', async () => {
  const run = async (...events) => {
    const target = new EventTarget();
    const { promise } = recordShortcut(target);
    for (const event of events) target.dispatchEvent(event);
    return promise;
  };
  assert.deepEqual(await run(key('keydown', 'ControlLeft', { ctrlKey: true }), key('keydown', 'KeyG', { ctrlKey: true })), { mods: 2, code: 'KeyG' });
  assert.deepEqual(await run(key('keydown', 'AltRight', { altKey: true }), key('keyup', 'AltRight')), { mods: 0, code: 'AltRight' });
  assert.equal(await run(key('keydown', 'Escape')), null);
});
