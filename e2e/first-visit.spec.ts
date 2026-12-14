import { expect, test, type Locator, type Page } from '@playwright/test';
import { READABLE_EXAMPLES } from '../src/lib/site';
import { roomDims, storedPlans, storedUi, workingPlan } from './storage';
import { animationsSettled, isNarrow } from './ui';

// A first visit (nothing stored, no plan in the link) starts on an empty room of the visitor's
// own, "My room", in Room Setup: its size, then the units ("Measure in"), then doors and windows.
// The sample bedroom is one tap away ("Try the example") as a plan of its own. Returning visitors
// and plan links open as they always did.

const PHONE = { width: 390, height: 844 };

async function ready(page: Page) {
  await page.waitForSelector('html[data-planner-ready]');
  await page.waitForTimeout(700);
  await animationsSettled(page);
}

/** On screen without scrolling: inside the viewport, and nothing (the sheet's edge) over it. */
async function expectOnScreen(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  const b = (await target.boundingBox())!;
  const view = page.viewportSize()!;
  expect(b.y, 'below the top of the screen').toBeGreaterThanOrEqual(0);
  expect(b.y + b.height, 'above the bottom of the screen').toBeLessThanOrEqual(view.height);
  const hit = await target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!at && (el === at || el.contains(at));
  });
  expect(hit, 'covered by something').toBe(true);
}

const example = (page: Page) => page.getByRole('button', { name: 'Try the example' });
/** A size box with its whole value selected (a frame after it gets focus), so typing replaces it. */
const allSelected = (field: Locator) =>
  field.evaluate(
    (el: HTMLInputElement) =>
      el.value.length > 0 && el.selectionStart === 0 && el.selectionEnd === el.value.length,
  );
const planName = (page: Page, name: string) =>
  page.getByRole('heading', { level: 1, name, exact: true });

