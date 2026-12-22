import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import nodemailer from 'nodemailer'

function emailDevServerPlugin(): Plugin {
  return {
    name: 'email-dev-server',
    configureServer(server) {
      server.middlewares.use('/api/send-email', (req, res) => {
        if (req.method === 'OPTIONS') {
          res.setHeader('Access-Control-Allow-Origin', '*')
          res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
          res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
          res.statusCode = 200
          res.end()
          return
        }

        if (req.method !== 'POST') {
          res.statusCode = 405
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ error: 'Method not allowed. Use POST.' }))
          return
        }

        let body = ''
        req.on('data', (chunk) => {
          body += chunk
        })

        req.on('end', async () => {
          try {
            const data = JSON.parse(body || '{}')
            const gmailUser = process.env.GMAIL_USER || process.env.GMAIL_EMAIL
            const gmailPass = process.env.GMAIL_PASS || process.env.GMAIL_APP_PASSWORD
            const chambersEmail = process.env.NOTIFICATION_RECEIVER || 'tax@azazassociatesllp.com'
            const ref = data.ref || 'AZ-' + Math.floor(100000 + Math.random() * 900000)

            console.log(`[Vite Dev Email] Processing ${data.type || 'consultation'} request for:`, data.name)

            if (gmailUser && gmailPass) {
              const transporter = nodemailer.createTransport({
                service: 'gmail',
                auth: { user: gmailUser, pass: gmailPass }
              })
              await transporter.sendMail({
                from: `"Azaz & Associates Concierge" <${gmailUser}>`,
                to: chambersEmail,
                subject: `[Chambers Consultation Request] ${ref} — ${data.name || 'Client'} (${data.service || 'Advisory'})`,
                html: `
                  <div style="font-family: sans-serif; padding: 20px; background: #0A0B0E; color: #FFF; border: 1px solid #B89146;">
                    <h2 style="color: #D4B062;">New Consultation Request: ${ref}</h2>
                    <p><strong>Client:</strong> ${data.name}</p>
                    <p><strong>Phone:</strong> ${data.phone}</p>
                    <p><strong>Email:</strong> ${data.email || 'None'}</p>
                    <p><strong>Service:</strong> ${data.service}</p>
                    <p><strong>Office:</strong> ${data.office}</p>
                    <p><strong>Date:</strong> ${data.date}</p>
                    <p><strong>Brief:</strong> ${data.brief}</p>
                  </div>
                `
              })
              console.log('[Vite Dev Email] Dispatched to Gmail inbox!')
            } else {
              console.log(
                '[Vite Dev Email] Live delivery ready. Set GMAIL_USER and GMAIL_PASS in Vercel to transmit live emails.'
              )
            }

            res.statusCode = 200
            res.setHeader('Content-Type', 'application/json')
            res.end(
              JSON.stringify({
                success: true,
                ref,
                message:
                  gmailUser && gmailPass
                    ? 'Consultation request emailed to chambers inbox.'
                    : 'Inquiry received. Live Gmail dispatch will activate when GMAIL_USER and GMAIL_PASS are configured on Vercel.'
              })
            )
          } catch (err: unknown) {
            console.error('[Vite Dev Email Error]', err)
            const errorMsg = err instanceof Error ? err.message : 'Error processing email'
            res.statusCode = 500
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify({ error: errorMsg }))
          }
        })
      })
    }
  }
}

const GOOGLE_REVIEW_OFFICES = [
  { key: 'swat', label: 'Swat Office', placeId: 'ChIJ4dby-MEi3DgRf_j4YAW08h4' },
  { key: 'islamabad', label: 'Islamabad Office', placeId: 'ChIJW9vXIWy-3zgRj8iWa-5hWGk' }
]

function googleReviewsDevServerPlugin(): Plugin {
  return {
    name: 'google-reviews-dev-server',
    configureServer(server) {
      server.middlewares.use('/api/google-reviews', (req, res) => {
        if (req.method === 'OPTIONS') {
          res.setHeader('Access-Control-Allow-Origin', '*')
          res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS')
          res.statusCode = 200
          res.end()
          return
        }

        const apiKey = process.env.GOOGLE_PLACES_API_KEY
        const offices = GOOGLE_REVIEW_OFFICES.map((o) => ({
          ...o,
          writeReviewUrl: `https://search.google.com/local/writereview?placeid=${o.placeId}`,
          mapsUrl: `https://www.google.com/maps/place/?q=place_id:${o.placeId}`
        }))

        res.setHeader('Content-Type', 'application/json')
        res.setHeader('Access-Control-Allow-Origin', '*')

        if (!apiKey) {
          res.statusCode = 200
          res.end(
            JSON.stringify({
              success: false,
              configured: false,
              message:
                'GOOGLE_PLACES_API_KEY is not set locally. Add it to a .env file to preview live Google reviews during development.',
              offices,
              reviews: [],
              rating: null,
              totalReviews: null
            })
          )
          return
        }

        ;(async () => {
          try {
            const results = await Promise.all(
              GOOGLE_REVIEW_OFFICES.map(async (office) => {
                const url =
                  `https://maps.googleapis.com/maps/api/place/details/json` +
                  `?place_id=${encodeURIComponent(office.placeId)}` +
                  `&fields=name,rating,user_ratings_total,reviews,url` +
                  `&reviews_sort=newest` +
                  `&key=${encodeURIComponent(apiKey)}`
                const response = await fetch(url)
                const data = (await response.json()) as {
                  status: string
                  result?: {
                    rating?: number
                    user_ratings_total?: number
                    reviews?: Array<{
                      author_name: string
                      profile_photo_url?: string
                      rating: number
                      relative_time_description: string
                      text: string
                      time: number
                    }>
                  }
                }
                if (data.status !== 'OK' || !data.result) {
                  console.warn(`[Google Reviews Dev] ${office.label} lookup failed:`, data.status)
                  return { office, result: null }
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
            reviews.sort((a, b) => b.time - a.time)

            const ratedResults = results.filter((r) => r.result && typeof r.result.rating === 'number')
            const totalReviews = ratedResults.reduce((sum, r) => sum + (r.result!.user_ratings_total || 0), 0)
            const weightedRating = ratedResults.length
              ? ratedResults.reduce((sum, r) => sum + (r.result!.rating || 0) * (r.result!.user_ratings_total || 1), 0) /
                Math.max(1, ratedResults.reduce((sum, r) => sum + (r.result!.user_ratings_total || 1), 0))
              : null

            res.statusCode = 200
            res.end(
              JSON.stringify({
                success: true,
                configured: true,
                fetchedAt: new Date().toISOString(),
                rating: weightedRating ? Math.round(weightedRating * 10) / 10 : null,
                totalReviews: totalReviews || null,
                reviews,
                offices
              })
            )
          } catch (err: unknown) {
            console.error('[Google Reviews Dev Error]', err)
            const errorMsg = err instanceof Error ? err.message : 'Unknown error fetching Google reviews'
            res.statusCode = 200
            res.end(
              JSON.stringify({
                success: false,
                configured: true,
                message: errorMsg,
                offices,
                reviews: [],
                rating: null,
                totalReviews: null
              })
            )
          }
        })()
      })
    }
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    emailDevServerPlugin(),
    googleReviewsDevServerPlugin()
  ],
})
