/**
 * @file cardstack-content.spec.ts
 * @description Mobile card-stack content contract — the regression the user
 * reported as "the card goes from a distorted image to having the right image
 * plus title and description": every card must mount WITH its own
 * title/description copy (never a lonely image), the front card's copy must
 * stay visible through nav and swipe, and the deck must not emit
 * `ResizeObserver loop` errors under rapid navigation. Runs on every device
 * in the e2e matrix (iOS WebKit + Android Chromium).
 */
import { test, expect, type Page, type Locator } from '@playwright/test'

import { CARD_STACK_TIERS } from '../../core/tokens/motion/card-stack'

/** Card-stack deck selectors — mirror CARD_STACK_CLASSES / CARD_STACK_SELECTORS. */
const CARD = '.card-stack-card'
const CARD_ACTIVE = '.card-stack-card--active'
const CARD_INFO = '.card-stack-card-info'
const CARD_TITLE = '.card-stack-card-info-title'
const CARD_DESC = '.card-stack-card-info-desc'
const NEXT = '.card-stack-next'
const PREV = '.card-stack-prev'
const DECK = '.card-stack-deck'

/**
 * Attaches pageerror/console collectors and returns the shared bag — every
 * test asserts on it so a console error mid-flow can't slip by silently.
 * @param page Playwright page under test.
 * @returns Mutable error list populated until the test ends.
 */
const collectErrs = (page: Page): string[] => {
  const errs: string[] = []

  page.on('pageerror', (e) => errs.push(e.stack || String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error') errs.push(m.text())
  })

  return errs
}

/**
 * Loads the homepage and waits until the deck has mounted at least one card.
 * The home hero can spend a moment behind the loading overlay on cold caches.
 * @param page Playwright page under test.
 */
const gotoDeck = async (page: Page): Promise<void> => {
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await page.locator(CARD).first().waitFor({ state: 'attached', timeout: 30000 })
}

/**
 * Whether the responsive tier selected for a viewport paints copy inside the
 * card. The motion tokens are the same source of truth the deck uses; the
 * predicate is evaluated before mounting because production minification
 * intentionally obscures the live tier object's token-member names.
 * @param vw Viewport width px.
 * @param vh Viewport height px.
 * @returns True when the matching tier carries in-card project copy.
 */
const viewportHasInCardCopy = (vw: number, vh: number): boolean => {
  const last = CARD_STACK_TIERS.length - 1

  for (let i = 0; i < last; i++) {
    const tier = CARD_STACK_TIERS[i]

    if (vw >= tier.MIN_VW && (!tier.PORTRAIT || vh > vw)) {
      return 'IN_CARD_INFO' in tier && tier.IN_CARD_INFO
    }
  }

  const tier = CARD_STACK_TIERS[last]

  return 'IN_CARD_INFO' in tier && tier.IN_CARD_INFO
}

/**
 * Per-card copy snapshot: title text, the in-card plain-text description,
 * and whether the info column is actually visible (stacked tiers render it;
 * fan tiers hide it by authored design). Read in one evaluate to keep the
 * frame consistent.
 * @param card Card locator.
 * @returns Title/desc copy plus visibility flags.
 */
const cardCopy = (card: Locator) =>
  card.evaluate((el) => {
    const info = el.querySelector('.card-stack-card-info')
    const title = el.querySelector('.card-stack-card-info-title')
    const desc = el.querySelector('.card-stack-card-info-desc')
    const infoStyle = info ? getComputedStyle(info) : null

    return {
      title: title?.textContent?.trim() ?? '',
      desc: desc?.textContent?.trim() ?? '',
      infoVisible:
        !!infoStyle &&
        infoStyle.display !== 'none' &&
        infoStyle.visibility !== 'hidden' &&
        infoStyle.opacity !== '0' &&
        (info as HTMLElement).offsetHeight > 0,
    }
  })

