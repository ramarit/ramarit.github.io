import { test, expect, type Page } from '@playwright/test'

// Positions in Process's pinned scroll, in screen heights from where the pin starts. They follow
// the timeline in src/motion/scenes/process.ts: three 0.7 holds and four 1.1 sweeps up to Ship
// (5.4), the stack opening 0.55 into Ship's hold over 1.2, held 0.8; the pin lets go at 7.95.
const AT = { sketch: 0.35, structure: 2.15, code: 3.95, ship: 5.75, stack: 7.5, landing: 8.5, landed: 9.6 }

const errors: string[] = []

async function ready(page: Page) {
  errors.length = 0
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.goto('/')
  await page.waitForFunction(() => document.documentElement.classList.contains('js-motion'))
  await page.waitForFunction(() => !!document.querySelector('.process-build [data-layer] .process-sheet-label'))
}

/** Scroll to `u` screens into Process's pin and let the scrubbed timeline catch up. */
async function scrollTo(page: Page, u: number, settle = 1800) {
  await page.evaluate(async (u) => {
    const abs = (el: HTMLElement | null) => {
      let t = 0
      while (el) {
        t += el.offsetTop
        el = el.offsetParent as HTMLElement | null
      }
      return t
    }
    const spacer = document.querySelector<HTMLElement>('[data-process-pin]')!.parentElement
    const y = abs(spacer) + u * window.innerHeight
    for (let i = 0; i < 40; i++) {
      window.scrollTo(0, y)
      await new Promise((r) => setTimeout(r, 60))
      if (Math.abs(window.scrollY - y) < 2) break
    }
  }, u)
  await page.waitForTimeout(settle)
}

const hud = (page: Page) => page.locator('[data-hud-step]')

test.describe('Process builds itself', () => {
  test.beforeEach(async ({ page }) => ready(page))

  test('steps through sketch, layout, code and ship with the scroll', async ({ page }, info) => {
    await scrollTo(page, AT.sketch)
    await expect(hud(page)).toHaveText(/01 \/ 04 Sketch/)
    // The sketch is drawn from the real section: three takes of hand lettering and lines.
    expect(await page.locator('[data-sketch] .process-take').count()).toBe(3)

    await scrollTo(page, AT.structure)
    await expect(hud(page)).toHaveText(/02 \/ 04 Structure/)
    // The side panels (tokens, CSS, numbers) are a wide-screen layer.
    if (info.project.name === 'desktop') await expect(page.locator('.process-tokens')).toBeVisible()

    await scrollTo(page, AT.code)
    await expect(hud(page)).toHaveText(/03 \/ 04 Code/)

    await scrollTo(page, AT.ship)
    await expect(hud(page)).toHaveText(/04 \/ 04 Ship/)
    await expect(page.locator('.process-real [data-step][aria-current]')).toHaveCount(1)
    // This visit's own numbers count up.
    if (info.project.name === 'desktop') await expect(page.locator('[data-stat="fps"]')).toHaveText(/\d+ fps/)
  })

  test('opens into an exploded stack on Ship', async ({ page }) => {
    await scrollTo(page, AT.ship, 800)
    await scrollTo(page, AT.stack)
    await expect(page.locator('.process-build')).toHaveClass(/is-open/)
    await expect(hud(page)).toHaveText('All four at once')
    const transforms = await page.locator('.process-build [data-layer]').evaluateAll((ls) => ls.map((l) => (l as HTMLElement).style.transform))
    expect(transforms).toHaveLength(4)
    for (const t of transforms) expect(t).toContain('rotateX')
    // Each sheet sits at its own depth.
    expect(new Set(transforms.map((t) => t.match(/translateZ\(([^)]+)\)/)?.[1])).size).toBe(4)
  })

  test('Work lands on the stack as its fifth sheet, then is itself', async ({ page }, info) => {
    const frame = page.locator('[data-work-frame]')
    await scrollTo(page, AT.ship, 800)
    await scrollTo(page, AT.stack, 1200)
    await scrollTo(page, AT.landing)
    // Mid-landing: Work is a tilted sheet, and its dot outline waits.
    await expect(frame).toHaveClass(/is-sheet/)
    expect(await frame.evaluate((f) => f.style.transform)).toContain('perspective')
    expect(Number(await page.locator('#work').getAttribute('data-landed'))).toBeLessThan(0.92)

    await scrollTo(page, AT.landed)
    // Landed: no transform left on Work, nothing left held over it.
    await expect(frame).not.toHaveClass(/is-sheet/)
    expect(await frame.evaluate((f) => f.style.transform)).toBe('')
    expect(await page.locator('#work').getAttribute('data-landed')).toBeNull()
    expect(await page.locator('.process-build').evaluate((b) => (b as HTMLElement).style.translate)).toBe('')
    // Pinned (wide screens), Work sits at the top of the screen.
    if (info.project.name === 'desktop') expect(Math.abs((await frame.boundingBox())!.y)).toBeLessThan(200)
  })

  test('scrolling back up from Work rebuilds the stack, and back down lands again', async ({ page }) => {
    await scrollTo(page, AT.ship, 800)
    await scrollTo(page, AT.landed, 1500)
    await scrollTo(page, AT.stack)
    await expect(page.locator('.process-build')).toHaveClass(/is-open/)
    await scrollTo(page, AT.landed)
    expect(await page.locator('[data-work-frame]').evaluate((f) => f.style.transform)).toBe('')
  })

  test('jumping straight to #work leaves Work untouched', async ({ page }) => {
    await page.evaluate(() => (location.hash = '#work'))
    await page.waitForTimeout(2500)
    expect(await page.locator('[data-work-frame]').evaluate((f) => f.style.transform)).toBe('')
    expect(await page.locator('#work').getAttribute('data-landed')).toBeNull()
  })

  test('the build line can be driven from the keyboard', async ({ page }, info) => {
    test.skip(info.project.name === 'phone', 'keyboard is a desktop path')
    await scrollTo(page, AT.sketch)
    await page.locator('[data-knob]').focus()
    await page.keyboard.press('ArrowRight')
    await expect(hud(page)).toHaveText(/02 \/ 04 Structure/, { timeout: 8000 })
  })

  test('no script errors on the way through', async ({ page }) => {
    for (const u of [AT.sketch, AT.code, AT.ship, AT.stack, AT.landing, AT.landed]) await scrollTo(page, u, 900)
    expect(errors).toEqual([])
  })
})

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' })

  test('gets the finished section, no pin or stages', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('html')).not.toHaveClass(/js-motion/)
    await expect(page.locator('.process-real .process-panel')).toHaveCount(4)
    for (const sel of ['.process-sketch', '.process-structure', '.process-code', '.process-sweep', '.process-hud']) {
      await expect(page.locator(sel)).toBeHidden()
    }
    await expect(page.locator('.process-real h3').first()).toBeVisible()
  })
})
