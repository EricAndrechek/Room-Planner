/**
 * Rugs: "will this rug fit?" (a phone user checking an 84" x 60" rug got "Blocks door" and
 * overlaps). Add Item's Rug option with its sizes, a rug under a bed and in a door's swing with no
 * warning, picking the bed or the rug by where you tap, the card's "Rug or mat", and the export.
 * Runs on every project (phones through the bottom sheet).
 */
import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import { workingPlan } from './storage';
import { animationsSettled, isNarrow, openStep, viewPlan } from './ui';

const square = (n: number) => [
  { x: 0, y: 0 },
  { x: n, y: 0 },
  { x: n, y: n },
  { x: 0, y: n },
];

/** A queen bed against the top wall of a 12' room. */
const BED = {
  id: 'item-1',
  label: 'Queen bed',
  color: '#93c5fd',
  width: 5,
  depth: 6.7,
  placement: { x: 6, y: 3.35, rotation: 0 },
};

/**
 * A 12' bedroom with the bed and a door on the left wall 4.5' to 7.5' from the top, swinging in: a
 * rug in the middle lies under the bed and in the door's swing.
 */
const BEDROOM_LINK =
  '/#j=' +
  Buffer.from(
    JSON.stringify({
      version: 4,
      name: 'Bedroom',
      unit: 'ft',
      rooms: [
        {
          id: 'room-1',
          outline: square(12),
          openings: [{ id: 'door-1', kind: 'door', wall: 3, offset: 4.5, width: 3 }],
        },
      ],
      items: [BED],
    }),
  ).toString('base64url');

/** A link to a 12' room with no doors holding `items`. */
const planLink = (items: object[]) =>
  '/#j=' +
  Buffer.from(
    JSON.stringify({
      version: 4,
      name: 'Bedroom',
      unit: 'ft',
      rooms: [{ id: 'room-1', outline: square(12), openings: [] }],
      items,
    }),
  ).toString('base64url');

async function open(page: Page, link: string) {
  await page.goto(link);
  await page.waitForSelector('html[data-planner-ready]');
  await page.waitForTimeout(700);
}

const piece = (page: Page, label: string) =>
  page.getByRole('button', { name: new RegExp(`^${label},`) });

async function openRugSizes(page: Page) {
  await openStep(page, 'furniture');
  await page.getByRole('button', { name: 'More items to add' }).click();
  const menu = page.getByTestId('add-item-menu');
  await menu.getByRole('button', { name: /^Rug/ }).click();
  return menu;
}

/** The size buttons and Custom size, as they read (the back arrow has no text). */
const sizeButtons = (page: Page) =>
  page.getByTestId('rug-sizes').getByRole('button').filter({ hasText: /\S/ });

const warningBadges = (page: Page) =>
  page.locator('[data-testid="warning-badge"], [data-testid="door-block-badge"]');

