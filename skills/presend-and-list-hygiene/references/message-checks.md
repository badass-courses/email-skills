# Message checks

Every finding `presend-check.mjs` can emit. Severity is `fail` (blocks the send), `warn` (operator must see it) or `info`. Defaults can be overridden with the flags named.

## Size and body

| id | Severity | Rule | Source |
| --- | --- | --- | --- |
| `html-clip` | fail | Decoded HTML is at or over 104,448 bytes (102 KiB). Gmail clips it behind "View entire message", hiding the footer, the unsubscribe link and anything else at the bottom. | Practitioner-documented clip point, also used by email-deliverability-suite's copy-check (`GMAIL_CLIP_BYTES = 102 * 1024`). Google publishes no number, so treat it as approximate. |
| `html-near-clip` | warn | HTML is at or over 90 KiB. Merge fields and ESP link rewriting grow the body after you measured it. | Pack margin. |
| `no-plain-text` | warn | No `text/plain` alternative. | Common practice, upstream checklists. |
| `no-body` | fail | No text part at all. | |
| `img-missing-alt` | warn | A content image has no `alt` attribute. `alt=""` on a spacer is correct and passes. | email-marketing-bible design checklist; accessibility. |

The script measures the **decoded** HTML (after quoted-printable or base64), which is what Gmail measures. Measure the delivered copy: ESPs add tracking and footers after the editor.

## Images

Budgets come from email-marketing-bible's design checklist: under 200 KB per image and 800 KB total. Override them with `--image-max-bytes` and `--total-max-bytes`.

| id | Severity | Rule |
| --- | --- | --- |
| `img-over-budget` | warn | One image over the per-image budget. Animated GIFs are the usual offender; one at about 1 MB was observed in one deployment. |
| `assets-total-over-budget` | warn | The images in the manifest add up to more than the total budget. |
| `img-wrong-content-type` | warn | The asset is served as something other than `image/*` (for example `application/octet-stream`). Some clients and proxies refuse to render it, and it usually means a leftover CDN nobody owns. |
| `img-former-esp-cdn` | fail | The image is hotlinked from the CDN named with `--former-esp-host`. It breaks when that account closes, and it puts the old provider's domain in every message. Rehost it on your own domain. |
| `img-third-party-host` | warn | The image host is outside the From organizational domain and the `--allow-host` list. Allow a CDN you own; question anything else. |
| `assets-not-measured` | warn | No manifest was passed, so weight and content type are unchecked. This is the expected result for an ambiguous run: review, not pass. |
| `assets-unmeasured` | warn | Some images are missing from the manifest. |
| `img-bad-src` | warn | An `src` that's neither an absolute URL nor `cid:`. |

## Tracking

| id | Severity | Rule |
| --- | --- | --- |
| `tracking-domain-mix` | warn | Links go through more than one click-tracking domain. That's usually a template carried over from a former ESP. Receivers judge every domain in the message, so one unknown redirect domain drags down the rest. |
| `tracking-domain-unaligned` | warn | The one tracking domain isn't under the From domain. A branded tracking subdomain (a CNAME under your domain) keeps the link reputation yours. |
| `open-pixel-in-burst` | warn | A 1×1 or hidden image is present and `--burst` is set. Apple Mail Privacy Protection pre-fetches images, so opens overstate engagement (postmark-skills deliverability reference: judge by clicks). On a launch spike the pixel adds weight and an extra tracking host for little signal. Consider turning open tracking off for the burst. |
| `open-pixel` | info | The same pixel outside a burst. |

Tracking hosts are detected by a heuristic: a first label such as `click.`, `links.`, `track.`, `t.`, `c.` or `email.`. A host the heuristic misses won't be flagged, so read the link list in the seed copy as well.

## Headers and authentication

See [headers-and-streams.md](headers-and-streams.md) for the rules behind `list-unsubscribe-*`, `unsubscribe-token-exposes-address`, `body-unsubscribe-*`, `dkim-*`, `return-path-*`, `from-unparseable` and `stream-shared-domain`.

## What the script can't see

- Whether the DKIM signature verifies. It checks the header's shape and alignment, not the cryptography. Read `Authentication-Results` in the seed copy.
- Whether the unsubscribe endpoint actually works. Click it from the seed copy, and POST `List-Unsubscribe=One-Click` to the HTTPS URI against a test contact.
- Placement. Only a seed test into real mailboxes shows inbox, Promotions or spam.
