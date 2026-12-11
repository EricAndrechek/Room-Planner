import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { storedPieces } from './storage';
import { animationsSettled, isNarrow, openStep, showEditor, viewPlan } from './ui';

// "Blocks door" and "Outside room" confused people after a resize or a turn (replays 01a218a4,
// 01a2147c): each badge now explains itself in one sentence and offers the fix in place, as one
// undo step.

const DOOR = { id: 1, width: 3, position: 4, wall: 'bottom', hinge: 'left', type: 'swing-in' };
/** In the 3 ft swing of the door (up to 2.4 ft from the wall). */
const CHAIR = {
  id: 2,
  label: 'Chair',
  width: 1,
  height: 1,
  x: 5,
  y: 9.6,
  rotation: 0,
  color: '#fdba74',
  visible: true,
};
/** Half out of the right wall. */
const SHELF = { ...CHAIR, id: 3, label: 'Shelf', x: 11.5, y: 3, width: 1, height: 2 };

async function seed(
  page: Page,
  items: object[],
  { dims = { width: 12, height: 12 }, doors = [DOOR] }: { dims?: object; doors?: object[] } = {},
) {
  await page.addInitScript(
    ({ dims, doors, items }) => {
      if (sessionStorage.getItem('seeded')) return;
      localStorage.clear();
      localStorage.setItem('room-sim-v3-dims', JSON.stringify(dims));
      localStorage.setItem('room-sim-v3-doors', JSON.stringify(doors));
      localStorage.setItem('room-sim-v3-windows', '[]');
      localStorage.setItem('room-sim-v3-items', JSON.stringify(items));
      localStorage.setItem('room-sim-v3-mode', 'furniture');
      sessionStorage.setItem('seeded', '1');
    },
    { dims, doors, items },
  );
  await page.goto('/');
  await page.waitForSelector('html[data-planner-ready]');
  await page.waitForTimeout(700);
  await viewPlan(page);
  if (isNarrow(page)) {
    // The sheet has come down and the plan re-fitted to the larger view: a re-fit after a badge
    // is pressed would pan away the explanation it had brought into view (slower CI runners).
    await animationsSettled(page);
    await page.waitForTimeout(300);
  }
}

const popover = (page: Page) => page.getByTestId('warning-popover');
const notice = (page: Page) => page.getByTestId('app-notice');
const piece = async (page: Page, label: string) =>
  (await storedPieces(page)).find((p) => p.label === label)!;

test('"Blocks door": the badge explains it, and "Move it out of the way" fixes it (undoable)', async ({
  page,
}) => {
  await seed(page, [CHAIR]);
  const badge = page.getByTestId('door-block-badge');
  await expect(badge).toHaveText('Blocks door');
  await expect(badge).toHaveAttribute('aria-expanded', 'false');
  const before = await piece(page, 'Chair');
  await badge.click();
  await expect(popover(page)).toBeVisible();
  await expect(popover(page)).toContainText("This piece is in the door's swing path.");
  await expect(badge).toHaveAttribute('aria-expanded', 'true');
  const fix = popover(page).getByRole('button', { name: 'Move it out of the way' });
  await expect(fix).toBeFocused();
  // The popover is on screen, whole.
  const vp = page.viewportSize()!;
  const pb = (await popover(page).boundingBox())!;
  expect(pb.x).toBeGreaterThanOrEqual(0);
  expect(pb.x + pb.width).toBeLessThanOrEqual(vp.width);
  // Judged on final colours, not mid fade-in.
  await animationsSettled(page);
  const axe = await new AxeBuilder({ page })
    .include('[data-testid="warning-popover"]')
    .include('[data-testid="piece-badges"]')
    .analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual(
    [],
  );

  await fix.click();
  await expect(popover(page)).toHaveCount(0);
  await expect(page.getByTestId('door-block-badge')).toHaveCount(0);
  await expect(notice(page)).toContainText('Chair moved out of the way.');
  const after = await piece(page, 'Chair');
  expect(after.rotation).toBe(before.rotation);
  expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(4);

  // One undo puts it back (in the door's way again).
  await notice(page).getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('door-block-badge')).toHaveText('Blocks door');
  expect(await piece(page, 'Chair')).toEqual(before);
});

test('"Outside room": the badge says so, and "Move inside" brings it in', async ({ page }) => {
  await seed(page, [SHELF]);
  const badge = page.getByTestId('warning-badge');
  await badge.click();
  await expect(popover(page)).toContainText('This piece is partly outside the room.');
  await popover(page).getByRole('button', { name: 'Move inside' }).click();
  await expect(page.getByTestId('warning-badge')).toHaveCount(0);
  const shelf = await piece(page, 'Shelf');
  expect(shelf.x + shelf.width).toBeLessThanOrEqual(12 + 1e-6);
  await expect(notice(page)).toContainText('Shelf moved inside the room.');
});

test('keyboard: the badge is a button; Escape closes and focus goes back to it', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'keyboard');
  await seed(page, [CHAIR]);
  const badge = page.getByTestId('door-block-badge');
  await expect(badge).toHaveAccessibleName(/^Chair: Blocks door\. What does this mean\?$/);
  await badge.focus();
  await page.keyboard.press('Enter');
  await expect(popover(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popover(page)).toHaveCount(0);
  await expect(badge).toBeFocused();
  // Nothing moved.
  expect((await piece(page, 'Chair')).y).toBeCloseTo(9.6, 4);
});

