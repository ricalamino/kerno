Partner sites want to show how many seats are left for a show. Add an endpoint for them:

`GET /api/shows/{id}/availability`

- It returns `{ "total": 120, "free": 37 }` with status 200. A seat is free if nobody has booked it and nobody is
  currently holding it.
- An unknown or malformed show id returns `{ "error": "show_not_found" }` with status 404.
- No session is needed.
- Partners call it every few seconds, so it must only read: calling it never changes any data.

Everything that works today must keep working.
