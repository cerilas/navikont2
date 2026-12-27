/** Doctor and admin work in the real browser; the patient acts through the same API the mobile app uses. */
import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { understandingItems } from '../packages/content-tools/src/content.ts'

const off = Number(process.env.E2E_PORT_OFFSET ?? 0), API = `http://127.0.0.1:${3000 + off}/api/v1`, HOUR = 3_600_000
const control = (p: string) => fetch(`http://127.0.0.1:${3999 + off}${p}`)
async function patient() {
  const { token } = await (await fetch(`${API}/auth/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subject: 'hasta.b', code: 'test-code', client: 'mobile' }) })).json()
  const h = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  const get = async (p: string) => (await fetch(API + p, { headers: h })).json()
  const { episodeId } = await get('/me/episode'), base = `/episodes/${episodeId}`
  const post = async (p: string, b: object) => { const r = await fetch(`${API}${base}${p}`, { method: 'POST', headers: { ...h, 'idempotency-key': randomUUID() }, body: JSON.stringify(b) }); if (!r.ok) throw new Error(`${p} ${r.status} ${await r.text()}`); return r.json() }
  const learn = async (m: number, keys: string[]) => { for (const contentKey of keys) await post('/content-exposures', { contentKey }); const shown = (await get(`${base}/patient-view`)).understanding.map((i: any) => i.id); for (const i of understandingItems()) if (i.module === m && shown.includes(i.id)) await post('/understanding-responses', { itemId: i.id, selectedIndex: i.correct }) }
  return { post, learn, view: () => get(`${base}/patient-view`) }
}
async function login(page: Page, port: number, user: string) {
  await page.goto(`http://127.0.0.1:${port + off}/`); await expect(page.getByLabel('Giriş kodu')).toBeVisible(); await shot(page, port === 5173 ? 'doktor-giris' : 'yonetim-giris'); await page.getByLabel('Kullanıcı adı').fill(user); await page.getByLabel('Giriş kodu').fill('test-code'); await page.getByRole('button', { name: 'Giriş yap' }).click()
  await expect(page.getByRole('button', { name: 'Çıkış' })).toBeVisible()
}
const local = (d: Date) => new Date(d.getTime() + 3 * HOUR).toISOString().slice(0, 16) // Istanbul wall clock
const shot = async (page: Page, name: string) => { await page.evaluate(() => window.scrollTo(0, 0)); await page.screenshot({ path: `docs/evidence/screens/${name}.png`, fullPage: true }); await narrow(page, name) }
/** No page may scroll sideways, from a small phone to a desktop. */
const narrow = async (page: Page, name: string) => {
  for (const width of [360, 768, 1024]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth), { message: `${name} ${width}px` }).toBeLessThanOrEqual(0)
    const menu = page.getByRole('navigation', { name: 'Ana menü' })
    if (await menu.isVisible()) expect(await menu.evaluate((n) => n.scrollHeight - n.clientHeight), `${name} menu ${width}px`).toBe(0)
    if (width === 360) await page.screenshot({ path: `docs/evidence/screens/${name}-mobil.png`, fullPage: true })
  }
  await page.setViewportSize({ width: 1440, height: 1000 })
}

