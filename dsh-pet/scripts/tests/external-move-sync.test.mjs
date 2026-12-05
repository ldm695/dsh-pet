import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  DEFAULT_DEBOUNCE_MS,
  createExternalMoveTracker,
  attachExternalMoveWatcher,
} = require('../../runtime/electron-helper/main/external-move-sync.js');

test('external move tracker filters programmatic position within ±4px and catches sudden jumps', () => {
  const tracker = createExternalMoveTracker();
  tracker.markProgrammatic(1, { x: 200, y: 300, width: 240, height: 240 });

  // Within ±4px DIP rounding -> programmatic
  assert.equal(tracker.isProgrammatic(1, { x: 202, y: 297, width: 240, height: 240 }), true);

  // Even immediately after programmatic move, a large external jump is NOT swallowed
  assert.equal(tracker.isProgrammatic(1, { x: 640, y: 420, width: 240, height: 240 }), false);
});

test('attachExternalMoveWatcher listens to move events, debounces bursts, and respects guards', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tracker = createExternalMoveTracker();
  const win = new EventEmitter();
  let currentBounds = { x: 100, y: 100, width: 240, height: 240 };
  let ready = false;
  let suppressed = false;
  win.id = 7;
  win.isDestroyed = () => false;
  win.isMinimized = () => false;
  win.getContentBounds = () => ({ ...currentBounds });

  const received = [];
  const stop = attachExternalMoveWatcher({
    win,
    tracker,
    isReady: () => ready,
    isSuppressed: () => suppressed,
    onExternalMove: (bounds) => received.push(bounds),
  });

  // Before initial placement (ready=false) -> ignored
  currentBounds = { x: 300, y: 300, width: 240, height: 240 };
  win.emit('move');
  t.mock.timers.tick(DEFAULT_DEBOUNCE_MS + 20);
  assert.equal(received.length, 0);

  // Suppressed (e.g. topologyPending / menuExpanded / dragging) -> ignored
  ready = true;
  tracker.markProgrammatic(win.id, { x: 100, y: 100, width: 240, height: 240 });
  suppressed = true;
  currentBounds = { x: 420, y: 260, width: 240, height: 240 };
  win.emit('move');
  t.mock.timers.tick(DEFAULT_DEBOUNCE_MS + 20);
  assert.equal(received.length, 0);

  // External script moves window twice quickly -> debounced into single final update
  suppressed = false;
  currentBounds = { x: 500, y: 260, width: 240, height: 240 };
  win.emit('move');
  t.mock.timers.tick(20);
  currentBounds = { x: 720, y: 340, width: 240, height: 240 };
  win.emit('move');
  t.mock.timers.tick(DEFAULT_DEBOUNCE_MS + 20);

  assert.deepEqual(received, [{ x: 720, y: 340, width: 240, height: 240 }]);

  // Subsequent duplicate move at same location -> filtered as programmatic baseline
  win.emit('move');
  t.mock.timers.tick(DEFAULT_DEBOUNCE_MS + 20);
  assert.equal(received.length, 1);

  stop();
});
