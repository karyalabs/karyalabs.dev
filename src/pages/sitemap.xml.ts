import { projects } from "../lib/data"

export function GET() {
  const maps = [
    "https://karyalabs.dev/hub-sitemap.xml",
    ...projects.filter((p) => p.sitemap).map((p) => `https://karyalabs.dev/${p.slug}/sitemap.xml`),
  ]
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${maps.map((url) => `  <sitemap><loc>${url}</loc></sitemap>`).join("\n")}
</sitemapindex>
`
  return new Response(xml, { headers: { "Content-Type": "application/xml" } })
}