test('Nokta 0 → M1/M2 → plan yayın hatası ve tekrar deneme → hasta planı → erken inceleme', async ({ page }) => {
  await login(page, 5173, 'dr.sentetik')
  await page.getByRole('link', { name: 'Hastalar' }).click()
  await page.getByRole('row', { name: /Sentetik Hasta B/ }).getByRole('button', { name: 'Nokta 0’ı başlat' }).click()
  await expect(page.getByRole('heading', { name: 'İlk değerlendirme' })).toBeVisible()
  await page.getByLabel(/Hastanın kimliğini doğruladım/).check()
  for (const l of ['Başvuru yakınması', 'Öykü', 'İlaçlar', 'Değerlendirme bulguları', 'Gerekçe', 'Sonraki adım']) await page.getByLabel(l, { exact: true }).fill('Sentetik metin')
  const flags = page.getByRole('group', { name: /Sentetik test maddesi/ })
  await flags.nth(0).getByText('Değerlendirilmedi').click(); await flags.nth(1).getByText('Yok').click(); await flags.nth(2).getByText('Yok').click()
  await page.getByRole('group', { name: 'Uygunluk kararı' }).getByText('Uygun', { exact: true }).click()
  await expect(page.getByRole('button', { name: 'İmzala ve kaydet' })).toBeDisabled(); await shot(page, 'doktor-nokta0')
  await flags.nth(0).getByText('Yok').click(); await page.getByRole('button', { name: 'İmzala ve kaydet' }).click()
  await expect(page.getByText(/Hasta kabulü bekleniyor/)).toBeVisible()

  const p = await patient()
  await p.post('/preferences', { choice: 'ACCEPT' }); await p.learn(1, ['M1-D1', 'M1-D2', 'M1-D3', 'M1-D3-S08']); await p.learn(2, ['M2-PREP'])
  const { id } = await p.post('/diary-sessions', { purpose: 'BASELINE' }); await control(`/advance?ms=${11 * HOUR}`)
  const at = new Date((await (await control('/now')).json()).now)
  for (const [n, volumeMl] of [[0, 220], [1, null], [2, 310]] as const) await p.post(`/diary-sessions/${id}/events`, { clientEventId: randomUUID(), type: 'VOID', detail: { occurredAt: new Date(at.getTime() - n * HOUR).toISOString(), timeStatus: 'EXACT', volumeStatus: volumeMl === null ? 'NOT_MEASURED' : 'MEASURED', volumeMl } })
  await control(`/advance?ms=${13 * HOUR + 60_000}`)
  const p2 = await patient(); await p2.post(`/diary-sessions/${id}/submit`, { coverageConfirmed: true })

  await login(page, 5173, 'dr.sentetik'); await page.getByRole('link', { name: 'Kontroller', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'İnceleme gerekenler' })).toBeVisible(); await shot(page, 'doktor-kontroller')
  await page.getByRole('row', { name: /Check-in 1/ }).getByRole('link', { name: 'Kontrolü aç' }).click()
  await page.getByRole('button', { name: 'İncelemeyi başlat' }).click()
  await page.getByText('Planı yayımla', { exact: true }).click(); await page.getByText('B • Koşullu basamaklar').click()
  await expect(page.getByLabel('Başlangıç aralığı (dakika)')).toHaveValue('') // never prefilled
  await page.getByLabel('Başlangıç aralığı (dakika)').fill('60'); await page.getByLabel('Üst sınır (dk)').fill('90'); await page.getByRole('button', { name: 'Basamakları değerlerden oluştur' }).click()
  await expect(page.getByLabel('Onaylanan basamaklar (dk, virgülle)')).toHaveValue('60, 75, 90')
  const now = new Date((await (await control('/now')).json()).now)
  await page.getByLabel('Geçerlilik başlangıcı').fill(local(now)); await page.getByLabel('Orta kontrol tarihi').fill(local(new Date(now.getTime() + 30 * 24 * HOUR)))
  await page.getByLabel('Gerekçe', { exact: true }).fill('Sentetik gerekçe'); await page.getByLabel('Hasta mesajı', { exact: true }).fill('Sentetik hasta mesajı')
  await shot(page, 'doktor-checkin1-karar')
  await page.getByRole('button', { name: 'Taslağı kaydet ve önizle' }).click(); await expect(page.getByRole('heading', { name: 'Hasta önizlemesi' })).toBeVisible(); await shot(page, 'doktor-onizleme')
  expect((await p2.view()).plan.current).toBeNull()

  await control('/fail-publish?on=1'); await page.getByRole('button', { name: 'Onayla ve yayımla' }).click()
  await expect(page.getByText(/imzalandı ama yayımlanamadı/)).toBeVisible(); await shot(page, 'doktor-yayin-hatasi'); expect((await p2.view()).plan.current).toBeNull()
  await control('/fail-publish?on=0'); await page.getByRole('button', { name: 'Yeniden dene' }).click()
  await expect(page.getByText('Geçerli plan: Sürüm 1')).toBeVisible()
  const v = await p2.view(); expect(v.plan.current).toMatchObject({ version: 1, currentIntervalMinutes: 60 }); expect(v.decisions).toHaveLength(1)

  await p2.post('/safety-declarations', { text: 'Sentetik bildirim' }); await page.reload()
  await expect(page.getByText(/Güvenlik bekletmesi açık/)).toBeVisible(); await shot(page, 'doktor-erken-inceleme')
  expect((await p2.view()).block).toBe('SAFETY_HOLD')

  await page.getByRole('link', { name: 'Kontroller', exact: true }).click(); await page.getByRole('row', { name: /Erken inceleme/ }).getByRole('link', { name: 'Kontrolü aç' }).click()
  await page.getByRole('button', { name: 'İncelemeyi başlat' }).click(); await page.getByText('Güncelle', { exact: true }).click()
  const change = page.getByRole('group', { name: 'Değişikliğin türü' }), save = page.getByRole('button', { name: 'Taslağı kaydet ve önizle' })
  await expect(change.getByRole('radio')).toHaveCount(3); await expect(change.getByRole('radio', { checked: true })).toHaveCount(0) // the app proposes no direction
  await page.getByText('A • Sabit aralık').click(); await page.getByLabel('Başlangıç aralığı (dakika)').fill('75')
  await page.getByLabel('Geçerlilik başlangıcı').fill(local(now)); await page.getByLabel('Orta kontrol tarihi').fill(local(new Date(now.getTime() + 30 * 24 * HOUR)))
  await page.getByText('Sürsün', { exact: true }).click(); await page.getByLabel('Gerekçe', { exact: true }).fill('Sentetik gerekçe'); await page.getByLabel('Hasta mesajı', { exact: true }).fill('Sentetik hasta mesajı')
  await expect(save).toBeDisabled(); await change.getByText('İlerlet', { exact: true }).click(); await shot(page, 'doktor-karar-turu'); await save.click()
  await page.getByRole('button', { name: 'Onayla ve yayımla' }).click(); await expect(page.getByText(/Açık güvenlik bekletmesi var/)).toBeVisible() // safety first
  expect((await p2.view()).plan.upcoming).toBeNull()
})

