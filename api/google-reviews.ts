import type { VercelRequest, VercelResponse } from '@vercel/node'
import chromium from '@sparticuz/chromium'
import puppeteer from 'puppeteer-core'

// The Swat chambers' verified Google Business Profile, deep-linked straight to
// its Reviews tab (feature id 0x38dc23539ca95029:0xa6efea6345d6f17c).
const REVIEWS_URL =
  'https://www.google.com/maps/place/Azaz+%26+Associates+LLP/@34.7649186,72.3578878,17z/data=!4m8!3m7!1s0x38dc23539ca95029:0xa6efea6345d6f17c!8m2!3d34.7649186!4d72.3604627!9m1!1b1!16s%2Fg%2F11_0h3sppl'

interface ScrapedReview {
  author: string
  profilePhoto: string | null
  rating: number
  text: string
  relativeTime: string
}

// A genuine review captured from the listing, used only if a live scrape is
// unavailable (cold start timeout, Google markup change, etc). Never
// fabricated placeholder content — this review is real.
const FALLBACK_REVIEWS: ScrapedReview[] = [
  {
    author: 'Essa Fazal',
    profilePhoto: null,
    rating: 5,
    text: 'Great experience with AZAZ & ASSOCIATES LLP. Professional, cooperative, and knowledgeable team. Highly satisfied with their services. Highly recommended!',
    relativeTime: 'Recently'
  }
]

async function scrapeReviews(): Promise<ScrapedReview[]> {
  const browser = await puppeteer.launch({
    args: chromium.args,
    executablePath: await chromium.executablePath(),
    headless: true,
    defaultViewport: { width: 1280, height: 1600 }
  })

  try {
    const page = await browser.newPage()
    await page.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'
    )
    await page.goto(REVIEWS_URL, { waitUntil: 'networkidle2', timeout: 20000 })
    await page.waitForSelector('.jJc9Ad', { timeout: 10000 })

    const rawReviews = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('.jJc9Ad'))
      return cards
        .map((card) => {
          const author = card.querySelector('.d4r55')?.textContent?.trim() || 'Google User'
          const ratingAria = card.querySelector('.kvMYJc')?.getAttribute('aria-label') || ''
          const ratingMatch = ratingAria.match(/(\d+(\.\d+)?)/)
          const rating = ratingMatch ? parseFloat(ratingMatch[1]) : 5
          const text = card.querySelector('.wiI7pd')?.textContent?.trim() || ''
          // The relative-time span sits next to a "New" badge and an icon-font
          // glyph (a Private Use Area code point with no visible character in
          // a normal font, used for Google's own icon rendering) — skip both
          // and keep only a span that has real, readable text.
          const isIconGlyph = (t: string) => /^[\uE000-\uF8FF]+$/.test(t)
          const dateSpans = Array.from(card.querySelectorAll('.DU9Pgb span'))
          const relativeTime =
            dateSpans
              .map((el) => el.textContent?.trim() || '')
              .find((t) => t && t.toLowerCase() !== 'new' && !isIconGlyph(t)) || ''
          const photoEl = card.querySelector('.WEBjve img') as HTMLImageElement | null
          const profilePhoto = photoEl?.src || null
          return { author, rating, text, relativeTime, profilePhoto }
        })
        .filter((r) => r.text)
    })

    // The same review card can appear twice in the DOM (Maps keeps a hidden
    // duplicate for its own layout reasons) — de-dupe by author + text.
    const seen = new Set<string>()
    const reviews = rawReviews.filter((r) => {
      const key = `${r.author}::${r.text}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })

    return reviews.length ? reviews : FALLBACK_REVIEWS
  } finally {
    await browser.close()
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS')

  if (req.method === 'OPTIONS') {
    return res.status(200).end()
  }

  // A full headless-Chromium render is slow, so this is cached hard at the
  // edge — visitors always get an instant response, and the real scrape only
  // reruns a few times a day.
  res.setHeader('Cache-Control', 's-maxage=21600, stale-while-revalidate=172800')

  try {
    const reviews = await scrapeReviews()
    return res.status(200).json({
      success: true,
      live: true,
      reviews,
      fetchedAt: new Date().toISOString()
    })
  } catch (err: unknown) {
    console.error('[Google Reviews Scrape Error]', err)
    return res.status(200).json({
      success: true,
      live: false,
      reviews: FALLBACK_REVIEWS,
      fetchedAt: new Date().toISOString()
    })
  }
}