test('the furniture card offers the same fix on its warning row', async ({ page }) => {
  await seed(page, [SHELF]);
  await openStep(page, 'furniture');
  await showEditor(page);
  await page.getByRole('button', { name: 'Move inside: Shelf' }).click();
  await expect.poll(async () => (await piece(page, 'Shelf')).x).toBeCloseTo(11, 4);
});

test('phone: tapping a badge shows the explanation above the sheet, and the fix works', async ({
  page,
}) => {
  test.skip(!isNarrow(page), 'phone layout');
  await seed(page, [CHAIR]);
  await page.getByTestId('door-block-badge').tap();
  await expect(popover(page)).toBeVisible();
  await page.waitForTimeout(300);
  const pb = (await popover(page).boundingBox())!;
  const sheet = (await page.getByTestId('sidebar').boundingBox())!;
  const vp = page.viewportSize()!;
  expect(pb.y + pb.height).toBeLessThanOrEqual(sheet.y + 1);
  expect(pb.x).toBeGreaterThanOrEqual(0);
  expect(pb.x + pb.width).toBeLessThanOrEqual(vp.width);
  await popover(page).getByRole('button', { name: 'Move it out of the way' }).tap();
  await expect(page.getByTestId('door-block-badge')).toHaveCount(0);
});

// Usage, 2026-11-28 to 12-11: "Move inside" failed 42 of 99 times, always on a piece bigger than
// its room. Such a piece now says by how much, and offers what works instead.

/** 6 ft wide, 9'6" long: too long for a room 8 ft long, but it fits turned. */
const BED = { ...CHAIR, id: 4, label: 'Bed', x: 3, y: 0, width: 6, height: 9.5 };
/** 13 x 13: too big for a 12 x 8 room either way. */
const RUG = { ...CHAIR, id: 5, label: 'Rug', x: 0, y: 0, width: 13, height: 13 };
const SMALL_ROOM = { dims: { width: 12, height: 8 }, doors: [] };

test('a piece too long for its room says by how much, and "Turn it 90°" fits it (undoable)', async ({
  page,
}) => {
  await seed(page, [BED], SMALL_ROOM);
  const before = await piece(page, 'Bed');
  await page.getByTestId('warning-badge').click();
  await expect(popover(page)).toContainText('This piece is partly outside the room.');
  await expect(popover(page).getByTestId('too-big')).toHaveText(`It is 1'6" longer than the room.`);
  // No button that cannot work.
  await expect(popover(page).getByRole('button', { name: 'Move inside' })).toHaveCount(0);
  const turn = popover(page).getByRole('button', { name: 'Turn it 90°' });
  await expect(turn).toBeFocused();
  await turn.click();
  await expect(page.getByTestId('warning-badge')).toHaveCount(0);
  await expect(notice(page)).toContainText('Bed turned 90° to fit the room.');
  await expect.poll(async () => (await piece(page, 'Bed')).rotation).toBe(90);

  await notice(page).getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('warning-badge')).toHaveCount(1);
  await expect.poll(() => piece(page, 'Bed')).toEqual(before);
});

test('a piece too big either way: "Change its size" opens its card at the size that is too big', async ({
  page,
}) => {
  await seed(page, [RUG], SMALL_ROOM);
  await page.getByTestId('warning-badge').click();
  await expect(popover(page).getByTestId('too-big')).toHaveText(
    `It is 1' wider and 5' longer than the room.`,
  );
  await expect(popover(page).getByRole('button', { name: 'Turn it 90°' })).toHaveCount(0);
  await popover(page).getByRole('button', { name: 'Change its size' }).click();
  await expect(popover(page)).toHaveCount(0);
  // 5 ft too long against 1 ft too wide: its depth.
  await expect(page.getByLabel('Depth of Rug')).toBeFocused();
  // The card says the same, and offers the same.
  const card = page.getByTestId('furniture-card');
  await expect(card.getByTestId('card-too-big')).toHaveText(
    `It is 1' wider and 5' longer than the room.`,
  );
  await expect(card.getByRole('button', { name: 'Change its size: Rug' })).toBeVisible();
});

// Usage: 11 of 25 overlap fixes were undone; the piece whose badge was pressed moved, when it was
// often the other one that should have. Now both are offered.

const SOFA = { ...CHAIR, id: 6, label: 'Sofa', x: 3, y: 3, width: 6, height: 3 };
const STOOL = { ...CHAIR, id: 7, label: 'Stool', x: 5, y: 4, width: 2, height: 2 };

test('an overlap offers "Move this one" and "Move the other one"; the other one moves', async ({
  page,
}) => {
  await seed(page, [SOFA, STOOL]);
  const stool = await piece(page, 'Stool');
  const sofa = await piece(page, 'Sofa');
  await page.getByRole('button', { name: /^Stool: Overlapping/ }).click();
  await expect(popover(page)).toContainText('This piece overlaps another piece.');
  await expect(popover(page).getByRole('button', { name: 'Move this one' })).toBeFocused();
  await popover(page).getByRole('button', { name: 'Move the other one (Sofa)' }).click();
  await expect(popover(page)).toHaveCount(0);
  await expect(page.getByTestId('warning-badge')).toHaveCount(0);
  await expect(notice(page)).toContainText('Sofa moved out of the way.');
  await expect
    .poll(
      async () =>
        (await piece(page, 'Sofa')).x !== sofa.x || (await piece(page, 'Sofa')).y !== sofa.y,
    )
    .toBe(true);
  expect(await piece(page, 'Stool')).toEqual(stool);
  expect((await piece(page, 'Sofa')).rotation).toBe(sofa.rotation);
});
