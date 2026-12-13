import { test, expect } from '@playwright/test'

// The soundtrack is opt-in: silent until the button is pressed, then it plays and can be stopped.
test('the sound button starts and stops the soundtrack', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto('/')
  const button = page.locator('[data-sound-toggle]')
  await expect(button).toHaveAttribute('aria-pressed', 'false')
  // Nothing plays (or even exists) before the press.
  expect(await page.evaluate(async () => (await import('/src/motion/audio.ts')).soundtrack())).toBeNull()

  await button.click()
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('html')).toHaveAttribute('data-sound', 'on')
  await expect.poll(() => page.evaluate(async () => !!(await import('/src/motion/audio.ts')).soundtrack()?.playing)).toBe(true)

  await button.click()
  await expect(button).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('html')).toHaveAttribute('data-sound', 'off')
  expect(errors).toEqual([])
})
