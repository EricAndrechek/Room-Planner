import { expect, test, type Locator, type Page } from '@playwright/test';
import { storedDims, storedPieces, storedUi } from './storage';
import { animationsSettled, isNarrow, openStep, showEditor } from './ui';

// Measuring a room with a tape on a phone (a person checking whether an 84" x 60" rug fits typed
// `84"`, `84 inches` and bare numbers; the boxes appended to the old value, read bare numbers as
// feet, jumped back to the old value while asking, and said nothing about the inches): going into
// a size box selects it, Return goes on to the next one, what was typed stays while a question or
// an error shows, a bare room size is read as inches first, a unit typed is echoed, and a plan
// whose units nobody chose takes the unit typed (with Undo).

async function ready(page: Page) {
  await page.waitForSelector('html[data-planner-ready]');
  await page.waitForTimeout(700);
}

/** A returning visitor (their units count as chosen), in room setup. */
const returning = (page: Page) =>
  page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('room-sim-v3-mode', 'room-setup');
    localStorage.setItem('dims', JSON.stringify({ width: 12, height: 12 }));
  });

/** Record analytics captures (the PostHog SDK stays off under automation). */
const recordEvents = (page: Page) =>
  page.addInitScript(() => {
    const events: [string, Record<string, unknown> | undefined][] = [];
    (window as unknown as { __events: typeof events }).__events = events;
    (window as unknown as { posthog: unknown }).posthog = {
      __SV: 1,
      capture: (name: string, props?: Record<string, unknown>) => events.push([name, props]),
    };
  });
const events = (page: Page, name: string) =>
  page.evaluate(
    (n) =>
      (window as unknown as { __events: [string, Record<string, unknown>][] }).__events
        .filter(([e]) => e === n)
        .map(([, p]) => p),
    name,
  );

/** [selectionStart, selectionEnd, value length] of a text field. */
const selection = (field: Locator) =>
  field.evaluate((el: HTMLInputElement) => [
    el.selectionStart ?? -1,
    el.selectionEnd ?? -1,
    el.value.length,
  ]);
const allSelected = async (field: Locator) => {
  const [start, end, length] = await selection(field);
  return start === 0 && end === length && length > 0;
};

/** A tap on phones, a click elsewhere: how people go into a field. */
const press = (page: Page, field: Locator, opts?: { position: { x: number; y: number } }) =>
  isNarrow(page) ? field.tap(opts) : field.click(opts);

const width = (page: Page) => page.getByLabel('Room width');
const length = (page: Page) => page.getByLabel('Room length');
const prompt = (page: Page) => page.getByTestId('dimension-confirm');
/** The "Now measuring in …" notice (other notices, e.g. pieces left outside a smaller room, may show). */
const adopted = (page: Page) => page.locator('[data-notice="units-adopted"]');

async function roomStep(page: Page) {
  await openStep(page, 'room');
  await width(page).scrollIntoViewIfNeeded();
  await animationsSettled(page);
}

test('going into a size box selects its value, so typing replaces it (no 12\'132")', async ({
  page,
}) => {
  await returning(page);
  await page.goto('/');
  await ready(page);
  await roomStep(page);
  const w = width(page);
  await press(page, w);
  await expect(w).toBeFocused();
  await expect.poll(() => selection(w)).toEqual([0, 3, 3]);
  await page.keyboard.type(`11'`);
  await expect(w).toHaveValue(`11'`);
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await storedDims(page)).width).toBe(11);

  // Going into it again selects it again.
  await w.blur();
  await press(page, w);
  await expect.poll(() => allSelected(w)).toBe(true);
  if (!isNarrow(page)) {
    // A click while in it places the caret, as usual. (A tap on a selection is the phone's own.)
    await press(page, w, { position: { x: 6, y: 8 } });
    await expect
      .poll(async () => {
        const [start, end] = await selection(w);
        return start === end;
      })
      .toBe(true);
    // From the keyboard too.
    await w.blur();
    await w.focus();
    await page.keyboard.press('Tab');
    await expect(length(page)).toBeFocused();
    await expect.poll(() => allSelected(length(page))).toBe(true);
  }
});

