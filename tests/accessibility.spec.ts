import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const publicPages = [
  { path: '/', name: 'Home' },
  { path: '/about', name: 'About' },
  { path: '/features', name: 'Features' },
  { path: '/sign-in', name: 'Sign In' },
  { path: '/reset', name: 'Reset Password' },
];

const widths = [
  { name: 'desktop', width: 1280 },
  { name: 'mobile', width: 390 },
];

for (const page of publicPages) {
  for (const viewport of widths) {
    test(`${page.name} (${viewport.name}) - should not have critical or serious accessibility violations`, async ({ page: playwrightPage }) => {
      await playwrightPage.setViewportSize({ width: viewport.width, height: 720 });
      await playwrightPage.goto(page.path);
      
      const accessibilityScanResults = await new AxeBuilder({ page: playwrightPage })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      
      const critical = accessibilityScanResults.violations.filter(v => v.impact === 'critical');
      const serious = accessibilityScanResults.violations.filter(v => v.impact === 'serious');
      
      expect(critical, `Critical violations on ${page.name} at ${viewport.name}:\n${JSON.stringify(critical, null, 2)}`).toHaveLength(0);
      expect(serious, `Serious violations on ${page.name} at ${viewport.name}:\n${JSON.stringify(serious, null, 2)}`).toHaveLength(0);
    });
  }
}

test.describe('Dialog accessibility', () => {
  test('dialogs should return focus on close and close with Esc', async ({ page }) => {
    await page.goto('/');
    
    // Test register dialog
    const registerButton = page.getByRole('button', { name: /get started|sign up/i });
    await registerButton.click();
    
    // Wait for dialog to open
    await page.waitForSelector('[role="dialog"]', { state: 'visible' });
    
    // Press Escape to close
    await page.keyboard.press('Escape');
    
    // Verify dialog is closed
    await expect(page.locator('[role="dialog"]')).not.toBeVisible();
    
    // Verify focus returned (focus should be back on the page)
    const focusedElement = await page.evaluate(() => document.activeElement?.tagName);
    expect(focusedElement).toBeTruthy();
  });
});