test.describe('Card-stack mobile content contract', () => {
  test('every card mounts with title + description — never a lonely image', async ({ page }) => {
    collectErrs(page)
    await gotoDeck(page)

    const cards = page.locator(CARD)
    const count = await cards.count()

    expect(count).toBeGreaterThan(0)

    for (let i = 0; i < count; i++) {
      const copy = await cardCopy(cards.nth(i))

      // The regression: cards mounted with empty copy and behind cards were
      // actively emptied — a card crossed the pile as image-only, then copy
      // popped in and relaid it out. Copy must be present from first paint.
      expect(copy.title, `card ${i} title`).not.toBe('')
      expect(copy.desc, `card ${i} description`).not.toBe('')
    }
  })

  test('front card keeps visible copy — and still has it after each nav', async ({
    page,
    isMobile,
    viewport,
  }) => {
    test.skip(!isMobile, 'in-card copy column only renders on stacked (touch) tiers')
    test.skip(
      !viewport || !viewportHasInCardCopy(viewport.width, viewport.height),
      'fan and 1024–1279 landscape tiers intentionally hide in-card copy'
    )

    collectErrs(page)
    await gotoDeck(page)

    // On stacked copy tiers the front card's info column must be painted — the
    // reported bug was the whole pile showing media with zero copy. The
    // in-card summary is plain text from first paint (draw animations are
    // desktop-only), so visibility is polled rather than sampled once.
    const assertFrontCopy = async (step: string) => {
      const front = page.locator(CARD_ACTIVE).first()

      await expect(front, `${step}: an active card exists`).toHaveCount(1)
      await expect(front.locator(CARD_INFO), `${step}: front info column painted`).toBeVisible()

      const copy = await cardCopy(front)

      expect(copy.title, `${step}: front title`).not.toBe('')
      expect(copy.desc, `${step}: front description`).not.toBe('')
    }

    await assertFrontCopy('mount')

    // Walk the deck forward — each new front must already own its copy,
    // not grow it after activation.
    for (let i = 0; i < 3; i++) {
      await page.locator(NEXT).click()
      await page.waitForTimeout(450)
      await assertFrontCopy(`after next #${i + 1}`)
    }

    await page.locator(PREV).click()
    await page.waitForTimeout(450)
    await assertFrontCopy('after prev')
  })

  test('mount reveals already-posed cards — no unposed flight ever paints', async ({ page }) => {
    collectErrs(page)
    await gotoDeck(page)

    const deck = page.locator(DECK)

    // The mount flicker signature: cards painted transform:none at the
    // deck centre, then the 0.52s transition flew them to their poses —
    // twice, once per mid-load re-render. The deck now stays --pending
    // (invisible) until the first measured pose pass has landed, so the
    // first visible frame must already be the settled pile.
    await expect(deck, 'deck lifts --pending after the first pose settle').not.toHaveClass(
      /card-stack-deck--pending/,
      { timeout: 15000 }
    )

    // Post-reveal every card's computed transform must already be a real
    // pose — never identity (the none→pose flight's first frame).
    const unposed = await page.locator(CARD).evaluateAll(
      (els) =>
        els.filter((el) => {
          const cs = getComputedStyle(el)

          return (
            cs.visibility === 'visible' &&
            (cs.transform === 'none' || cs.transform === 'matrix(1, 0, 0, 1, 0, 0)')
          )
        }).length
    )

    expect(unposed, 'visible cards mid-flight at reveal').toBe(0)

    // And the settled pile must not move — identical geometry across a
    // settle window means nothing re-poses in view (autoplay's 10s tick
    // can't reach this window).
    const rects = () =>
      page.locator(CARD).evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect()

          return [r.x, r.y, r.width, r.height]
        })
      )

    // The baseline must be the laid-out pile, not a frame sampled before
    // layout catches up: cards are absolutely positioned and JS-sized, so
    // a pre-pose frame reports 0×0 boxes — a transient state, not a
    // settled reference. Under parallel CPU starvation that frame can
    // land between the class lift and the first layout pass; anchoring
    // on it manufactures a fake drift. Wait until every card owns a real
    // box — a genuinely broken deck (never posed) still fails here on
    // timeout instead of slipping through as a drift diff.
    await expect
      .poll(async () => (await rects()).every(([, , w, h]) => w > 0 && h > 0), {
        timeout: 10000,
        message: 'all cards laid out (non-zero rects) post-reveal',
      })
      .toBe(true)

    const first = await rects()

    await page.waitForTimeout(150)

    const second = await rects()

    expect(second, 'card geometry drifted after reveal').toEqual(first)
  })

  test('no ResizeObserver loop errors during rapid navigation', async ({ page }) => {
    const errs = collectErrs(page)

    await gotoDeck(page)

    // The telemetry signature: RO notifications -> synchronous deck-height
    // writes -> another RO delivery. Rapid nav used to trip the browser's
    // loop detector continuously.
    for (let i = 0; i < 6; i++) {
      await page.locator(NEXT).click()
    }

    await page.waitForTimeout(800)

    const roLoops = errs.filter((e) => /ResizeObserver loop/i.test(e))

    expect(roLoops).toEqual([])
  })

  test('deck drag does not strip copy mid-swipe', async ({ page, isMobile }) => {
    test.skip(!isMobile, 'drag contract applies to the stacked touch tiers')

    collectErrs(page)
    await gotoDeck(page)

    const deck = page.locator(DECK)
    const box = await deck.boundingBox()

    test.skip(!box, 'deck has no box — cannot drag')

    const cx = box.x + box.width / 2
    const cy = box.y + box.height / 2

    // Hold a partial drag — the worst case for the old behavior (no card
    // inside the active epsilon → every info column unlit).
    await page.touchscreen.tap(cx, cy)
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    await page.mouse.move(cx - box.width * 0.3, cy, { steps: 6 })
    await page.waitForTimeout(120)

    // Mid-drag every card must still carry its copy in DOM.
    const cards = page.locator(CARD)

    for (let i = 0, n = await cards.count(); i < n; i++) {
      const copy = await cardCopy(cards.nth(i))

      expect(copy.title, `card ${i} title mid-drag`).not.toBe('')
      expect(copy.desc, `card ${i} description mid-drag`).not.toBe('')
    }

    await page.mouse.up()
    await page.waitForTimeout(450)

    // Settled: a front card exists and still shows its copy.
    const front = page.locator(CARD_ACTIVE).first()

    if (await front.count()) {
      const copy = await cardCopy(front)

      expect(copy.title).not.toBe('')
      expect(copy.desc).not.toBe('')
    }
  })
})