test('a 5’ × 8’ rug from Add Item lies under the bed and in the door swing: no warning', async ({
  page,
}) => {
  await open(page, BEDROOM_LINK);
  const menu = await openRugSizes(page);
  await expect(sizeButtons(page)).toHaveText([
    "3' × 5'",
    "4' × 6'",
    "5' × 8'",
    "6' × 9'",
    "8' × 10'",
    "9' × 12'",
    'Custom size…',
  ]);
  await menu.getByRole('button', { name: "5' × 8'" }).click();
  await expect(menu).toHaveCount(0);

  // In the middle of the room, its long side along the room: under the bed and in the door swing.
  const rug = piece(page, 'Rug');
  await expect(rug).toHaveAttribute('data-rug', 'true');
  await expect(rug).toHaveAccessibleName(/^Rug, 8' by 5', at 2', 3'6"/);
  await expect
    .poll(async () => (await workingPlan(page)).items.find((i) => i.label === 'Rug'))
    .toMatchObject({ rug: true, width: 8, depth: 5, placement: { x: 6, y: 6 } });
  const stored = (await workingPlan(page)).items.find((i) => i.label === 'Rug')!;
  await expect(warningBadges(page)).toHaveCount(0);

  // The same piece as furniture overlaps the bed and blocks the door; as a rug again, it does not.
  await openStep(page, 'furniture');
  const flag = page
    .locator(`[data-card-id="${stored.id}"]`)
    .getByRole('checkbox', { name: /Rug or mat/ });
  await expect(flag).toBeChecked();
  await flag.uncheck();
  await expect(page.getByTestId('door-block-badge')).toHaveCount(1);
  await expect(page.getByTestId('warning-badge')).toHaveCount(2);
  await flag.check();
  await expect(warningBadges(page)).toHaveCount(0);
});

test('the export draws the rug first, under the bed, and the PNG downloads', async ({ page }) => {
  const rug = {
    id: 'item-2',
    label: 'Rug',
    color: '#fcd34d',
    width: 8,
    depth: 5,
    rug: true,
    placement: { x: 6, y: 6, rotation: 0 },
  };
  await open(page, planLink([BED, rug]));
  await page.getByRole('button', { name: 'Export as image or PDF' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PNG' }).click();
  const png = fs.readFileSync((await (await download).path())!);
  expect(png.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  await page.evaluate(() => {
    window.print = () => {};
  });
  await page.getByRole('button', { name: /^Print/ }).click();
  const svg = page.locator('#print-plan svg');
  await expect(svg.locator('[data-role="item"]')).toHaveCount(2);
  expect(
    await svg
      .locator('[data-role="item"]')
      .evaluateAll((gs) =>
        gs.map((g) => [g.getAttribute('data-label'), g.getAttribute('data-rug')]),
      ),
  ).toEqual([
    ['Rug', 'true'],
    ['Queen bed', null],
  ]);
  await expect(svg.locator('[data-rug="true"] [stroke-dasharray]')).toHaveCount(1);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
});

test('a tap on the bed picks the bed; a tap on the rug beside it picks the rug', async ({
  page,
}) => {
  const rug = {
    id: 'item-2',
    label: 'Rug',
    color: '#fcd34d',
    width: 8,
    depth: 5,
    rug: true,
    placement: { x: 6, y: 6, rotation: 0 },
  };
  // The rug listed after the bed: it is still drawn under it.
  const link = planLink([BED, rug]);
  await open(page, link);
  await viewPlan(page);
  if (isNarrow(page)) await animationsSettled(page);
  const bed = piece(page, 'Queen bed');
  const rugPiece = piece(page, 'Rug');
  // The rug's bottom-left corner, where nothing stands on it.
  const r = (await rugPiece.boundingBox())!;
  await page.mouse.click(r.x + r.width * 0.06, r.y + r.height * 0.9);
  await expect(rugPiece).toHaveAttribute('aria-pressed', 'true');
  await expect(bed).toHaveAttribute('aria-pressed', 'false');
  // A tap on a phone brings up the piece's card: back to the plan, where it has settled.
  await viewPlan(page);
  await animationsSettled(page);
  // Where the bed stands on the rug (the middle of the bed's lower half): the bed, even with the
  // rug selected.
  const b = (await bed.boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height * 0.8);
  await expect(bed).toHaveAttribute('aria-pressed', 'true');
  await expect(rugPiece).toHaveAttribute('aria-pressed', 'false');
  await expect(warningBadges(page)).toHaveCount(0);
});

test('in a metric plan the rug sizes are in centimetres; Custom size opens its Width', async ({
  page,
}) => {
  await open(page, BEDROOM_LINK);
  await openStep(page, 'room');
  await page.locator('#unit-system').selectOption('cm');
  const menu = await openRugSizes(page);
  await expect(sizeButtons(page)).toHaveText([
    '80 × 150 cm',
    '120 × 170 cm',
    '140 × 200 cm',
    '160 × 230 cm',
    '200 × 290 cm',
    '250 × 350 cm',
    'Custom size…',
  ]);
  // Back goes to the list, with the focus on Rug.
  await menu.getByRole('button', { name: 'Back to the items' }).click();
  await expect(menu.getByRole('button', { name: /^Rug/ })).toBeFocused();
  await menu.getByRole('button', { name: /^Rug/ }).click();
  await menu.getByRole('button', { name: 'Custom size…' }).click();
  await expect
    .poll(async () => (await workingPlan(page)).items.some((i) => i.label === 'Rug'))
    .toBe(true);
  const stored = (await workingPlan(page)).items.find((i) => i.label === 'Rug')!;
  expect(stored.rug).toBe(true);
  expect(stored.width * 30.48).toBeCloseTo(230, 0);
  expect(stored.depth * 30.48).toBeCloseTo(160, 0);
  await expect(
    page.locator(`[data-card-id="${stored.id}"] input[data-ph="item-width"]`),
  ).toBeFocused();
});
