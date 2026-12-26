import { VirtualCursor } from './virtual-cursor';

describe('VirtualCursor', () => {
  it('starts at the centre and covers equal pixels in both directions', () => {
    const cursor = new VirtualCursor();
    expect([cursor.x, cursor.y]).toEqual([0.5, 0.5]);
    cursor.move({ x: 1, y: 0 }, 0.1, 1600, 800);
    cursor.move({ x: 0, y: 1 }, 0.1, 1600, 800);
    // Pushing the stick up moves the cursor up the screen.
    expect((cursor.x - 0.5) * 1600).toBeCloseTo((0.5 - cursor.y) * 800);
    expect(cursor.x).toBeGreaterThan(0.5);
  });

  it('moves far more slowly at half tilt, for picking a single cell', () => {
    const slow = new VirtualCursor();
    const fast = new VirtualCursor();
    slow.move({ x: 0.5, y: 0 }, 0.1, 1000, 1000);
    fast.move({ x: 1, y: 0 }, 0.1, 1000, 1000);
    expect(fast.x - 0.5).toBeCloseTo((slow.x - 0.5) * 4);
  });

  it('stays inside the view, ignores a hidden viewport and resets for a new scene', () => {
    const cursor = new VirtualCursor();
    cursor.move({ x: 1, y: -1 }, 10, 1000, 1000);
    expect([cursor.x, cursor.y]).toEqual([0.98, 0.98]);
    cursor.move({ x: -1, y: 0 }, 1, 0, 0);
    expect(cursor.x).toBe(0.98);
    cursor.cameraMode = true;
    cursor.reset();
    expect([cursor.x, cursor.y, cursor.cameraMode]).toEqual([0.5, 0.5, false]);
  });
});
