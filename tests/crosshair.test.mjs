import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_THICKNESS, crosshairSize, parseCrosshair, serializeCrosshair } from '../web/crosshair.js';

test('crosshair settings round-trip and reject or clamp bad values', () => {
  const setting = { on: true, thickness: 5 };
  assert.deepEqual(parseCrosshair(serializeCrosshair(setting)), setting);
  for (const raw of [null, '', 'x', '1:', '2:3', '1:-1']) {
    assert.deepEqual(parseCrosshair(raw), { on: false, thickness: 2 });
  }
  assert.equal(parseCrosshair('1:0').thickness, 1);
  assert.equal(parseCrosshair('1:99').thickness, MAX_THICKNESS);
});

test('crosshair bars can always be centered on whole pixels', () => {
  for (let thickness = 1; thickness <= MAX_THICKNESS; thickness++) {
    assert.equal((crosshairSize(thickness) - thickness) % 2, 0);
  }
});
