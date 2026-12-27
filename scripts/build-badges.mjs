// Refresh the small README badges that are served from this repository.
//
// Keeping the SVG files in assets/badges makes the README independent of a
// third-party image host that may be unavailable in a reader's network. Run
// this before publishing a release (or whenever the visible download/star
// counts should be updated):
//
//   node scripts/build-badges.mjs
//   node scripts/build-badges.mjs --downloads 8746 --stars 9
//
// Without the overrides it reads the public GitHub repository and release
// assets. The optional GITHUB_TOKEN is only sent to api.github.com and is
// never printed or written to a badge.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const REPOSITORY = 'Plocr/dsh-commandcode'

function numericOverride(name) {
  const index = process.argv.indexOf(`--${name}`)
  if (index === -1) return undefined
  const value = process.argv[index + 1]
  if (!/^\d+$/.test(String(value))) throw new Error(`--${name} must be a non-negative integer`)
  return Number(value)
}

async function getJson(url) {
  const response = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'dsh-commandcode-badge-builder',
      ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
    },
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`GitHub HTTP ${response.status} for ${url}`)
  return response.json()
}

async function allReleaseDownloads() {
  let total = 0
  let page = 1
  for (;;) {
    const url = `https://api.github.com/repos/${REPOSITORY}/releases?per_page=100&page=${page}`
    const releases = await getJson(url)
    if (!Array.isArray(releases)) throw new Error('GitHub returned an unexpected releases payload')
    for (const release of releases) {
      for (const asset of release.assets ?? []) {
        if (Number.isSafeInteger(asset.download_count) && asset.download_count >= 0) total += asset.download_count
      }
    }
    if (releases.length < 100) return total
    page += 1
  }
}

async function repositoryStars() {
  const repo = await getJson(`https://api.github.com/repos/${REPOSITORY}`)
  if (!Number.isSafeInteger(repo.stargazers_count) || repo.stargazers_count < 0) {
    throw new Error('GitHub returned an unexpected star count')
  }
  return repo.stargazers_count
}

function compactCount(value) {
  const n = Math.max(Math.trunc(value), 0)
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`
  return String(n)
}

function exactCount(value) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

function xml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function badge({ label, value, labelColor, valueColor, title }) {
  // Safe sans-serif advance estimate; a little extra width is preferable to
  // clipping a badge on a font that renders wider than Verdana.
  const halfWidth = (text) => Math.ceil(Array.from(String(text)).reduce((sum, char) => sum + (char === ' ' ? 4 : 6.6), 0) + 12)
  const left = halfWidth(label)
  const right = halfWidth(value)
  const width = left + right
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" viewBox="0 0 ${width} 20" role="img" aria-label="${xml(label)}: ${xml(value)}">`,
    `  <title>${xml(title ?? `${label}: ${value}`)}</title>`,
    `  <rect width="${left}" height="20" fill="${labelColor}"/>`,
    `  <rect x="${left}" width="${right}" height="20" fill="${valueColor}"/>`,
    '  <g fill="#FFFFFF" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11" text-anchor="middle">',
    `    <text x="${left / 2}" y="14">${xml(label)}</text>`,
    `    <text x="${left + right / 2}" y="14">${xml(value)}</text>`,
    '  </g>',
    '</svg>',
    '',
  ].join('\n')
}

const downloads = numericOverride('downloads') ?? await allReleaseDownloads()
const stars = numericOverride('stars') ?? await repositoryStars()
const labelColor = '#18181B'
const indigo = '#4B36D9'
const slate = '#3F3F46'
const green = '#2EA043'

const badges = [
  {
    file: 'release.svg', label: 'release', value: `v${pkg.version}`, labelColor, valueColor: indigo,
    title: `Command Code for DSH ${pkg.version}`,
  },
  {
    file: 'downloads.svg', label: 'Release assets', value: compactCount(downloads), labelColor, valueColor: green,
    title: `GitHub Release asset downloads: ${exactCount(downloads)} (includes checksum files; not the dsh-market installation count)`,
  },
  {
    file: 'stars.svg', label: 'stars', value: compactCount(stars), labelColor, valueColor: indigo,
    title: `GitHub stars for ${REPOSITORY}: ${exactCount(stars)}`,
  },
  {
    file: 'dsh.svg', label: 'DSH', value: '0.3 / 0.4', labelColor, valueColor: indigo,
    title: 'DSH 0.3 from 0.3.0-rc.2 and the 0.4 prerelease line',
  },
  {
    file: 'dsh-go.svg', label: 'dsh-go', value: 'native UI', labelColor, valueColor: indigo,
    title: 'Native usage strip and panel for the DSH Go community client',
  },
  {
    file: 'market.svg', label: 'dsh-market', value: 'listed', labelColor, valueColor: slate,
    title: 'Listed in the community plugin catalog; the catalog exposes no per-plugin download count',
  },
  {
    file: 'license.svg', label: 'license', value: pkg.license, labelColor, valueColor: slate,
    title: `License: ${pkg.license}`,
  },
]

const directory = resolve(root, 'assets/badges')
mkdirSync(directory, { recursive: true })
for (const item of badges) writeFileSync(resolve(directory, item.file), badge(item), 'utf8')
process.stdout.write(`wrote ${badges.length} badges: version ${pkg.version}, Release asset downloads ${exactCount(downloads)}, stars ${exactCount(stars)}\n`)
