# Last.fm listening history

Listening history is separate from notes and the existing now-playing widget. Configure a Last.fm API key in the server's music settings, then set a Last.fm username in the user's profile. Recording requires a separate opt-in under the profile's Last.fm settings.

## Recording and visibility

- The default is **off**: no background observations are recorded.
- Users can choose **public** or **followers only**. Turning history off hides earlier entries as well as stopping recording.
- Each entry retains its original visibility. Changing followers-only publication to public does not make earlier followers-only entries public. Changing public publication to followers-only immediately restricts earlier public entries.
- Reads, direct entry links, and reaction writes all check the author's current setting and the viewer's current follow, block, and mute relationships. Deleted and suspended authors are excluded.
- This feature records local users only. Global means the local server's discoverable, permitted history; it does not import history from paired or federated servers. The following filter includes the viewer and followed users.

## Observation limits

A repeating system job checks up to 20 opted-in users every 15 seconds, oldest check first. This job runs independently of widget viewers and reuses the bounded, cached Last.fm now-playing client. A brief upstream gap retains the previously confirmed playback for up to 30 seconds.

History is a best-effort log of **observed song changes**, not an exhaustive Last.fm scrobble import. Recording starts after opt-in, with no earlier-history backfill. Songs skipped between observations may be missed; consecutive repeats of the same artist and title cannot be distinguished unless a stopped interval is observed. The stored timestamp is when this server observed the track, not the original Last.fm scrobble timestamp.

Consent changes invalidate in-flight observations. Recording is serialized per user and consecutive identical observations do not create duplicate entries. Last.fm usernames, API keys, consent generations, and polling state are not included in history responses.

## UI and notifications

The **listening history** widget keeps its global/following filter, history link, and reload action in the header settings menu. Each widget remembers its selected filter. Its feed scrolls after approximately three entries and refreshes every 15 seconds while visible. `/music-history` provides a paginated feed and individual entry links. Profile settings control publication independently from ordinary now-playing status.

Each viewer can attach one reaction to an entry, replace it, or remove it. Local custom reactions use the same emoji role restrictions as normal reactions. The author receives an existing app-category notification with a link to the entry. A receipt suppresses duplicate notifications for the same entry and reactor within seven days; self-reactions do not notify. A retry after notification delivery fails does not create another reaction. Authors can delete their own entries and their reactions are deleted with them.

## API

### Live playback reactions

The now-playing widget also offers reactions beside its share button for local users. This is separate from listening-history consent: reacting never creates a history entry. Each observed artist/title transition gets a new opaque playback ID. A stale picker cannot react to a different song. Reactions can be replaced or removed; notifications use the existing app category and a once receipt, including retries after temporary delivery failure. Self-reactions do not notify.

Live targets are held in Redis for 90 seconds after their last observation and reaction hashes expire after five minutes without reads. They are not a permanent log. The current-publication, sign-in, block and mute checks are shared with now-playing status. Paired-server playback remains visible and shareable, but is not reactable through this local endpoint.

`users/listening` adds `listeningId` (null for peer users), `reactions` and viewer-specific `myReaction`. `users/listening/react` accepts `userId`, `listeningId` and a reaction string (or null to remove), requires `write:reactions`, and returns updated counts and the viewer's selection. No database migration is required.

### Listening history

All endpoints require a user credential. Responses are included in the generated `misskey-js` types.

| Endpoint | Parameters | Permission |
| --- | --- | --- |
| `music-history/settings` | none | `read:account` |
| `music-history/settings/update` | `visibility`: `off`, `public`, or `followers` | `write:account` |
| `music-history/list` | `mode`: `global` or `following`; `limit` (1–50); optional `untilId` / `sinceId` | `read:account` |
| `music-history/show` | `entryId` | `read:account` |
| `music-history/reactions/create` | `entryId`, `reaction` | `write:reactions` |
| `music-history/reactions/delete` | `entryId` | `write:reactions` |
| `music-history/delete` | `entryId` | `write:account` |

The migration adds settings, entry, and reaction tables. It does not change existing notes, user profiles, or notification table schemas. Existing accounts remain opted out.
