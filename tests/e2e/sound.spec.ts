import { test, expect } from '@playwright/test'

type W = { __soundtrack?: { playing: boolean } }

// The soundtrack is opt-in: the header's play button opens the deck and starts it; closing the
// deck leaves it playing; the deck's Stop stops it.
test('the play button opens the deck and plays the soundtrack', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto('/')
  const playing = () => page.evaluate(() => !!(window as unknown as W).__soundtrack?.playing)
  expect(await playing()).toBe(false)

  await page.locator('[data-sound-toggle]').click()
  await expect(page.locator('[data-deck]')).toBeVisible()
  await expect.poll(playing).toBe(true)
  await expect(page.locator('html')).toHaveAttribute('data-sound', 'on')

  await page.keyboard.press('Escape')
  await expect(page.locator('[data-deck]')).toBeHidden()
  expect(await playing()).toBe(true)

  await page.locator('[data-sound-toggle]').click()
  await page.locator('[data-deck-stop]').click()
  await expect.poll(playing).toBe(false)
  await expect(page.locator('html')).toHaveAttribute('data-sound', 'off')
  expect(errors).toEqual([])
})
