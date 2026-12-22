import type { VercelRequest, VercelResponse } from '@vercel/node'

interface PlaceReview {
  author_name: string
  profile_photo_url?: string
  rating: number
  relative_time_description: string
  text: string
  time: number
}

interface PlaceDetailsResult {
  name?: string
  rating?: number
  user_ratings_total?: number
  reviews?: PlaceReview[]
  url?: string
}

interface OfficeConfig {
  key: string
  label: string
  placeId: string
}

const OFFICES: OfficeConfig[] = [
  { key: 'swat', label: 'Swat Office', placeId: 'ChIJ4dby-MEi3DgRf_j4YAW08h4' },
  { key: 'islamabad', label: 'Islamabad Office', placeId: 'ChIJW9vXIWy-3zgRj8iWa-5hWGk' }
]

function writeReviewUrl(placeId: string): string {
  return `https://search.google.com/local/writereview?placeid=${placeId}`
}

function mapsUrl(placeId: string): string {
  return `https://www.google.com/maps/place/?q=place_id:${placeId}`
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS')

  if (req.method === 'OPTIONS') {
    return res.status(200).end()
  }

  // Cache at the edge so we don't call the Google Places API on every page view.
  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400')

  const apiKey = process.env.GOOGLE_PLACES_API_KEY
  const offices = OFFICES.map((o) => ({
    ...o,
    writeReviewUrl: writeReviewUrl(o.placeId),
    mapsUrl: mapsUrl(o.placeId)
  }))

  if (!apiKey) {
    return res.status(200).json({
      success: false,
      configured: false,
      message: 'GOOGLE_PLACES_API_KEY is not set on the server. Add it in Vercel Project Settings > Environment Variables to enable live Google reviews.',
      offices,
      reviews: [],
      rating: null,
      totalReviews: null
    })
  }

  try {
    const results = await Promise.all(
      OFFICES.map(async (office) => {
        const url =
          `https://maps.googleapis.com/maps/api/place/details/json` +
          `?place_id=${encodeURIComponent(office.placeId)}` +
          `&fields=name,rating,user_ratings_total,reviews,url` +
          `&reviews_sort=newest` +
          `&key=${encodeURIComponent(apiKey)}`

        const response = await fetch(url)
        const data = (await response.json()) as { status: string; result?: PlaceDetailsResult }

        if (data.status !== 'OK' || !data.result) {
          console.warn(`[Google Reviews] ${office.label} lookup failed:`, data.status)
          return { office, result: null as PlaceDetailsResult | null }
        }

        return { office, result: data.result }
      })
    )

    const reviews = results.flatMap(({ office, result }) =>
      (result?.reviews || []).map((r) => ({
        office: office.label,
        officeKey: office.key,
        author: r.author_name,
        profilePhoto: r.profile_photo_url || null,
        rating: r.rating,
        text: r.text,
        relativeTime: r.relative_time_description,
        time: r.time
      }))
    )

    // Newest first across both offices
    reviews.sort((a, b) => b.time - a.time)

    const ratedResults = results.filter((r) => r.result && typeof r.result.rating === 'number')
    const totalReviews = ratedResults.reduce((sum, r) => sum + (r.result!.user_ratings_total || 0), 0)
    const weightedRating = ratedResults.length
      ? ratedResults.reduce((sum, r) => sum + (r.result!.rating || 0) * (r.result!.user_ratings_total || 1), 0) /
        Math.max(
          1,
          ratedResults.reduce((sum, r) => sum + (r.result!.user_ratings_total || 1), 0)
        )
      : null

    return res.status(200).json({
      success: true,
      configured: true,
      fetchedAt: new Date().toISOString(),
      rating: weightedRating ? Math.round(weightedRating * 10) / 10 : null,
      totalReviews: totalReviews || null,
      reviews,
      offices
    })
  } catch (err: unknown) {
    console.error('[Google Reviews Error]', err)
    const errorMsg = err instanceof Error ? err.message : 'Unknown error fetching Google reviews'
    return res.status(200).json({
      success: false,
      configured: true,
      message: errorMsg,
      offices,
      reviews: [],
      rating: null,
      totalReviews: null
    })
  }
}
