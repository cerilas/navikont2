// Run `node scripts/brand.mjs` with Playwright Chromium and ImageMagick installed.
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const root = join(import.meta.dirname, '..')
const mobile = 'apps/patient-mobile'
const ios = `${mobile}/ios/Runner/Assets.xcassets`
const android = `${mobile}/android/app/src/main/res`
const patient = {
  colors: ['#11a99c', '#087a78', '#074655'], highlight: '#a1ffdf',
  detail: '<path d="M74 11C76.4 20.6 78.4 22.6 88 25C78.4 27.4 76.4 29.4 74 39C71.6 29.4 69.6 27.4 60 25C69.6 22.6 71.6 20.6 74 11Z"/>',
}
const doctor = {
  colors: ['#408afa', '#215fce', '#113578'], highlight: '#adf3ff',
  detail: '<path d="M74 16V34M65 25H83" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round"/>',
}
const admin = {
  colors: ['#9472ee', '#6343bd', '#33236e'], highlight: '#e6d4ff',
  detail: [62, 76].flatMap(x => [14, 28].map(y => `<rect x="${x}" y="${y}" width="10" height="10" rx="3"/>`)).join(''),
}

function mark({colors, highlight, detail}, {square = false, foreground = false} = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100">
  <defs>
    <linearGradient id="tile" x2="0.6" y2="1">
      <stop stop-color="${colors[0]}"/><stop offset=".54" stop-color="${colors[1]}"/><stop offset="1" stop-color="${colors[2]}"/>
    </linearGradient>
    <linearGradient id="ribbon" x1="0.25" y1=".9" x2="0.85" y2=".3" gradientUnits="objectBoundingBox">
      <stop stop-color="${highlight}"/><stop offset=".42" stop-color="white"/><stop offset="1" stop-color="white"/>
    </linearGradient>
  </defs>
  ${foreground ? '' : `<rect width="100" height="100" rx="${square ? 0 : 24}" fill="url(#tile)"/>`}
  <g transform="${foreground ? 'translate(15 15) scale(.7)' : 'translate(0 0)'}">
    <path d="M26 75V35C26 24 37 22 42.5 32L58 65C63 76 74 76 74 65V50" fill="none" stroke="url(#ribbon)" stroke-width="15" stroke-linecap="round"/>
    <g color="${highlight}" fill="currentColor">${detail}</g>
  </g>
</svg>\n`
}

function save(file, data) {
  const path = join(root, file)
  mkdirSync(dirname(path), {recursive:true})
  writeFileSync(path, data)
}

const browser = await chromium.launch({executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH})
try {
  const page = await browser.newPage()
  async function png(file, svg, size, opaque = false) {
    const data = await page.evaluate(async ({svg, size, opaque}) => {
      const img = new Image()
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
      await img.decode()
      const scale = size <= 256 ? 4 : 1
      const big = document.createElement('canvas')
      big.width = big.height = size * scale
      big.getContext('2d').drawImage(img, 0, 0, big.width, big.height)
      const out = document.createElement('canvas')
      out.width = out.height = size
      const ctx = out.getContext('2d', { alpha: !opaque })
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(big, 0, 0, size, size)
      return out.toDataURL().split(',')[1]
    }, {svg, size, opaque})
    // Canvas exports RGBA even with an opaque context. App Store icons must be RGB.
    const bytes = Buffer.from(data, 'base64')
    save(file, opaque ? execFileSync('magick', ['png:-', '-alpha', 'off', '-strip', 'png24:-'], {input:bytes}) : bytes)
  }
  for (const [app, variant] of [['doctor-web',doctor],['admin-web',admin]]) {
    save(`apps/${app}/public/navikont.svg`, mark(variant))
    await png(`apps/${app}/public/apple-touch-icon.png`, mark(variant, {square:true}), 180, true)
  }
  const tile = mark(patient)
  const full = mark(patient, {square:true})
  await png(`${mobile}/assets/brand/navikont.png`, tile, 192)
  const catalogue = JSON.parse(readFileSync(join(root,ios,'AppIcon.appiconset/Contents.json'),'utf8'))
  for (const {filename, size, scale} of new Map(catalogue.images.map(i => [i.filename, i])).values()) {
    await png(`${ios}/AppIcon.appiconset/${filename}`, full, parseFloat(size) * parseFloat(scale), true)
  }
  for (const scale of [1,2,3]) {
    await png(`${ios}/LaunchImage.imageset/LaunchImage${scale === 1 ? '' : `@${scale}x`}.png`, tile, 88 * scale)
  }
  for (const [density, scale] of Object.entries({mdpi:1, hdpi:1.5, xhdpi:2, xxhdpi:3, xxxhdpi:4})) {
    await png(`${android}/mipmap-${density}/ic_launcher.png`, tile, 48 * scale)
    await png(`${android}/drawable-${density}/navikont_foreground.png`, mark(patient,{foreground:true}), 108 * scale)
    await png(`${android}/drawable-${density}/navikont_launch.png`, tile, 88 * scale)
  }
} finally {
  await browser.close()
}
