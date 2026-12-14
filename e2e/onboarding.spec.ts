import { expect, test, type Page } from '@playwright/test';
import { openStep } from './ui';

/** Wait for the island to mount and for the initial auto-fit zoom (500ms) to settle. */
async function ready(page: Page) {
  await page.waitForSelector('html[data-planner-ready]');
  await page.waitForTimeout(700);
}

test('the example is a clean sample room, and can be cleared and the clearing undone', async ({
  page,
}) => {
  await page.goto('/');
  await ready(page);
  // A first visit is an empty room of the visitor's own; the example is one tap away.
  await expect(page.getByRole('button', { name: /^Bed,/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Try the example' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Example bedroom' })).toBeVisible();

  // No collision / out-of-bounds warnings on the example's layout.
  await expect(page.getByText(/Overlapping|Outside room/)).toHaveCount(0);

  await openStep(page, 'furniture');
  await expect(page.getByRole('button', { name: /^Bed,/ })).toBeVisible();

  await page.getByRole('button', { name: 'Clear room' }).click();
  await expect(page.getByText(/Remove all \d+ items\?/)).toBeVisible();
  // Cancel keeps everything.
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: /^Bed,/ })).toBeVisible();

  await page.getByRole('button', { name: 'Clear room' }).click();
  await page.getByRole('button', { name: 'Clear all' }).click();
  await expect(page.getByRole('button', { name: /^Bed,/ })).toHaveCount(0);
  await expect(page.getByText('No furniture added.')).toBeVisible();

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: /^Bed,/ })).toBeVisible();
});

test('existing users keep their stored furniture', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  // Furniture stored by a v3 build, before this build first ran here.
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem(
      'room-sim-v3-items',
      JSON.stringify([
        { id: 9, label: 'Sofa', width: 6, height: 3, x: 1, y: 1, rotation: 0, color: '#93c5fd' },
      ]),
    );
  });
  await page.reload();
  await ready(page);
  await expect(page.getByRole('button', { name: /^Sofa,/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Bed,/ })).toHaveCount(0);
});
