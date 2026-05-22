# Editorial Home Decor — Blogger Theme Setup Guide

A premium Blogger theme inspired by `too-much-time.com`: clean editorial
2-column layout, mega-menu navigation, curated homepage sections, and
Pinterest "Save" hover buttons on every thumbnail.

---

## 1. Install the theme

1. Sign in to [Blogger](https://www.blogger.com/) and open your blog.
2. In the left sidebar, click **Theme**.
3. Click the **down-arrow** next to **CUSTOMIZE**, then **Restore / Backup** (modern UI: "Backup / Restore").
4. (Optional but recommended) **Back up** your current theme first.
5. Click **Upload** and select `theme.xml`.
6. Save. Refresh your blog — the new theme is live.

If Blogger rejects the upload, open `theme.xml` in any text editor, copy
**all** content, then paste into **Theme → Edit HTML** and click **Save**.

---

## 2. Set up labels (categories) to match the navigation

The mega-menu links to Blogger label-search URLs. To populate the menu,
tag posts with **exactly these labels** (case and spacing matter):

### Home and Garden
- `Home Organization`
- `Houseplants & Care`
- `Indoor Gardening`
- `Maintenance & Care`
- `Outdoor Landscaping`
- `Outdoor Living Spaces`
- `Vegetable & Herb Gardens`

### Ideas by Rooms
- `Kitchen`
- `Bedroom`
- `Bathroom`
- `Living Room`
- `Dining Room`
- `Laundry Room`
- `Entryway & Hallway`
- `Kids Room`
- `Home Office`

### Home Decor Ideas
- `Interior Decor`
- `Fireplace Ideas`
- `Trending Ideas`
- `Furniture & Layout`

### Other
- `Blog`

### Curated homepage sections
The homepage pulls 6 posts from each of these labels (you can change
which ones in the XML — see "Customizing homepage sections" below):
- `Trending Ideas`
- `Fireplace Ideas`
- `Bedroom`
- `Kitchen`
- `Living Room`
- `Outdoor Living Spaces`

> **How posts get pulled.** Each homepage section uses the public
> Blogger JSON feed (`/feeds/posts/default/-/LABEL?alt=json&max-results=6`)
> to fetch posts dynamically. As soon as you publish a post under one
> of those labels with a featured image, it appears on the homepage.

---

## 3. Add your logo

1. Blogger Dashboard → **Layout**.
2. Click the **Logo** widget at the top of the layout.
3. Choose **From your computer** and upload a logo image (recommended
   height: 60–80px, transparent PNG).
4. Save and refresh.

If you do not upload a logo image, your blog title will display in
Playfair Display as a text logo.

---

## 4. Set the About Me photo and bio

1. Blogger Dashboard → **Layout**.
2. In the right sidebar, click **About Me** (HTML widget) → **Edit**.
3. The default content looks like:
   ```html
   <div class="about-widget">
     <img src="https://via.placeholder.com/200x200.png?text=Your+Photo" alt="Author photo"/>
     <div class="greet">Welcome!</div>
     <p>Hi, I'm [Your Name]. I share home decor ideas, garden tips,
        and room inspiration to help you create a home you love.</p>
     <a class="more-link" href="/p/about.html">More about me &rarr;</a>
   </div>
   ```
4. Replace the `src` of the `<img>` tag with **your own photo URL**
   (upload via Blogger > Posts > New Post > insert image, copy URL,
   then discard the draft).
5. Replace the bio text and the "More about me" link with your own.
6. Save.

---

## 5. Pinterest Save button — already enabled

The Pinterest Save button is **on by default** for:

- Every post thumbnail on the homepage curated grids
- Every post thumbnail on category / archive pages
- Every post thumbnail in the related-posts grid
- The featured image on each individual post page
- Every image inside the post body (auto-decorated by JavaScript)

**No Pinterest SDK required** — buttons use the official
`pinterest.com/pin/create/button/` URL with the post URL, image URL,
and title pre-filled.

**Behavior:**
- Desktop: the red Pinterest "P" appears on hover, top-right of each image.
- Mobile / touch screens: the button is always visible (hover does not
  exist on touch).

To **disable** the Pinterest button site-wide, open Theme → Edit HTML
and add this CSS inside the `<b:skin>` block:
```css
.pinterest-save-btn { display: none !important; }
```

---

## 6. Customize the footer

1. Layout → footer widgets.
   - **About** (HTML): the short blurb in column 1.
   - **Quick Links** (LinkList): Contact / Privacy / etc. Edit the
     URLs inline.
   - **Follow** (HTML): the social icons. Replace `YOURUSER` in the
     three URLs with your real handles for Pinterest, Instagram, and
     Facebook.

The copyright year auto-updates via JavaScript.

---

## 7. Customizing the homepage sections

The 6 curated sections live inside `theme.xml` in the `homepageSections`
includable. Each section looks like:

```xml
<section class='curated-section'>
  <div class='sec-head'>
    <h2>Section Title Goes Here</h2>
    <p class='sec-desc'>One- or two-line description.</p>
  </div>
  <div class='curated-grid' data-grid='LABEL_NAME'>
    <div class='pin-card pin-skeleton thumb-wrap'/>
    <div class='pin-card pin-skeleton thumb-wrap'/>
    <div class='pin-card pin-skeleton thumb-wrap'/>
  </div>
  <p class='see-more'>
    <a expr:href='data:blog.homepageUrl + "search/label/LABEL_NAME"'>
      See more &#8594;
    </a>
  </p>
</section>
```

To **add, remove, or reorder** sections, copy/edit one of these blocks.
The `data-grid` attribute is the Blogger label that drives the section.
Change the H2 and description to match.

To **change the number of posts** per section (default 6), edit the
JavaScript at the bottom of `theme.xml` and change `max-results=6` →
`max-results=N` in two places (`loadCuratedSection` and `related`).

---

## 8. Google Analytics

The Analytics snippet is included as a comment in `<head>`. To enable:

1. Theme → Edit HTML.
2. Find the block starting with `<!-- Google Analytics`.
3. Uncomment the two `<script>` tags and replace **all three**
   `G-XXXXXXX` with your real Measurement ID.
4. Save.

---

## 9. Comments

The theme uses **Blogger's native threaded comments** by default.
To switch to Disqus:

1. Theme → Edit HTML.
2. Locate `<b:include data='post' name='threaded-comments'/>` inside
   the `comments` includable.
3. Replace it with your Disqus universal embed snippet (paste the
   `<div id="disqus_thread"></div>` and the script block).

---

## 10. Favicon

Settings → Basic → **Favicon** → Upload (recommended 32x32 or 64x64 PNG).
The theme automatically injects it via `data:blog.blogspotFaviconUrl`.

---

## Tech / dependencies used

| Asset | Purpose | Source |
|---|---|---|
| Playfair Display (400, 600, 700, 800) | Headings | Google Fonts |
| Lato (300, 400, 700) | Body text | Google Fonts |
| Pinterest Save endpoint | Pin a post | `pinterest.com/pin/create/button/` |
| Blogger JSON feed | Curated homepage sections + related posts | Native to your blog |
| Schema.org JSON-LD | Article + WebSite SEO | Inline in `<head>` |

**No external CDN scripts, no jQuery, no Pinterest SDK** — just one
self-contained `<script>` block in the theme. Google Fonts are
preconnected for performance and images use native `loading="lazy"`.

---

## Recommended Blogger settings

- **Settings → Posts → Show at most**: `8` posts per page (controls
  archive/label pagination).
- **Settings → Comments → Comment location**: Embedded.
- **Settings → Meta tags → Enable search description**: ON
  (the theme reads `data:blog.metaDescription`).
- **Settings → Crawlers and indexing → Enable custom robots.txt**: ON,
  if you want fine-grained SEO control.

---

## Browser support

Tested layout: Chrome, Edge, Safari, Firefox (last 2 versions),
mobile Safari, Chrome Android. Uses `aspect-ratio`, CSS Grid, and
`IntersectionObserver` (with a graceful fallback).

---

## Need to tweak something?

Everything is in **one file**: `theme.xml`. Edits go through
**Theme → Edit HTML** in Blogger. Section structure:

| Lines (approx) | What it controls |
|---|---|
| `<head>` | Meta tags, fonts, schema |
| `<b:skin>` | All theme CSS |
| `<header class='site-header'>` | Logo + mega menu |
| `<b:widget id='Blog1'>` | Homepage / post / archive logic |
| `<aside class='sidebar'>` | Sidebar widgets |
| `<footer class='site-footer'>` | Footer columns |
| `<script>` at bottom | Curated feeds, Pinterest overlays, mobile nav |

Happy decorating!
