# FEATURE MAP — Public website (badgersupports.org)

Every page on the public website under its **exact on-screen name** — the `title`
the page itself carries in `content/pages/`. A name that is not in this map is
**flagged, never guessed**: if a brief or a build names a page that is not listed
here, stop and verify the name against `content/pages/` (or the live site) before
using it, and add the verified name to this map in the same build.

Seeded 7 December 2026 from `main` at `582434c9` (Workstream 5, board Q-1167).
Page names and paths: the `title` and `path` fields of `content/pages/*.json`
(49 pages). Header navigation labels: `content/site.json` (`nav`). Page purposes
and audiences live in `docs/PAGE-PURPOSE.md`, which this map does not replace;
routes' history and dispositions live in `content/routes.json`.

**Keeping it current is part of done** (see the definition of done in
`docs/README.md`): a build that adds, renames or removes a page updates this map in
the same branch.

---

## 1. Pages (49)

| Path | On-screen name |
|---|---|
| `/` | peer support at UW–Madison (the home page; its `<title>` carries no page name of its own) |
| `/about/what-we-do/` | What We Do |
| `/about/history/` | History of Badger Supports |
| `/about/our-team/` | Our Team |
| `/about/faq/` | Frequently Asked Questions |
| `/about/equity-belonging/` | Statement on Equity & Belonging |
| `/join/get-involved/` | Get Involved |
| `/join/peer-support-groups/` | Peer Support Groups |
| `/join/craft-nights/` | Craft Night Schedule |
| `/join/request-a-workshop/` | Request a Workshop |
| `/join/request-a-workshop/behind-the-workshop/navigating-housing/` | Behind the Workshop: Navigating Housing |
| `/join/request-a-workshop/behind-the-workshop/stress-management-self-care/` | Behind the Workshop: Stress Management & Self Care |
| `/join/request-a-workshop/behind-the-workshop/support-networks/` | Behind the Workshop: Building Support Networks |
| `/join/email-list/` | Join Our Email List |
| `/join/alumni/` | Badger Supports Alumni |
| `/request-a-program/` | Request a Program |
| `/initiatives/dogs-on-call/` | Dogs on Call |
| `/initiatives/housing-hub/` | Navigating Housing in Madison |
| `/initiatives/open-house/` | Open House — generated page; name from `docs/PAGE-PURPOSE.md` (no file in `content/pages/`) |
| `/initiatives/referral-cards/` | Resource Referral Cards |
| `/initiatives/ribbons/` | Ribbons |
| `/initiatives/student-activity-center/` | Student Activity Center |
| `/initiatives/university-square/` | University Square |
| `/resources/` | Resources |
| `/directions/` | Rooms and Directions |
| `/explore/` | Explore Campus |
| `/explore/bus-routes/` | Bus Routes |
| `/explore/classes/` | Discover Classes by Interest |
| `/explore/events/` | Campus Events |
| `/search/` | Search |
| `/staff/` | Staff Sign-In |
| `/operations/press/` | Press |
| `/operations/privacy-policy/` | Privacy Policy |
| `/operations/accessibility/` | Accessibility |
| `/crawlers/` | Crawlers |
| `/404.html` | Page Not Found |

### Forms pages — `/forms/…`

| Path | On-screen name |
|---|---|
| `/forms/email-list/` | Join Our Email List |
| `/forms/alumni-updates/` | Alumni Email Updates |
| `/forms/program-request/` | Request a Peer Support Group or Volunteer Training |
| `/forms/programming-feedback/` | Programming Feedback |
| `/forms/recommendation-letter/` | Letter of Referral / Recommendation Submission |
| `/forms/referral-card-survey/` | Resource Referral Card Design Survey |
| `/forms/resource-problem/` | Report a Problem |
| `/forms/resource-request/` | Badger Supports Resource Request Form |
| `/forms/resource-suggestion/` | Suggest a Resource |
| `/forms/resource-update/` | Suggest an Update |
| `/forms/staff-application/` | Badger Supports Staff Application |
| `/forms/volunteer-application/` | Badger Supports Volunteer Application |
| `/forms/wall-note/` | Leave a Note |
| `/forms/workshop-request/` | Workshop Request Form |

Form definitions (fields, open/closed state) live in `content/forms/`; whether a
form is open is a state, not a name, and is not recorded here.

## 2. Generated pages (patterns, not single files)

| Pattern | What it is |
|---|---|
| `/about/our-team/<slug>/` | One profile page per published team member, generated from Connect's public profiles (`content/routes.json`). The heading is the person's own name. |
| `/directions/<room>/` | One page per room/place, generated from the places content — e.g. `/directions/sac-mhh/`, which the header navigation labels “Mental Health Hub”. Room names come from the places content, not this map. |

## 3. Header navigation (exact labels, `content/site.json`)

- **About** — What We Do · History · Our Team · Mental Health Hub · FAQ
- **Programs** — Peer Support Groups · Craft Nights · Workshops · Request a Program
- **Initiatives** — Navigating Housing · Referral Cards · Ribbons · Dogs on Call · Hub Open House
- **Resources** (single link)
- **Join** — Get Involved · Email List · Alumni
- **Search** (single link)

Note where a navigation label differs from the page's own name — both are correct
in their place, and a build must use the one that matches the surface it touches:

| Navigation label | Page name |
|---|---|
| FAQ | Frequently Asked Questions |
| History | History of Badger Supports |
| Mental Health Hub | (room page under `/directions/`; the index page is “Rooms and Directions”) |
| Craft Nights | Craft Night Schedule |
| Workshops | Request a Workshop |
| Navigating Housing | Navigating Housing in Madison |
| Referral Cards | Resource Referral Cards |
| Hub Open House | Open House |
| Email List | Join Our Email List |
| Alumni | Badger Supports Alumni |

## Counts (seed, 7 December 2026)

- Pages named: **50** — 49 backed by `content/pages/*.json` (35 in §1, 14 forms
  pages) plus the generated Open House page — plus 2 generated patterns and the
  header navigation (6 top-level labels, 17 child labels). No entry is UNVERIFIED;
  the Open House page name is sourced from `docs/PAGE-PURPOSE.md` rather than a
  page file, as noted in its row.
