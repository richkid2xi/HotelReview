# Revanta logic

This file is the source of truth for the product logic. If code conflicts with this file, this file wins. Revanta is a simple QR review tool for hotels, not a CRM or an issue tracker.

## 1. STRUCTURE

- Hotel > Zones > Spots (Room 204, Tennis court).
- A hotel signs up for a 30-day trial. It creates its own zones (Rooms, Restaurant, Spa, Sports) and spots.
- Rooms can be added in bulk with room ranges.
- Every spot has its own QR code, so staff know exactly where a review came from.

## 2. QUESTIONS AND TEMPLATES

- Staff create questions or use templates. Questions are assigned to a zone or to a specific spot. The hotel default is the fallback for a zone.
- A spot shows its zone's questions **plus** its own extra questions. Questions are additive, not an override.
- Templates: Room, Restaurant, Bar/Pool, Lobby, Spa, Gym, Events, General. A hotel can use a template, start blank, or save its own template. A template is copied when used.
- Question types: stars, yes/no, single choice, multiple choice, short text.
- Add, edit, reorder, delete, and set required. Show a question always, only for overall 1–3 stars, or only for overall 4–5 stars.
- Questions can be published, unpublished (draft changes), and edited. Publishing a zone or spot form creates a new version. Old reviews keep the wording they were answered with.
- Suggest a maximum of 6 questions per form. A zone form can be reset to the hotel default. A spot form can be removed, and the form can be copied to selected spots.

## 3. COLLECTION AND REFERENCE CODE

- Guest scans, sees hotel and spot, gives an overall 1–5 rating (always first and locked), then answers the published questions. Comment and contact are optional. No login.
- One review per device per spot every 6 hours. Inactive spots show a closed message. Reviews cannot be edited or deleted. All reviews count in analytics.
- Every review gets a unique, hard-to-guess reference code, for example `RV-7KQ2-M9XD`.
- The guest sees the code on a success screen and can open the status page (no login) to check whether the review is New, Read, or Resolved. A resolution note from the hotel is shown there when present. Internal notes, comments, and contact details stay private.
- Staff can search by reference code in Reviews. Staff see the exact spot of each review.

## 4. REVIEW STATUS AND ALERTS

- Status: New > Read > Resolved. Read is set when staff mark the review as read. Resolved needs an optional note. Staff can reopen a resolved review.
- Ratings 1–3 are highlighted in Reviews and on the Dashboard and trigger an alert. Ratings 4–5 are normal feedback.
- The review drawer shows the answers, the comment, the reference code, the status actions, and private internal notes. There is no assignment, claiming, priority, escalation, or issue tracking.

## 5. ROLES

- Owner: everything, including billing, team, and all zones.
- Manager: reviews, spots, questions, staff, and analytics within their assigned zones.
- Staff: reviews (mark as read, resolve, add internal notes) within their assigned zones.
- Roles decide access. There are no permission toggles. Billing is never available to non-owners. Hide tools a member cannot use.

## 6. TEAM

- Temporary password > Invited > must change > Active.
- Deactivate or Archive, never delete. Deactivated and archived members keep their history and lose access. Reviews are never deleted.

## 7. NOTIFICATIONS

- In-app and email: low rating alert when a guest gives 1–3 stars. A hotel can turn low rating alerts on or off in Settings.
- Daily manager summary: today's review count, average rating, and low ratings still New. Shown in the notification panel when enabled.

## 8. SUBSCRIPTION AND PAYSTACK

- Trial 30 days > Active > Past due (7 days) > Read-only.
- Guests can still submit in read-only mode. Plan spot limits only block new spots.
- Billing uses Paystack. The live service creates Paystack transactions on the server, verifies webhook signatures, and handles each payment once. The preview records sample payments only.

## 9. ANALYTICS AND AUDIT LOG

- Analytics keeps ratings, volume, scan-to-review rate, average resolution time, zone and spot performance, recurring complaints and praise, and an AI summary ("What to follow up").
- Audit log: who, what, when, before and after for logins, team, access changes, spots, zones, forms, templates, reviews, settings, and billing.

## 10. DATA AND SERVICES

- Models: Hotel, User (member), Zone, Spot, Template, Form, FormVersion, Question, Review, Answer, ReviewNote, Notification, Subscription, Invoice, AuditLog.
- Services: submitReview, lookupReview, getFormForSpot, saveForm, publishForm, resetForm, copyForm, listTemplates, saveTemplate, deleteTemplate, listReviews, getReview, markRead, resolveReview, reopenReview, addNote, spots and zones CRUD without hard delete, team save/deactivate without hard delete. Services enforce permissions.

## 11. UI

- Questions page: hotel default, zone, and spot tree; zone forms can be customised; a spot adds its own extra questions on top of its zone questions; editor, phone preview, template gallery.
- Reviews: search by reference code, filters, summary strip, list with low ratings in red, review drawer with answers, status actions, and private notes.
- Manager dashboard: low ratings and new reviews first, three stat cards, rating chart, needs attention tabs (New, Read, Resolved), zone performance, recent reviews.
- Guest success screen: reference code, copy button, link to check status. Status lookup page: enter code, see New / Read / Resolved.
- Roles decide the screens and actions. A preview-only role switcher helps with testing.
