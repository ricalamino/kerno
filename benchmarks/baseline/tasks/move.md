People who booked a seat want to move to another one in the same show. Add an endpoint for it:

`POST /api/seats/{id}/move` with the JSON body `{ "toSeatId": 42 }`

`{id}` is the seat the user has now. On success it returns `{ "ok": true, "label": "B7" }`, with the label of the new
seat, and status 200. Otherwise it returns `{ "ok": false, "error": "..." }`:

| Error | Status | When |
| :--- | ---: | :--- |
| `sign_in_required` | 401 | There is no valid session |
| `seat_not_found` | 404 | Either seat id is malformed or does not exist |
| `not_your_booking` | 403 | The user has not booked seat `{id}` |
| `different_show` | 409 | The seats belong to different shows |
| `show_started` | 409 | The show has already started |
| `seat_held` | 409 | Someone else is currently holding the new seat |
| `seat_taken` | 409 | The new seat is already booked |
| `unavailable` | 503 | The database cannot be reached |

A user whose move fails keeps the seat they had. No page needs to change.

Everything that works today must keep working.
