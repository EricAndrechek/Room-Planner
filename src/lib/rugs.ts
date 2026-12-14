/**
 * The rug sizes Add Item offers as quick picks (its Rug option), in the plan's units: the common
 * sizes in feet for feet and inches (3' x 5' to 9' x 12'), the common metric ones for metres and
 * centimetres (80 x 150 cm to 250 x 350 cm). Short side first, as rugs are sold; the rug is laid
 * with its long side along the room's longer side (`addPiece`). Lengths are feet, as everywhere in
 * the app.
 */
import { FEET_PER_CM, feetToDisplay, feetToInputValue } from '../core/units';
import type { UnitSystem } from '../types';

export interface RugSize {
  /** The short side, feet. */
  width: number;
  /** The long side, feet. */
  depth: number;
}

const IN_FEET: readonly [number, number][] = [
  [3, 5],
  [4, 6],
  [5, 8],
  [6, 9],
  [8, 10],
  [9, 12],
];

const IN_CM: readonly [number, number][] = [
  [80, 150],
  [120, 170],
  [140, 200],
  [160, 230],
  [200, 290],
  [250, 350],
];

const isMetric = (u: UnitSystem) => u === 'm' || u === 'cm';

/** The quick picks for a plan shown in `unitSystem`. */
export const rugSizes = (unitSystem: UnitSystem): RugSize[] =>
  isMetric(unitSystem)
    ? IN_CM.map(([w, d]) => ({ width: w * FEET_PER_CM, depth: d * FEET_PER_CM }))
    : IN_FEET.map(([w, d]) => ({ width: w, depth: d }));

/** The size "Custom size" starts from (then typed into the rug's card): 5' x 8', or 160 x 230 cm. */
export const defaultRugSize = (unitSystem: UnitSystem): RugSize =>
  rugSizes(unitSystem)[isMetric(unitSystem) ? 3 : 2]!;

/** A quick pick as its button reads: "5' × 8'", "5 × 8 ft", "160 × 230 cm", "1.6 × 2.3 m". */
export const rugSizeText = (size: RugSize, unitSystem: UnitSystem): string =>
  unitSystem === 'ft-in'
    ? `${feetToDisplay(size.width, unitSystem)} × ${feetToDisplay(size.depth, unitSystem)}`
    : `${feetToInputValue(size.width, unitSystem)} × ${feetToInputValue(size.depth, unitSystem)} ${unitSystem}`;
