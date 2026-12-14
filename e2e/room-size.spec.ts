import { expect, test, type Page } from '@playwright/test';
import { isNarrow, openStep, sheetDetent, setDetent, viewPlan } from './ui';

// A room's name and size are where people press to change its size (dead clicks on the rooms
// list row, "Room 1  12' × 12' · 144 sq ft", and on the room labels on the plan): pressing them
// opens Room Setup on that room with its width field focused; on phones the sheet comes up.

const rect = (w: number, h: number, x = 0) => [
  { x, y: 0 },
  { x: x + w, y: 0 },
  { x: x + w, y: h },
  { x, y: h },
];
const link = (rooms: unknown[]) =>
  `/#j=${Buffer.from(JSON.stringify({ version: 4, name: 'Flat', unit: 'ft', rooms, items: [] })).toString('base64url')}`;
const ONE = [{ id: 'room-1', outline: rect(12, 12), openings: [] }];
const TWO = [
  { id: 'room-1', name: 'Kitchen', outline: rect(12, 12), openings: [] },
  { id: 'room-2', name: 'Den', outline: rect(10, 10, 12), openings: [] },
];

async function open(page: Page, rooms: unknown[]) {
  await page.goto(link(rooms));
  await page.waitForSelector('html[data-planner-ready]');
  await page.waitForTimeout(500);
}

const roomSetupOn = (page: Page) =>
  expect(page.getByRole('button', { name: /^1\. Room/ })).toHaveAttribute('aria-pressed', 'true');
const widthField = (page: Page) => page.locator('input[data-ph="room-width"]');

/** Screenshots for review, only when asked for (E2E_SHOTS=<dir>). */
const shot = async (page: Page, name: string) => {
  const dir = process.env.E2E_SHOTS;
  if (dir)
    await page.screenshot({ path: `${dir}/${name}-${isNarrow(page) ? 'phone' : 'desktop'}.png` });
};

test('the room row in the rooms list: pressing the room being edited goes to its size', async ({
  page,
}) => {
  await open(page, ONE);
  await openStep(page, 'furniture');
  await openStep(page, 'room');
  const row = page.getByTestId('room-row');
  await expect(row).toHaveAttribute('aria-pressed', 'true');
  await expect(row.locator('[data-ph="room-row-size"]')).toHaveText(`12' × 12' · 144 sq ft`);
  await row.locator('[data-ph="room-row-size"]').click();
  await expect(widthField(page)).toBeFocused();
  // Typing there changes the room.
  await widthField(page).fill('14');
  await widthField(page).press('Enter');
  await expect(row.locator('[data-ph="room-row-size"]')).toHaveText(`14' × 12' · 168 sq ft`);
  // From the keyboard: the row is a button that says what it does.
  await row.focus();
  await expect(row).toHaveAccessibleDescription('Press to edit its size.');
  await expect(row).toHaveAccessibleName(`Room 1 14' × 12' · 168 sq ft`);
  await page.keyboard.press('Enter');
  await expect(widthField(page)).toBeFocused();
});

test('after going to a size from the rooms list, Furniture does not keep Room Setup open, locked', async ({
  page,
}) => {
  // Replays 01a235ac, 01a2332b: the room row opened the size, then in Furniture the dimmed, locked
  // room fields stayed open below and people pressed them over and over.
  await open(page, ONE);
  await openStep(page, 'furniture');
  await openStep(page, 'room');
  await page.getByTestId('room-row').locator('[data-ph="room-row-size"]').click();
  await expect(widthField(page)).toBeFocused();
  await openStep(page, 'furniture');
  await expect(page.getByRole('button', { name: /^Room Setup/ })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await expect(widthField(page)).toHaveCount(0);
});

test('a room label on the plan opens that room in Room Setup, its width focused', async ({
  page,
}) => {
  await open(page, TWO);
  await openStep(page, 'furniture');
  await viewPlan(page);
  const labels = page.locator('[data-ph="room-size-label"]');
  await expect(labels).toHaveCount(2);
  const den = labels.filter({ hasText: 'Den' });
  await expect(den).toHaveAccessibleName(/^Den, 10' by 10'.*: edit its size$/);
  await den.click();
  await roomSetupOn(page);
  await expect(page.getByTestId('editing-room')).toHaveText('Den');
  await expect(widthField(page)).toBeFocused();
  if (isNarrow(page)) expect(await sheetDetent(page)).toBe('half');
  await expect(widthField(page)).toBeInViewport();
  await shot(page, 'room-label-size-editor');

  // In Room Setup the label is the room's drag handle: a tap on the room being edited edits its
  // size, a tap on another room picks it (as the rooms list does).
  if (isNarrow(page)) await setDetent(page, 'peek');
  await page.getByTestId('room-handle').filter({ hasText: 'Kitchen' }).click();
  await expect(page.getByTestId('editing-room')).toHaveText('Kitchen');
  await page.getByTestId('room-handle').filter({ hasText: 'Kitchen' }).click();
  await expect(widthField(page)).toBeFocused();
  if (isNarrow(page)) expect(await sheetDetent(page)).not.toBe('peek');
});

test('from the keyboard, a room label opens its size too', async ({ page }) => {
  await open(page, TWO);
  await openStep(page, 'furniture');
  await viewPlan(page);
  await page.locator('[data-ph="room-size-label"]', { hasText: 'Kitchen' }).focus();
  await page.keyboard.press('Enter');
  await roomSetupOn(page);
  await expect(page.getByTestId('editing-room')).toHaveText('Kitchen');
  await expect(widthField(page)).toBeFocused();
});

test('a small number in a centimetre field asks "did you mean meters?"', async ({ page }) => {
  await open(page, ONE);
  await openStep(page, 'room');
  await page.locator('#unit-system').selectOption('cm');
  if (isNarrow(page)) await setDetent(page, 'full');
  await widthField(page).fill('9.9');
  await widthField(page).press('Enter');
  await expect(page.getByText(/did you mean 9\.9 m/)).toBeVisible();
  const mean = page.getByRole('button', { name: '9.9 m = 990 cm' });
  await expect(mean).toBeVisible();
  await shot(page, 'cm-did-you-mean');
  await mean.click();
  await expect(widthField(page)).toHaveValue('990');
});