test('Return goes on from width to length, then is Done; a piece goes width -> depth', async ({
  page,
}) => {
  await returning(page);
  await page.goto('/');
  await ready(page);
  await roomStep(page);
  await expect(width(page)).toHaveAttribute('enterkeyhint', 'next');
  await expect(length(page)).toHaveAttribute('enterkeyhint', 'done');

  await press(page, width(page));
  await page.keyboard.type(`11'`);
  await page.keyboard.press('Enter');
  // Used, and on to the length, selected for typing over.
  await expect(length(page)).toBeFocused();
  await expect.poll(() => allSelected(length(page))).toBe(true);
  await expect(width(page)).toHaveValue(`11'`);
  await page.keyboard.type(`9'6"`);
  await page.keyboard.press('Enter');
  await expect(length(page)).not.toBeFocused();
  await expect.poll(() => storedDims(page)).toEqual({ width: 11, height: 9.5 });

  // Return with nothing typed goes on too, and changes nothing.
  await press(page, width(page));
  await page.keyboard.press('Enter');
  await expect(length(page)).toBeFocused();
  expect(await storedDims(page)).toEqual({ width: 11, height: 9.5 });

  // A piece: width -> depth.
  await openStep(page, 'furniture');
  await page.getByRole('button', { name: 'Add Item', exact: true }).click();
  await showEditor(page);
  const pieceWidth = page.getByLabel('Width of New Item');
  const pieceDepth = page.getByLabel('Depth of New Item');
  await pieceWidth.scrollIntoViewIfNeeded();
  await expect(pieceWidth).toHaveAttribute('enterkeyhint', 'next');
  await expect(pieceDepth).toHaveAttribute('enterkeyhint', 'done');
  await press(page, pieceWidth);
  await page.keyboard.type(`7'`);
  await page.keyboard.press('Enter');
  await expect(pieceDepth).toBeFocused();
  // Selected a frame after the focus (useSelectOnFocus): a person never types sooner.
  await expect.poll(() => allSelected(pieceDepth)).toBe(true);
  await page.keyboard.type(`5'`);
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => {
      const rug = (await storedPieces(page)).find((p) => p.label === 'New Item');
      return rug && [rug.width, rug.height];
    })
    .toEqual([7, 5]);
});

test('a bare room size asks with inches first; the box keeps what was typed; Cancel puts it back', async ({
  page,
}) => {
  await returning(page);
  await page.goto('/');
  await ready(page);
  await roomStep(page);
  await press(page, width(page));
  await page.keyboard.type('132');
  await page.keyboard.press('Enter');
  await expect(prompt(page)).toContainText(
    `Width: That's a 132 ft room — did you mean 132 in or 13'2"?`,
  );
  const buttons = prompt(page).getByRole('button');
  await expect(buttons).toHaveText([`132 in = 11'`, `13'2"`, 'Keep 132 ft', 'Cancel']);
  // The inches reading is the main choice (and has focus); keeping 132 ft is not.
  await expect(buttons.first()).toBeFocused();
  await expect(buttons.first()).toHaveClass(/bg-indigo-600/);
  await expect(prompt(page).getByRole('button', { name: 'Keep 132 ft' })).not.toHaveClass(
    /bg-indigo-600/,
  );
  // The box keeps what was typed while it asks, and nothing is used yet.
  await expect(width(page)).toHaveValue('132');
  expect((await storedDims(page)).width).toBe(12);
  await page.waitForTimeout(400);
  await expect(width(page)).toHaveValue('132');

  // Cancel puts the old value back.
  await prompt(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(prompt(page)).toHaveCount(0);
  await expect(width(page)).toHaveValue(`12'`);

  // 114 (9'6" in inches) for the length: Use the inches reading.
  await press(page, length(page));
  await page.keyboard.type('114');
  await page.keyboard.press('Enter');
  await prompt(page).getByRole('button', { name: `114 in = 9'6"` }).click();
  await expect(length(page)).toHaveValue(`9'6"`);
  await expect.poll(async () => (await storedDims(page)).height).toBe(9.5);

  // An error keeps what was typed too, with Cancel.
  await press(page, width(page));
  await page.keyboard.type('700');
  await page.keyboard.press('Enter');
  await expect(width(page)).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('alert').filter({ hasText: 'Max' })).toHaveText(
    `Width: Max 500' (that's 700 ft)`,
  );
  await expect(width(page)).toHaveValue('700');
  await expect(width(page)).toBeFocused();
  await width(page).blur();
  await expect(width(page)).toHaveValue('700');
  await page.getByTestId('dimension-cancel').click();
  await expect(width(page)).toHaveValue(`12'`);
  await expect(width(page)).not.toHaveAttribute('aria-invalid');
  expect((await storedDims(page)).width).toBe(12);
});