test.describe('phone-sized first visit', () => {
  // The phone layout (the bottom sheet, half open) in every project, the required chromium run too.
  test.use({ viewport: PHONE });

  test('starts on Room with an empty room of their own: its size and units in view, the example one tap away', async ({
    page,
  }) => {
    await page.goto('/');
    await ready(page);
    await expect(planName(page, 'My room')).toBeVisible();
    await expect(page.getByTestId('sidebar')).toHaveAttribute('data-detent', 'half');
    await expect(page.getByRole('button', { name: /^1\. Room/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByTestId('sheet-summary')).toHaveText(`1. Room · 12' × 12'`);

    // Nothing in it: no furniture, doors or windows.
    const plan = await workingPlan(page);
    expect(plan.items).toEqual([]);
    expect(plan.rooms).toHaveLength(1);
    expect(plan.rooms[0]!.openings).toEqual([]);
    expect(roomDims(plan)).toEqual({ width: 12, height: 12 });
    expect((await storedUi(page)).designMode).toBe('room-setup');
    // Saved as the visitor's own plan.
    await expect
      .poll(async () => (await storedPlans(page)).map((p) => p.plan.name))
      .toEqual(['My room']);

    // At the top of the half-open sheet, without scrolling: the size boxes, then the units.
    expect(await page.getByTestId('sheet-content').evaluate((el) => el.scrollTop)).toBe(0);
    const width = page.getByLabel('Room width');
    const length = page.getByLabel('Room length');
    const units = page.getByLabel('Measure in');
    for (const field of [width, length, units]) await expectOnScreen(page, field);
    await expect(units).toHaveValue('ft-in');
    expect((await units.boundingBox())!.y).toBeGreaterThan((await width.boundingBox())!.y);
    await expectOnScreen(page, example(page));
    // Doors and windows follow, both Add buttons together.
    const addDoor = page.getByRole('button', { name: 'Add Door' });
    const addWindow = page.getByRole('button', { name: 'Add Window' });
    expect((await addDoor.boundingBox())!.y).toBeGreaterThan((await units.boundingBox())!.y);
    expect((await addWindow.boundingBox())!.y).toBeCloseTo((await addDoor.boundingBox())!.y, 0);
    await expect(page.getByText('Display Units')).toHaveCount(0);

    // Typing a size works right there.
    await width.fill('10');
    await width.press('Enter');
    await expect
      .poll(async () => roomDims(await workingPlan(page)))
      .toEqual({
        width: 10,
        height: 12,
      });
  });

  test('Try the example opens the sample as a plan of its own, in Items, with Add Item at the top', async ({
    page,
  }) => {
    await page.goto('/');
    await ready(page);
    await example(page).click();
    await expect(planName(page, 'Example bedroom')).toBeVisible();
    await expect(page.getByTestId('app-notice')).toHaveText(
      'Example opened. "My room" is still in My Floor Plans.',
    );
    await expect(page.getByRole('button', { name: /^2\. Items/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByRole('button', { name: /^Bed,/ })).toBeVisible();
    expect((await workingPlan(page)).items).toHaveLength(6);
    expect((await storedUi(page)).designMode).toBe('furniture');
    await expect
      .poll(async () => (await storedPlans(page)).map((p) => p.plan.name))
      .toEqual(['My room', 'Example bedroom']);
    // Items: Add Item (and its starters) first, in view on the half-open sheet.
    await animationsSettled(page);
    await expectOnScreen(page, page.getByRole('button', { name: 'Add Item', exact: true }));
    await expectOnScreen(page, page.getByRole('button', { name: 'More items to add' }));
    // The offer is for an empty plan only.
    await page.getByRole('button', { name: /^1\. Room/ }).click();
    await expect(example(page)).toHaveCount(0);

    // Back to their own room from My Floor Plans; the example again is the same plan, not a copy.
    await page.getByRole('button', { name: 'Open file browser' }).click();
    const files = page.getByRole('dialog', { name: 'My Floor Plans' });
    await expect(files.getByTestId('project-row')).toHaveCount(2);
    await files.getByRole('button', { name: 'Open My room' }).click();
    await expect(planName(page, 'My room')).toBeVisible();
    expect((await workingPlan(page)).items).toEqual([]);
    await example(page).click();
    await expect(planName(page, 'Example bedroom')).toBeVisible();
    await page.getByRole('button', { name: 'Open file browser' }).click();
    await expect(files.getByTestId('project-row')).toHaveCount(2);
  });

  test('a returning visitor opens their last plan, as they left it', async ({ page }) => {
    await page.goto('/');
    await ready(page);
    const width = page.getByLabel('Room width');
    await width.fill('14');
    await width.press('Enter');
    await expect(page.getByTestId('sheet-summary')).toContainText(`14' × 12'`);
    await expect.poll(async () => roomDims(await workingPlan(page)).width).toBe(14);
    await page.reload();
    await ready(page);
    await expect(planName(page, 'My room')).toBeVisible();
    expect(roomDims(await workingPlan(page))).toEqual({ width: 14, height: 12 });
    expect((await storedPlans(page)).map((p) => p.plan.name)).toEqual(['My room']);
  });

  // The four parts together, as the phone task that started them: is an 84" x 60" rug fine in an
  // 11' x 9'6" room, typed in inches?
  test('their room typed in inches: wall lengths on the plan, the plan takes inches, the rug sizes follow', async ({
    page,
  }) => {
    await page.goto('/');
    await ready(page);
    const walls = page.getByTestId('wall-measure');
    await expect(walls).toHaveText(["12'", "12'", "12'", "12'"]);
    expect((await storedUi(page)).unitsChosen).toBe(false);

    // Width, Return, Length, Return: the first size with its unit makes the plan inches.
    const width = page.getByLabel('Room width');
    const length = page.getByLabel('Room length');
    await width.click();
    await expect.poll(() => allSelected(width)).toBe(true);
    await page.keyboard.type('132"');
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-notice="units-adopted"]')).toContainText(
      'Now measuring in inches',
    );
    await expect(length).toBeFocused();
    await expect.poll(() => allSelected(length)).toBe(true);
    await page.keyboard.type('114"');
    await page.keyboard.press('Enter');
    await expect(width).toHaveValue('132');
    await expect(length).toHaveValue('114');
    await expect(page.getByLabel('Measure in')).toHaveValue('in');
    await expect
      .poll(async () => roomDims(await workingPlan(page)))
      .toEqual({ width: 11, height: 9.5 });
    await expect(walls).toHaveText(['132 in', '114 in', '132 in', '114 in']);

    // The rug sizes are in inches too; Custom size goes straight to the rug's Width.
    await page.getByRole('button', { name: /^2\. Items/ }).click();
    await page.getByRole('button', { name: 'More items to add' }).click();
    const menu = page.getByTestId('add-item-menu');
    await menu.getByRole('button', { name: /^Rug/ }).click();
    const sizes = page.getByTestId('rug-sizes').getByRole('button').filter({ hasText: /\S/ });
    await expect(sizes.first()).toHaveText('36 × 60 in');
    await menu.getByRole('button', { name: 'Custom size…' }).click();
    await expect(page.getByLabel('Width of Rug')).toBeFocused();
    await expect.poll(() => allSelected(page.getByLabel('Width of Rug'))).toBe(true);
    await page.keyboard.type('84"');
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('Depth of Rug')).toBeFocused();
    await expect.poll(() => allSelected(page.getByLabel('Depth of Rug'))).toBe(true);
    await page.keyboard.type('60"');
    await page.keyboard.press('Enter');
    await expect
      .poll(async () => {
        const rug = (await workingPlan(page)).items.find((i) => i.label === 'Rug');
        return rug && [rug.rug, rug.width, rug.depth];
      })
      .toEqual([true, 7, 5]);
    await expect(
      page.locator('[data-testid="warning-badge"], [data-testid="door-block-badge"]'),
    ).toHaveCount(0);
  });

  test('the example counts as units chosen: a size typed in inches there is echoed, not taken', async ({
    page,
  }) => {
    await page.goto('/');
    await ready(page);
    await example(page).click();
    await expect(planName(page, 'Example bedroom')).toBeVisible();
    await expect.poll(async () => (await storedUi(page)).unitsChosen).toBe(true);
    await page.getByRole('button', { name: /^1\. Room/ }).click();
    const width = page.getByLabel('Room width');
    await width.click();
    await expect.poll(() => allSelected(width)).toBe(true);
    await page.keyboard.type('150"');
    await page.keyboard.press('Enter');
    await expect(width).toHaveValue(`12'6"`);
    await expect(page.getByTestId('dimension-echo')).toHaveText('= 150 in');
    await expect(page.locator('[data-notice="units-adopted"]')).toHaveCount(0);
    await expect(page.getByLabel('Measure in')).toHaveValue('ft-in');
  });
});

test('a plan link on a first visit opens its plan in Furniture, and saves nothing else', async ({
  page,
}) => {
  await page.goto(`/#p=${READABLE_EXAMPLES.bedroom}`);
  await ready(page);
  await expect(planName(page, 'Bedroom')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Queen bed,/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^2\. (Furniture|Items)$/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect((await storedUi(page)).designMode).toBe('furniture');
  expect((await storedPlans(page)).map((p) => p.plan.name)).toEqual(['Bedroom']);
  await expect(example(page)).toHaveCount(0);
});

test('wide screens: the same order in the sidebar, the example in the New plan menu', async ({
  page,
}) => {
  test.skip(isNarrow(page), 'the desktop sidebar and header');
  await page.goto('/');
  await ready(page);
  await expect(planName(page, 'My room')).toBeVisible();
  const width = page.getByLabel('Room width');
  const units = page.getByLabel('Measure in');
  for (const field of [width, units, example(page)]) await expectOnScreen(page, field);
  expect((await units.boundingBox())!.y).toBeGreaterThan((await width.boundingBox())!.y);

  // New plan: Start blank first, then the example.
  await page.getByRole('button', { name: 'New plan', exact: true }).click();
  const menu = page.getByTestId('new-plan-menu');
  await expect(menu.getByRole('button')).toHaveText([/^Start blank/, /^Try the example/]);
  await menu.getByRole('button', { name: /^Try the example/ }).click();
  await expect(planName(page, 'Example bedroom')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Bed,/ })).toBeVisible();
});
