/**
 * Tests E2E : habillage des pages de connexion et de mot de passe (FRONT-6)
 *
 * The behaviour of these pages is covered by login.spec.ts and
 * password.spec.ts; this file checks the new look: one card on the page's
 * black, the LEON name and its rust square, labels above fields at least
 * 44px tall, the error under the field it concerns, and no overflow at 360px.
 */

import { test, expect, type Page } from '@playwright/test'

// Next.js adds its own role="alert" element (route announcer): target ours by class
const ERROR = '[role="alert"][class*="error"]'

/** The card of the page: the <main> element */
function card(page: Page) {
  return page.locator('main')
}

async function box(page: Page, selector: string) {
  const b = await page.locator(selector).first().boundingBox()
  expect(b, `${selector} est affiché`).not.toBeNull()
  return b!
}

test.describe('Habillage de la connexion', () => {
  test('carte sobre, nom LEON et son carré, libellés au-dessus des champs', async ({ page }) => {
    await page.goto('/login')
    const main = card(page)
    await expect(main).toBeVisible()

    // Card: surface colour, 10px radius, at most 400px wide
    const look = await main.evaluate((el) => {
      const s = getComputedStyle(el)
      return { bg: s.backgroundColor, radius: s.borderTopLeftRadius, width: el.getBoundingClientRect().width }
    })
    expect(look.bg).toBe('rgb(15, 16, 17)')
    expect(look.radius).toBe('10px')
    expect(look.width).toBeLessThanOrEqual(400)

    // The rust square after the name, as in the site header
    const mark = main.locator('[class*="logoMark"]')
    await expect(mark).toHaveCSS('background-color', 'rgb(236, 70, 36)')
    await expect(main.getByText('LEON', { exact: true })).toBeVisible()

    // Labels shown above their field; fields at least 44px tall
    for (const [label, input] of [['Adresse courriel', '#email'], ['Mot de passe', '#password']]) {
      const labelBox = await box(page, `label[for="${input.slice(1)}"]`)
      const inputBox = await box(page, input)
      expect(labelBox.y + labelBox.height, `${label} au-dessus du champ`).toBeLessThanOrEqual(inputBox.y)
      expect(inputBox.height).toBeGreaterThanOrEqual(44)
    }

    // The main button is the shared light pill
    const button = page.getByRole('button', { name: 'Se connecter' })
    await expect(button).toHaveClass(/pillLight/)
    await expect(button).toHaveCSS('background-color', 'rgb(247, 248, 248)')

    // « Mot de passe oublié ? » in grey
    await expect(page.getByRole('link', { name: 'Mot de passe oublié ?' })).toHaveCSS('color', 'rgb(138, 143, 152)')
  })

  test('un champ sélectionné montre le contour blanc de 2 px', async ({ page }) => {
    await page.goto('/login')
    const email = page.getByLabel('Adresse courriel')
    await email.focus()
    await expect(email).toHaveCSS('outline-style', 'solid')
    await expect(email).toHaveCSS('outline-width', '2px')
    await expect(email).toHaveCSS('outline-color', 'rgb(247, 248, 248)')
  })

  test('connexion ratée : message sous le champ du mot de passe, sans rouge', async ({ page }) => {
    await page.goto('/login')
    await page.getByLabel('Adresse courriel').fill('test@test.com')
    await page.getByLabel('Mot de passe').fill('mauvais_mot_de_passe')
    await page.getByRole('button', { name: /se connecter/i }).click()

    const error = page.locator(ERROR)
    await expect(error).toBeVisible({ timeout: 10_000 })
    await expect(error).toHaveCSS('color', 'rgb(247, 248, 248)')

    // Under the password field, above the button, and tied to both fields
    const passwordBox = await box(page, '#password')
    const errorBox = (await error.boundingBox())!
    const buttonBox = (await page.getByRole('button', { name: /se connecter/i }).boundingBox())!
    expect(errorBox.y).toBeGreaterThanOrEqual(passwordBox.y + passwordBox.height)
    expect(errorBox.y + errorBox.height).toBeLessThanOrEqual(buttonBox.y)

    const errorId = await error.getAttribute('id')
    for (const field of ['#email', '#password']) {
      await expect(page.locator(field)).toHaveAttribute('aria-invalid', 'true')
      await expect(page.locator(field)).toHaveAttribute('aria-describedby', errorId!)
    }
  })

  test('connexion réussie avec le nouvel habillage', async ({ page }) => {
    const email = process.env.TEST_USER_EMAIL
    const password = process.env.TEST_USER_PASSWORD
    if (!email || !password) {
      test.skip(true, 'Credentials de test non configurees')
      return
    }

    await page.goto('/login')
    await expect(card(page).locator('[class*="logoMark"]')).toBeVisible()
    await page.getByLabel('Adresse courriel').fill(email)
    await page.getByLabel('Mot de passe').fill(password)
    await page.getByRole('button', { name: /se connecter/i }).click()

    await page.waitForURL('**/films', { timeout: 15_000 })
    await expect(page.locator(ERROR)).toHaveCount(0)
  })
})

