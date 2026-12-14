import { describe, expect, it } from 'vitest';
import { positionCorners, rectOutline } from './plans';

describe('positionCorners', () => {
  it('names a rectangle’s corners as the plan shows them', () => {
    const room = { outline: rectOutline(12, 10) };
    expect([0, 1, 2, 3].map((w) => positionCorners(room, w))).toEqual([
      { from: 'left', to: 'right' },
      { from: 'top', to: 'bottom' },
      { from: 'left', to: 'right' },
      { from: 'top', to: 'bottom' },
    ]);
  });

  it('names a slanted wall’s ends by the way it mostly runs', () => {
    // Clockwise: a top wall sloping down to the right, then a right wall, a bottom wall, and a
    // left wall leaning right as it climbs (its drawing starts at its left end, the bottom one).
    const room = {
      outline: [
        { x: 1, y: 0 },
        { x: 10, y: 1 },
        { x: 10, y: 10 },
        { x: 0, y: 10 },
      ],
    };
    expect(positionCorners(room, 0)).toEqual({ from: 'left', to: 'right' });
    expect(positionCorners(room, 3)).toEqual({ from: 'bottom', to: 'top' });
  });
});
