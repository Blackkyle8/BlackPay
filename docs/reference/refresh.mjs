#!/usr/bin/env node
// Re-captures the reference library's images from docs/reference/sources.json.
//
//   node docs/reference/refresh.mjs                 every source
//   node docs/reference/refresh.mjs vercel-git      only ids starting with this
//   node docs/reference/refresh.mjs --text DIR      also dump each page's text to DIR (for writing notes)
//
// For each source it saves
//   <vendor>/img/<id>.page.webp      full-page screenshot of the public docs page (cropped to MAX_PAGE_HEIGHT)
//   <vendor>/img/<id>-N.webp         the product screenshots embedded in the page (light variants only)
// and rewrites <vendor>/img/manifest.json (file → source page, original image URL, alt text, date).
//
// Needs Playwright (preinstalled globally here; PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers) and
// ImageMagick `convert` with WebP. Goes through HTTPS_PROXY when set. Never logs in anywhere.

import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, mkdtempSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'

const HERE = dirname(fileURLToPath(import.meta.url))
const MAX_PAGE_HEIGHT = 9000 // px of the page screenshot kept (docs pages can be 30k px tall)
const PAGE_WIDTH = 1200
const IMAGE_MAX_WIDTH = 1600
const MIN_IMAGE_WIDTH = 360 // smaller pictures are icons and logos

function loadPlaywright() {
  const require = createRequire(import.meta.url)
  const tries = ['playwright', '/opt/node22/lib/node_modules/playwright', '/opt/node-tools/node_modules/playwright']
  for (const name of tries) {
    try {
      return require(name)
    } catch {}
  }
  throw new Error('playwright not found; install it or set NODE_PATH')
}

function toWebp(input, output, { maxWidth, maxHeight, quality }) {
  const args = [input + '[0]', '-strip']
  if (maxHeight) args.push('-crop', `x${maxHeight}+0+0`, '+repage')
  args.push('-resize', `${maxWidth}x>`, '-quality', String(quality), output)
  execFileSync('convert', args)
}

const argv = process.argv.slice(2)
let textDir = null
const filters = []
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i] === '--text') textDir = argv[++i]
  else filters.push(argv[i])
}

const sources = JSON.parse(readFileSync(join(HERE, 'sources.json'), 'utf8')).sources
const selected = sources.filter((s) => filters.length === 0 || filters.some((f) => s.id.startsWith(f)))
const today = new Date().toISOString().slice(0, 10)
const scratch = mkdtempSync(join(tmpdir(), 'refshots-'))
if (textDir) mkdirSync(textDir, { recursive: true })

const { chromium } = loadPlaywright()
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy
const browser = await chromium.launch({ proxy: proxy ? { server: proxy } : undefined })
const context = await browser.newContext({ viewport: { width: PAGE_WIDTH, height: 900 }, colorScheme: 'light', locale: 'en-US' })

const manifests = {}
const manifestFor = (vendor) => {
  if (!manifests[vendor]) {
    const file = join(HERE, vendor, 'img', 'manifest.json')
    manifests[vendor] = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  }
  return manifests[vendor]
}

const failures = []
for (const source of selected) {
  const dir = join(HERE, source.vendor, 'img')
  mkdirSync(dir, { recursive: true })
  const manifest = manifestFor(source.vendor)
  for (const key of Object.keys(manifest)) if (manifest[key].source === source.id) delete manifest[key]
  const page = await context.newPage()
  try {
    const response = await page.goto(source.url, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    if (response && response.status() >= 400) throw new Error(`HTTP ${response.status()}`)
    await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {})
    // Cookie banners hide the top of the page.
    for (const label of ['Accept all', 'Accept All', 'Accept', 'Got it', 'Allow all']) {
      const button = page.getByRole('button', { name: label, exact: true })
      if (await button.count().catch(() => 0)) await button.first().click({ timeout: 2_000 }).catch(() => {})
    }
    // Lazy images load when scrolled to.
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 700) {
        window.scrollTo(0, y)
        await new Promise((r) => setTimeout(r, 120))
      }
      window.scrollTo(0, 0)
    })
    await page.waitForTimeout(1_500)

    if (source.page !== false) {
      const raw = join(scratch, `${source.id}.png`)
      await page.screenshot({ path: raw, fullPage: true })
      const out = `${source.id}.page.webp`
      toWebp(raw, join(dir, out), { maxWidth: PAGE_WIDTH, maxHeight: source.maxPageHeight ?? MAX_PAGE_HEIGHT, quality: 60 })
      manifest[out] = { source: source.id, page: source.url, kind: 'page', fetched: today }
    }

    const images = await page.evaluate((min) => {
      const root = document.querySelector('main, article, [role=main]') ?? document.body
      return [...root.querySelectorAll('img')]
        .filter((img) => img.naturalWidth >= min && !/\.svg(\?|$)/i.test(img.currentSrc || img.src))
        .map((img) => ({ src: img.currentSrc || img.src, alt: img.alt || '', width: img.naturalWidth }))
    }, MIN_IMAGE_WIDTH)
    const pattern = source.imageFilter ? new RegExp(source.imageFilter, 'i') : null
    const seen = new Set()
    let n = 0
    for (const image of images) {
      if (n >= (source.maxImages ?? 12)) break
      if (/[-_]dark[._-]|theme=dark|\/dark\//i.test(image.src)) continue
      if (pattern && !pattern.test(image.src)) continue
      const key = image.src.replace(/[?&](w|q|width|quality)=\d+/g, '')
      if (seen.has(key)) continue
      seen.add(key)
      const got = await context.request.get(image.src, { timeout: 30_000 }).catch(() => null)
      if (!got || !got.ok()) continue
      n += 1
      const raw = join(scratch, `${source.id}-${n}.bin`)
      writeFileSync(raw, await got.body())
      const out = `${source.id}-${n}.webp`
      try {
        toWebp(raw, join(dir, out), { maxWidth: IMAGE_MAX_WIDTH, quality: 78 })
        manifest[out] = { source: source.id, page: source.url, image: image.src, alt: image.alt, fetched: today }
      } catch {
        n -= 1
      }
    }

    if (textDir) {
      const text = await page.evaluate(() => (document.querySelector('main, article, [role=main]') ?? document.body).innerText)
      writeFileSync(join(textDir, `${source.id}.txt`), `${source.url}\n\n${text}\n\nIMAGES:\n${images.map((i) => `${i.src} | ${i.alt}`).join('\n')}\n`)
    }
    console.log(`ok   ${source.id}  (${n} images)`)
  } catch (error) {
    failures.push(source.id)
    console.log(`FAIL ${source.id}  ${source.url}  ${error instanceof Error ? error.message.split('\n')[0] : error}`)
  } finally {
    await page.close()
  }
}

for (const [vendor, manifest] of Object.entries(manifests)) {
  const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b)))
  writeFileSync(join(HERE, vendor, 'img', 'manifest.json'), JSON.stringify(sorted, null, 2) + '\n')
}
await browser.close()
rmSync(scratch, { recursive: true, force: true })
if (failures.length) {
  console.log(`\n${failures.length} source(s) failed: ${failures.join(', ')}`)
  process.exitCode = 1
}
