import { expect, test, type Locator, type Page } from '@playwright/test';
import { animationsSettled, openStep, viewPlan } from './ui';

// Measurements on the plan, for someone with a tape measure: every wall's length, and where a door
// or window is on its wall (its distance to both corners), with the card saying which corner its
// position is measured from.

const DOOR = { id: 1, width: 3, position: 4, wall: 'bottom', hinge: 'left', type: 'swing-in' };

async function ready(page: Page) {
  await page.waitForSelector('html[data-planner-ready]');
  await page.waitForTimeout(700);
}

/** A 12 x 10 room (v3 storage, as the first boot reads it) with these doors, in this step. */
async function seed(page: Page, doors: object[] = [], mode: 'room' | 'furniture' = 'room') {
  await page.addInitScript(
    ({ doors, mode }) => {
      if (sessionStorage.getItem('seeded')) return;
      localStorage.clear();
      localStorage.setItem('room-sim-v3-dims', JSON.stringify({ width: 12, height: 10 }));
      localStorage.setItem('room-sim-v3-doors', JSON.stringify(doors));
      localStorage.setItem('room-sim-v3-windows', '[]');
      localStorage.setItem('room-sim-v3-items', '[]');
      localStorage.setItem('room-sim-v3-mode', mode);
      sessionStorage.setItem('seeded', '1');
    },
    { doors, mode },
  );
  await page.goto('/');
  await ready(page);
}

const rect = (w: number, h: number, x = 0, y = 0) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

/** Open a plan from a link (`#j=`). */
async function openPlan(page: Page, rooms: unknown[]) {
  const doc = { version: 4, name: 'Measured', unit: 'ft', items: [], rooms };
  await page.goto(`/#j=${Buffer.from(JSON.stringify(doc)).toString('base64url')}`);
  await ready(page);
}

const wallLengths = (page: Page) => page.getByTestId('wall-measure');
const distance = (page: Page, side: 'before' | 'after') =>
  page.getByTestId('opening-measure').and(page.locator(`[data-side="${side}"]`));
const box = async (l: Locator) => (await l.boundingBox())!;
const middle = (b: { x: number; y: number; width: number; height: number }) => ({
  x: b.x + b.width / 2,
  y: b.y + b.height / 2,
});

test('every wall of a single room shows its length outside it, and follows a new size', async ({
  page,
}) => {
  await seed(page, [], 'furniture');
  await viewPlan(page);
  await animationsSettled(page);
  await expect(wallLengths(page)).toHaveText(["12'", "10'", "12'", "10'"]);
  // Outside the walls, all four on screen at the fitted zoom, the side ones turned along their wall.
  const room = await box(page.getByTestId('room'));
  const [top, right, bottom, left] = await Promise.all(
    [0, 1, 2, 3].map(async (i) => middle(await box(wallLengths(page).nth(i)))),
  );
  expect(top!.y).toBeLessThan(room.y);
  expect(right!.x).toBeGreaterThan(room.x + room.width);
  expect(bottom!.y).toBeGreaterThan(room.y + room.height);
  expect(left!.x).toBeLessThan(room.x);
  for (let i = 0; i < 4; i++) await expect(wallLengths(page).nth(i)).toBeInViewport();
  const side = await box(wallLengths(page).nth(1));
  expect(side.height).toBeGreaterThan(side.width);

  await openStep(page, 'room');
  const width = page.getByLabel('Room width');
  await width.fill('14');
  await width.press('Enter');
  await expect(wallLengths(page)).toHaveText(["14'", "10'", "14'", "10'"]);
  await viewPlan(page);
  await animationsSettled(page);
  for (let i = 0; i < 4; i++) await expect(wallLengths(page).nth(i)).toBeInViewport();
});