test.describe('Habillage des pages de mot de passe', () => {
  test('choix du mot de passe : l’erreur va sous le champ qu’elle concerne', async ({ page }) => {
    let calls = 0
    await page.route('**/api/auth/set-password', async (route) => {
      calls++
      await route.abort()
    })
    await page.goto('/choisir-mot-de-passe?token_hash=jeton-de-test-invalide&type=recovery')
    const submit = page.getByRole('button', { name: /enregistrer/i })

    // Too short: the password's fault, under the password field
    await page.getByLabel('Mot de passe', { exact: true }).fill('court')
    await page.getByLabel('Confirmez le mot de passe').fill('court')
    await submit.click()
    await expect(page.locator(ERROR)).toContainText('au moins 8 caractères')
    let errorBox = (await page.locator(ERROR).boundingBox())!
    const confirmationBox = await box(page, '#confirmation')
    expect(errorBox.y + errorBox.height).toBeLessThanOrEqual(confirmationBox.y)
    await expect(page.locator('#password')).toHaveAttribute('aria-invalid', 'true')

    // Different: the confirmation's fault, under the confirmation field
    await page.getByLabel('Mot de passe', { exact: true }).fill('un-mot-de-passe-de-test')
    await page.getByLabel('Confirmez le mot de passe').fill('un-autre-mot-de-passe')
    await submit.click()
    await expect(page.locator(ERROR)).toContainText('pas identiques')
    errorBox = (await page.locator(ERROR).boundingBox())!
    // The password's error is gone: the confirmation field has moved up
    const movedConfirmationBox = await box(page, '#confirmation')
    expect(errorBox.y).toBeGreaterThanOrEqual(movedConfirmationBox.y + movedConfirmationBox.height)
    await expect(page.locator('#confirmation')).toHaveAttribute('aria-invalid', 'true')
    await expect(page.locator('#password')).not.toHaveAttribute('aria-invalid', 'true')
    expect(calls).toBe(0)
  })

  test('mot de passe oublié : l’erreur du serveur va sous le champ (envoi intercepte)', async ({ page }) => {
    await page.route('**/api/auth/forgot-password', (route) =>
      route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: 'Trop de demandes.' }) }),
    )
    await page.goto('/mot-de-passe-oublie')
    await page.getByLabel('Adresse courriel').fill('personne@example.com')
    await page.getByRole('button', { name: /recevoir le lien/i }).click()

    await expect(page.locator(ERROR)).toContainText('Trop de demandes')
    const emailBox = await box(page, '#email')
    const errorBox = (await page.locator(ERROR).boundingBox())!
    expect(errorBox.y).toBeGreaterThanOrEqual(emailBox.y + emailBox.height)
    await expect(page.locator('#email')).toHaveAttribute('aria-invalid', 'true')
  })
})

test.describe('Pages de connexion à 360 px', () => {
  test.use({ viewport: { width: 360, height: 740 } })

  for (const path of ['/login', '/mot-de-passe-oublie', '/choisir-mot-de-passe?token_hash=jeton-de-test&type=recovery']) {
    test(`aucun débordement sur ${path.split('?')[0]}`, async ({ page }) => {
      await page.goto(path)
      await expect(card(page)).toBeVisible()

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(overflow).toBeLessThanOrEqual(0)

      // Full width with the page margin on each side
      const cardBox = (await card(page).boundingBox())!
      expect(cardBox.x).toBeGreaterThanOrEqual(15)
      expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(345)
      expect(cardBox.width).toBeGreaterThanOrEqual(320)
    })
  }
})
