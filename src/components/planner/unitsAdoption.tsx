import { createContext, type ReactNode } from 'react';
import type { UnitSystem } from '../../types';
import { PopoverRootContext } from './PopoverRoot';

/**
 * Size boxes call this with the unit system of a size typed with its unit (`84"`: inches) that the
 * plan does not show. While the plan's units have not been chosen, the plan switches to them (and
 * says so, with Undo) and this returns true; otherwise false, and the box echoes the unit instead.
 * Null outside the planner.
 */
export const UnitsAdoptionContext = createContext<((to: UnitSystem) => boolean) | null>(null);

/** The planner's contexts: where popovers are portaled, and adopting the units a size was typed in. */
export function PlannerContexts({
  popoverRoot,
  adoptUnits,
  children,
}: {
  popoverRoot: HTMLElement | null;
  adoptUnits: (to: UnitSystem) => boolean;
  children: ReactNode;
}) {
  return (
    <PopoverRootContext value={popoverRoot}>
      <UnitsAdoptionContext value={adoptUnits}>{children}</UnitsAdoptionContext>
    </PopoverRootContext>
  );
}