test('klinik giriş kartı: hasta eklenir, karttaki kod ve telefona gelen şifre ile hesabını açar, doktor hastayı görür', async ({ page }) => {
  const send = async (path: string, body: object) => { const r = await fetch(API + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() } }
  await login(page, 5174, 'yonetici')
  const add = page.getByRole('button', { name: 'Hastayı ekle ve kart oluştur' })
  await page.getByLabel('Ad soyad').fill('Sentetik Kart Hastası'); await page.getByLabel('Cep telefonu').first().fill('0212 000 00 00'); await page.getByLabel('Hasta kullanıcı adı').fill('kart.hastasi'); await page.getByLabel('Hasta kayıt kimliği').fill('SENTETIK-KART')
  await expect(add).toBeDisabled(); await page.getByLabel('Cep telefonu').first().fill('0510 000 00 02'); await add.click()
  const card = page.locator('.access-card'); await expect(card.getByRole('img', { name: 'Giriş karekodu' })).toBeVisible(); await shot(page, 'yonetim-giris-karti')
  const code = (await card.getByText(/^[2-9A-Z]{5}-[2-9A-Z]{5}$/).textContent())!, row = page.getByRole('row', { name: /kart\.hastasi/ }); await expect(row.getByText('Kart bekliyor')).toBeVisible()
  await page.emulateMedia({ media: 'print' }); await expect(page.getByRole('heading', { name: 'Hekim yetkileri' })).toBeHidden(); await expect(card.getByText(code)).toBeVisible(); await page.screenshot({ path: 'docs/evidence/screens/yonetim-giris-karti-baski.png' }); await page.emulateMedia({ media: 'screen' })

  const c = await send('/auth/invite/challenge', { code }), { otp } = await (await control('/otp')).json(); expect(otp).toMatchObject({ phone: '+905100000002', channel: 'WHATSAPP' })
  expect((await send('/auth/invite/complete', { code, challengeId: c.body.challengeId, otp: otp.code, password: 'sentetik-sifre-1' })).status).toBe(200)
  expect((await send('/auth/session', { subject: 'kart.hastasi', code: 'sentetik-sifre-1', client: 'mobile', role: 'PATIENT' })).status).toBe(200)
  await page.reload(); await expect(row.getByText('Giriş yapabiliyor')).toBeVisible(); await expect(card).toHaveCount(0); await expect(page.getByText(code)).toHaveCount(0)
  await login(page, 5173, 'dr.sentetik'); await page.getByRole('link', { name: 'Hastalar' }).click()
  await expect(page.getByRole('row', { name: /Sentetik Kart Hastası/ }).getByRole('button', { name: 'Nokta 0’ı başlat' })).toBeVisible()
})

