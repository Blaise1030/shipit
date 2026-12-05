# Share a note by link

- Status: approved (2026-12-01)
- Repos: notes-api, notes-web
- Areas: notes-api `src/routes.js`, `migrations/`; notes-web `src/`

## Problem

People copy and paste notes into chat to show them to someone. They want to send a link instead, and take it back later.

## Flows

### F1: Owner creates a share link
`owner clicks Share on a note → sees a link they can copy`

- Given a note the owner can see, when they click Share, then a link `/s/<token>` is shown.
- Given a note that already has a link, when they click Share, then the same link is shown (no second token).

### F2: Visitor opens a shared note
`visitor opens /s/<token> → sees the note, read-only`

- Given a valid token, when a visitor opens the link, then they see the title and body and no edit controls.
- Given an unknown token, when a visitor opens the link, then they see "This link doesn't work".

### F3: Owner revokes the link
`owner clicks Stop sharing → the link stops working`

- Given a shared note, when the owner clicks Stop sharing, then opening the old link shows "This link doesn't work".

## Contract

```http
POST /notes/:id/share          (NEW)  -> 200 { "url": "/s/<token>" }   # idempotent per note
GET  /shares/:token            (NEW)  -> 200 { "title": "...", "body": "..." } | 404
DELETE /notes/:id/share        (NEW)  -> 204
```

Owner: notes-api. Needs a new `shares` table (`token`, `note_id`, `created_at`) via a migration.

## Rollout

Ships behind a `sharing` flag in notes-web, off until every part is deployed.

## Out of scope

- Expiring links, passwords on links, sharing a whole notebook.

## Release notes

Share any note with a link, and stop sharing whenever you like.
