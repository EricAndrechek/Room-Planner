import { expect, test, type Page } from '@playwright/test';
import { storedPieces } from './storage';
import { animationsSettled, isNarrow, openStep, viewPlan } from './ui';

// Issue #69: in 35 of 36 replays people tapped the empty floor, or the background around the plan,
// to deselect, and nothing happened (only Escape deselected). A tap now deselects; a drag on the
// floor is still a pan and keeps the selection.

const CHAIR = {
  id: 2,
  label: 'Chair',
  width: 2,
  height: 2,
  x: 7,
  y: 5,
  rotation: 0,
  color: '#fdba74',
  visible: true,
};

async function seed(page: Page) {
  await page.addInitScript(
    (items) => {
      if (sessionStorage.getItem('seeded')) return;
      localStorage.clear();
      localStorage.setItem('room-sim-v3-dims', JSON.stringify({ width: 12, height: 12 }));
      localStorage.setItem('room-sim-v3-doors', '[]');
      localStorage.setItem('room-sim-v3-windows', '[]');
      localStorage.setItem('room-sim-v3-items', JSON.stringify(items));
      localStorage.setItem('room-sim-v3-mode', 'furniture');
      sessionStorage.setItem('seeded', '1');
    },
    [CHAIR],
  );
  await page.goto('/');
  await page.waitForSelector('html[data-planner-ready]');
  await page.waitForTimeout(700);
  await viewPlan(page);
  await animationsSettled(page);
  await page.waitForTimeout(300);
}

const chair = (page: Page) => page.getByRole('button', { name: /^Chair,/ });

/** The screen point of a floor point (feet), and what is there (its `data-ph`). */
async function floorPoint(page: Page, x: number, y: number) {
  return page.evaluate(
    ([fx, fy]) => {
      const o = document.querySelector('[data-floor-origin]')!.getBoundingClientRect();
      const room = document.querySelector('[data-testid="room"]') as HTMLElement;
      const zoom = room.getBoundingClientRect().width / room.offsetWidth;
      const p = { x: o.left + fx! * 40 * zoom, y: o.top + fy! * 40 * zoom };
      const ph = document.elementFromPoint(p.x, p.y)?.closest('[data-ph]')?.getAttribute('data-ph');
      return { ...p, ph };
    },
    [x, y],
  );
}

const press = (page: Page, p: { x: number; y: number }) =>
  isNarrow(page) ? page.touchscreen.tap(p.x, p.y) : page.mouse.click(p.x, p.y);

const select = async (page: Page) => {
  if (isNarrow(page)) await chair(page).tap();
  else await chair(page).click();
  await expect(chair(page)).toHaveAttribute('aria-pressed', 'true');
  // Phones: the sheet comes up for the piece; let the plan settle above it.
  await animationsSettled(page);
  await page.waitForTimeout(300);
};

test('a tap on empty floor deselects; a drag on the floor pans and keeps the selection', async ({
  page,
  browserName,
}) => {
  await seed(page);
  await select(page);
  // Empty floor: the left part of the room, away from the chair.
  const floor = await floorPoint(page, 2, 6);
  expect(floor.ph).toBe('room-floor');
  await press(page, floor);
  await expect(chair(page)).toHaveAttribute('aria-pressed', 'false');

  await select(page);
  const from = await floorPoint(page, 2, 6);
  expect(from.ph).toBe('room-floor');
  const room = page.getByTestId('room');
  const before = (await room.boundingBox())!;
  if (!isNarrow(page)) {
    // A mouse drag on the floor is not a tap (the plan pans with the wheel or a trackpad).
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, from.y + 40, { steps: 8 });
    await expect(chair(page)).toHaveAttribute('aria-pressed', 'true');
    await page.mouse.up();
  } else if (browserName === 'chromium') {
    // A finger dragged on the floor pans, and nothing is deselected on the way or at the end.
    // (Real touches through CDP: Chromium only.)
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, y: number) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(x), y: Math.round(y) }],
      });
    await touch('touchStart', from.x, from.y);
    for (let i = 1; i <= 10; i++) await touch('touchMove', from.x + i * 4, from.y + i * 3);
    await expect(chair(page)).toHaveAttribute('aria-pressed', 'true');
    await touch('touchEnd', from.x + 40, from.y + 30);
    const after = (await room.boundingBox())!;
    expect(Math.abs(after.x - before.x - 40)).toBeLessThan(6);
    expect(Math.abs(after.y - before.y - 30)).toBeLessThan(6);
  }
  await page.waitForTimeout(200);
  await expect(chair(page)).toHaveAttribute('aria-pressed', 'true');
});

test('a tap on the background around the plan deselects too, and leaves a text field', async ({
  page,
}) => {
  test.skip(isNarrow(page), 'the background beside the room shows on wide screens');
  await seed(page);
  await openStep(page, 'furniture');
  await select(page);
  // Typing a width, then tapping beside the room: the width is kept (as leaving the field does).
  const width = page.getByLabel('Width of Chair');
  await width.fill('3');
  const r = (await page.getByTestId('room').boundingBox())!;
  const beside = { x: r.x - 30, y: r.y + r.height / 2 };
  const ph = await page.evaluate(
    ({ x, y }) =>
      document.elementFromPoint(x, y)?.closest('[data-ph]')?.getAttribute('data-ph') ?? null,
    beside,
  );
  expect(ph).toBe('floor-background');
  await press(page, beside);
  await expect(chair(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(width).not.toBeFocused();
  await expect
    .poll(async () => (await storedPieces(page)).find((p) => p.label === 'Chair')?.width)
    .toBe(3);
});

test('Share & Save: a tap outside closes it; with a plan pasted to import, it stays open', async ({
  page,
}) => {
  await seed(page);
  const dialog = page.getByRole('dialog', { name: 'Share & Save Layout' });
  const outside = { x: 8, y: 8 };
  await page.getByRole('button', { name: 'Share / Save' }).click();
  await expect(dialog).toBeVisible();
  await animationsSettled(page);
  await press(page, outside);
  await expect(dialog).toHaveCount(0);
  // Only closed: the tap did not go on to press what was under it (the file browser button).
  await expect(page.getByRole('dialog', { name: 'My Floor Plans' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Share / Save' }).click();
  await page.getByPlaceholder('Paste your JSON config here...').fill('{"rooms"');
  await press(page, outside);
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Close modal').click();
  await expect(dialog).toHaveCount(0);
});
