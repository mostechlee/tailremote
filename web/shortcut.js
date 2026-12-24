// A shortcut is { mods, code }: modifier bits as in modifierBits plus a physical key code.
import { modifierBits } from './input-soft-keyboard.js';

export const DEFAULT_RELEASE_KEY = { mods: 2, code: 'Escape' };

const eventMods = (event) =>
  (event.shiftKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.altKey ? 4 : 0) | (event.metaKey ? 8 : 0);

export function parseShortcut(text) {
  const match = /^(\d+):(\w+)$/.exec(text || '');
  const shortcut = match && { mods: Number(match[1]) & 15, code: match[2] };
  return shortcut && isUsableShortcut(shortcut) ? shortcut : null;
}
export const serializeShortcut = ({ mods, code }) => mods + ':' + code;

// Esc alone belongs to the game.
export const isUsableShortcut = ({ mods, code }) =>
  Boolean(code) && code !== 'Unidentified' && !(code === 'Escape' && !mods);

export function shortcutFromEvent(event) {
  return { mods: eventMods(event) & ~(modifierBits[event.code] || 0), code: event.code };
}

// Extra modifiers are fine: players often hold Shift or Ctrl while pressing it.
export function matchesShortcut(event, { mods, code }) {
  return event.code === code && (eventMods(event) & mods) === mods;
}

export function shortcutLabel({ mods, code }, apple = false) {
  const names = [
    mods & 2 && 'Ctrl',
    mods & 4 && (apple ? 'Option' : 'Alt'),
    mods & 1 && 'Shift',
    mods & 8 && (apple ? 'Cmd' : 'Win'),
    code === 'Escape' ? 'Esc' : code.replace(/^(Key|Digit)(?=.$)/, '').replace(/([a-z])([A-Z])/g, '$1 $2'),
  ];
  return names.filter(Boolean).join(' + ');
}

// Records the next key press. A modifier counts on its own only if released before another key.
// Resolves to null when cancelled with Esc or by losing focus.
export function recordShortcut(target = window) {
  let cancel;
  const promise = new Promise((resolve) => {
    let modifier = null;
    const finish = (value) => {
      target.removeEventListener('keydown', onKey, true);
      target.removeEventListener('keyup', onKey, true);
      target.removeEventListener('blur', cancel);
      resolve(value);
    };
    cancel = () => finish(null);
    function onKey(event) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type === 'keyup') {
        if (modifier?.code === event.code) finish(modifier);
        return;
      }
      if (event.repeat) return;
      const shortcut = shortcutFromEvent(event);
      if (modifierBits[event.code]) modifier = shortcut;
      else finish(isUsableShortcut(shortcut) ? shortcut : null);
    }
    target.addEventListener('keydown', onKey, true);
    target.addEventListener('keyup', onKey, true);
    target.addEventListener('blur', cancel);
  });
  return { promise, cancel: () => cancel() };
}