test('decimal feet: a bare 132 for a room offers 132 in = 11 ft first, never Keep first', async ({
  page,
}) => {
  await returning(page);
  await page.goto('/');
  await ready(page);
  await roomStep(page);
  await page.locator('#unit-system').selectOption('ft');
  await press(page, width(page));
  await page.keyboard.type('132');
  await page.keyboard.press('Enter');
  const buttons = prompt(page).getByRole('button');
  await expect(buttons).toHaveText([`132 in = 11 ft`, `13'2" = 13.17 ft`, 'Keep 132 ft', 'Cancel']);
  await expect(buttons.first()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(width(page)).toHaveValue('11');
  await expect.poll(async () => (await storedDims(page)).width).toBe(11);
});

test('a size typed in another unit than the plan shows is echoed by the box, without moving anything', async ({
  page,
}) => {
  await returning(page);
  await page.goto('/');
  await ready(page);
  await roomStep(page);
  const w = width(page);
  const below = page.getByTestId('room-area');
  const before = { field: await w.boundingBox(), below: await below.boundingBox() };
  await press(page, w);
  await page.keyboard.type('132"');
  await page.keyboard.press('Enter');
  // Units already chosen: the plan stays in feet & inches, and the box says the inches were read.
  await expect(w).toHaveValue(`11'`);
  const echo = page.getByTestId('dimension-echo');
  await expect(echo).toHaveText('= 132 in');
  await expect(page.getByRole('status').filter({ hasText: `132 in = 11'` })).toHaveCount(1);
  await expect(adopted(page)).toHaveCount(0);
  expect(await w.boundingBox()).toEqual(before.field);
  // (The area's text changes with the size; where it sits does not.)
  expect((await below.boundingBox())!.y).toBe(before.below!.y);
  // It goes by itself after a few seconds, or as soon as the box is edited again.
  await expect(echo).toHaveCount(0, { timeout: 7000 });
  // (Return moved on to the length: start again from outside it.)
  await length(page).blur();
  await press(page, length(page));
  await page.keyboard.type('2.9 m');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('dimension-echo')).toHaveText('= 2.9 m');
  await length(page).blur();
  await press(page, length(page));
  await expect(page.getByTestId('dimension-echo')).toHaveCount(0);
  // A unit the plan shows is not echoed.
  await page.keyboard.type(`9'6"`);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('dimension-echo')).toHaveCount(0);
});

test('a first plan takes the unit typed: "Now measuring in inches", with Undo', async ({
  page,
}) => {
  await recordEvents(page);
  await page.goto('/');
  await ready(page);
  expect((await storedUi(page)).unitsChosen).toBe(false);
  await roomStep(page);
  // (Sizes that make the room bigger: a smaller one adds the "pieces outside" notice, which would
  // take the place of this one.)
  await press(page, width(page));
  await page.keyboard.type('168"');
  await page.keyboard.press('Enter');
  await expect(adopted(page)).toContainText('Now measuring in inches');
  // The size typed is the size used, now shown in inches; the next box goes on in inches.
  await expect(width(page)).toHaveValue('168');
  await expect(page.locator('#unit-system')).toHaveValue('in');
  await expect.poll(async () => (await storedDims(page)).width).toBe(14);
  await expect(length(page)).toBeFocused();
  await expect.poll(() => allSelected(length(page))).toBe(true);
  await page.keyboard.type('150');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await storedDims(page)).height).toBe(12.5);
  expect(await events(page, 'units_adopted')).toEqual([{ from: 'ft-in', to: 'in' }]);
  await expect.poll(async () => (await storedUi(page)).unitsChosen).toBe(true);

  // Chosen now: another unit typed is echoed, not adopted.
  await press(page, width(page));
  await page.keyboard.type(`15'`);
  await page.keyboard.press('Enter');
  await expect(page.locator('#unit-system')).toHaveValue('in');
  await expect(width(page)).toHaveValue('180');
  await expect(page.getByTestId('dimension-echo')).toHaveText(`in = 15'`);
  expect(await events(page, 'units_adopted')).toHaveLength(1);

  // Undo puts the units back (the sizes stay).
  await adopted(page).getByRole('button', { name: 'Undo' }).click();
  await expect(adopted(page)).toHaveCount(0);
  await expect(page.locator('#unit-system')).toHaveValue('ft-in');
  await expect(width(page)).toHaveValue(`15'`);
  await expect(length(page)).toHaveValue(`12'6"`);

  // Still chosen after Undo and a reload: 150 cm does not switch the plan.
  await page.reload();
  await ready(page);
  await roomStep(page);
  await press(page, width(page));
  await page.keyboard.type('500 cm');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('dimension-echo').first()).toHaveText('= 500 cm');
  await expect(page.locator('#unit-system')).toHaveValue('ft-in');
  await expect(adopted(page)).toHaveCount(0);
});

test('a first plan takes centimeters too', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await roomStep(page);
  await press(page, width(page));
  await page.keyboard.type('350 cm');
  await page.keyboard.press('Enter');
  await expect(adopted(page)).toContainText('Now measuring in centimeters');
  await expect(width(page)).toHaveValue('350');
  await expect(page.locator('#unit-system')).toHaveValue('cm');
});

test('a new visitor who picks units first: what they type later never switches them', async ({
  page,
}) => {
  await page.goto('/');
  await ready(page);
  await roomStep(page);
  await page.locator('#unit-system').selectOption('ft');
  await press(page, width(page));
  await page.keyboard.type('3.5 m');
  await page.keyboard.press('Enter');
  await expect(page.locator('#unit-system')).toHaveValue('ft');
  await expect(page.getByTestId('dimension-echo')).toHaveText('ft = 3.5 m');
});