test('a selected door shows its distance to both corners of its wall', async ({ page }) => {
  await seed(page, [DOOR]);
  await viewPlan(page);
  const handle = page.getByRole('button', { name: /^Door handle/ });
  await expect(handle).toHaveAccessibleName(
    /3' wide on the bottom wall, 4' from its left corner and 5' from its right corner\./,
  );
  await expect(page.getByTestId('opening-measure')).toHaveCount(0);

  await handle.focus(); // selects it, as a tap does
  await expect(distance(page, 'before')).toHaveText(`4'`);
  await expect(distance(page, 'after')).toHaveText(`5'`);
  // Along the bottom wall, inside the room: the left corner's on the left of the door, the right
  // corner's on its right.
  const room = await box(page.getByTestId('room'));
  const door = middle(await box(handle));
  const before = middle(await box(distance(page, 'before')));
  const after = middle(await box(distance(page, 'after')));
  expect(before.x).toBeLessThan(door.x);
  expect(after.x).toBeGreaterThan(door.x);
  for (const p of [before, after]) {
    expect(p.y).toBeGreaterThan(room.y + room.height * 0.8);
    expect(p.y).toBeLessThan(room.y + room.height);
  }

  // Sliding it along the wall updates both.
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(distance(page, 'before')).not.toHaveText(`4'`);
  const left = await distance(page, 'before').textContent();
  await expect(handle).toHaveAccessibleName(new RegExp(`${left} from its left corner`));

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('opening-measure')).toHaveCount(0);
});

test('the card says which corner a position is measured from; editing it shows both distances', async ({
  page,
}) => {
  await seed(page, [DOOR]);
  await openStep(page, 'room');
  const card = page.getByTestId('door-card');
  await expect(card.getByText('From left corner', { exact: true })).toBeVisible();
  await expect(card.getByText("to the door's near edge")).toBeVisible();
  await expect(card.getByTestId('other-corner')).toHaveText(`Right corner to the door: 5'`);
  const position = card.getByLabel('Door position, from the left corner');
  await expect(position).toHaveAccessibleDescription("to the door's near edge");

  await position.fill('2');
  await position.press('Enter');
  await expect(card.getByTestId('other-corner')).toHaveText(`Right corner to the door: 7'`);
  // The plan shows where it is now, also once the field is left.
  await expect(distance(page, 'before')).toHaveText(`2'`);
  await expect(distance(page, 'after')).toHaveText(`7'`);

  // On a side wall it is measured from the top corner.
  await card.getByRole('radio', { name: 'Left' }).click();
  await expect(card.getByText('From top corner', { exact: true })).toBeVisible();
  await expect(card.getByTestId('other-corner')).toContainText('Bottom corner to the door:');
  await expect(card.getByLabel('Door position, from the top corner')).toBeVisible();

  // A tap on the empty floor puts the measurements away.
  await viewPlan(page);
  await animationsSettled(page);
  const room = await box(page.getByTestId('room'));
  await page.mouse.click(room.x + room.width / 2, room.y + room.height / 2);
  await expect(page.getByTestId('opening-measure')).toHaveCount(0);
});

test('an L-shaped room shows every wall’s length', async ({ page }) => {
  const l = [
    { x: 0, y: 0 },
    { x: 9, y: 0 },
    { x: 9, y: 4 },
    { x: 14, y: 4 },
    { x: 14, y: 16 },
    { x: 0, y: 16 },
  ];
  await openPlan(page, [{ id: 'l', outline: l, openings: [] }]);
  await expect(wallLengths(page)).toHaveText(["9'", "4'", "5'", "12'", "14'", "16'"]);
  await expect(wallLengths(page).and(page.locator('[data-side="inside"]'))).toHaveCount(0);
});

test('two rooms label the walls they share inside each room', async ({ page }) => {
  // Kitchen 12 x 12 and Den 8 x 8 against its right wall.
  await openPlan(page, [
    { id: 'kitchen', name: 'Kitchen', outline: rect(12, 12), openings: [] },
    { id: 'den', name: 'Den', outline: rect(8, 8, 12, 0), openings: [] },
  ]);
  await expect(wallLengths(page)).toHaveCount(8);
  const sides = await wallLengths(page).evaluateAll((els) =>
    els.map(
      (e) =>
        `${e.getAttribute('data-room')}:${e.getAttribute('data-wall')}:${e.getAttribute('data-side')}`,
    ),
  );
  expect(sides).toEqual([
    'kitchen:0:outside',
    'kitchen:1:inside',
    'kitchen:2:outside',
    'kitchen:3:outside',
    'den:0:outside',
    'den:1:outside',
    'den:2:outside',
    'den:3:inside',
  ]);
});