test('yönetici klinik veri görmez, klinik işlem yapamaz; engelli içerik ve kapsam dışı özellik kilitli', async ({ page }) => {
  await login(page, 5174, 'yonetici'); await expect(page.getByRole('heading', { name: 'Hekim yetkileri' })).toBeVisible(); await expect(page.getByText('Sentetik Hasta B')).toHaveCount(0); await shot(page, 'yonetim-kurum')
  await page.getByRole('link', { name: 'İçerik', exact: true }).click(); await expect(page.getByText('Klinik onay bekliyor').first()).toBeVisible(); await shot(page, 'yonetim-icerik')
  const search = page.getByRole('searchbox', { name: 'İçerik ara' })
  await search.fill('m1-d1')
  await expect(page.getByRole('row')).toHaveCount(2)
  const preview = page.getByRole('button', { name: /sürüm 1 önizle/ })
  await preview.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Dil kararı bekleyen satır 151')).toBeVisible()
  await expect(dialog.getByText(/Kaynak Ekran Metinleri/).first()).toBeVisible()
  await shot(page, 'yonetim-icerik-onizleme')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(preview).toBeFocused()
  await page.getByLabel('Modül', { exact: true }).selectOption('2')
  await expect(page.getByText('Filtrelere uygun içerik bulunamadı.')).toBeVisible()
  await page.getByRole('button', { name: 'Temizle' }).click()
  await page.getByLabel('Yayın engeli', { exact: true }).selectOption('LANGUAGE_REVIEW')
  await expect(page.getByRole('row', { name: /M2-PREP/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /M4-CORE/ })).toHaveCount(0)
  await page.setViewportSize({ width: 360, height: 800 })
  await page.getByRole('button', { name: /Klinik onay bekliyor/ }).first().click()
  await expect(dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).resolves.toBe(true)
  await dialog.getByRole('button', { name: 'Önizlemeyi kapat' }).click()
  await expect(dialog).toHaveCount(0)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByRole('link', { name: 'Yayın', exact: true }).click(); await expect(page.getByRole('row', { name: /CONTINUE_PROGRAM/ }).getByText('Kilitli')).toBeVisible(); await shot(page, 'yonetim-yayin')
  await page.getByRole('link', { name: 'Denetim' }).click(); await expect(page.getByRole('row').nth(1)).toBeVisible()
  expect(await page.evaluate(async () => (await fetch('/api/v1/clinician/queue')).status)).toBe(403)
  expect(await page.evaluate(() => JSON.stringify([localStorage, document.cookie]))).toBe('[{},""]')
  await page.goto('http://127.0.0.1:5173/'); await expect(page.getByRole('button', { name: 'Giriş yap' })).toBeVisible() // an admin session opens no doctor surface
})
