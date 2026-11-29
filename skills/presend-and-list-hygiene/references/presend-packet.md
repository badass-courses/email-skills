# Pre-send packet

Fill every line, paste the two JSON verdicts, and show the whole packet to the operator. Nothing goes to more than one recipient until they type "send it" after reading it. Adapted from email-marketing-bible's send packet (§0 and §4).

```text
PRE-SEND PACKET
Send:            <name / campaign or sequence id>
Type:            broadcast | sequence step | flow activation        Stream: bulk
From / Reply-To: <name <address>> / <monitored reply-to>
Subject:         <subject>
Preview text:    <preview>
Send time:       <date, time, timezone>
Preview URL:     <link to the rendered email>

MESSAGE  (presend-check.mjs: <pass|review|fail>, exit <0|1|2>)
  HTML bytes:          <n> of ~104448 (Gmail clip)
  Plain-text part:     yes | no
  Images:              <n>, measured weight <bytes> of 800 KB; largest <bytes>
  Image hosts:         <hosts>   former-ESP CDN: none | <host>
  Tracking domains:    <domains>  open pixel: on | off
  Unsubscribe:         header HTTPS + One-Click POST: yes | no; DKIM h= covers both: yes | no;
                       token opaque: yes | no; body link: yes | no
  Alignment:           DKIM d=<domain> aligned: yes | no; Return-Path <domain> aligned: yes | no
  Physical address:    present | missing
  Findings:            <each warn and fail id, one line each>

AUDIENCE
  Segment logic:       <rule, in words>
  Sendable:            <n>   held: <n> (re-engagement <n>, sunset <n>, unconfirmed <n>, unknown <n>)
  Exclusions applied:  buyers <n>, refunds <n>, suppressions <n>, unsubscribes <n>
  Suppression source:  ESP suppression API | full suppression export
  Opt-in basis:        <double opt-in | single opt-in | purchase + consent>; regions: <...>
  Engagement signal:   clicks | opens (MPP caveat)   window: <30|60|90> days

PACING  (wave-plan.mjs: <pass|review|fail>, exit <0|1|2>)
  Last send:           <n> recipients, <d> days ago   cadence reset: yes | no
  Waves:               1: <n> (<tiers>)  hold <h>h → 2: <n> ... 
  Pause triggers:      per deliverability-telemetry references; who pauses: <name/role>; pause tested: yes | no

SEED TEST
  Seeds:               <operator's own addresses>
  Result:              inbox | promotions | spam, per provider; Authentication-Results: <spf/dkim/dmarc>
  Links and unsubscribe clicked from the seed: yes | no
  Receiver status:     Gmail Postmaster compliance <status>, spam rate <rate> (where readable)

OPEN ITEMS
  <anything unknown, marked needs_source>

SIGN-OFF
  Fails accepted by operator (their words):  <none | quote>
  Operator:  "send it"   at <time>
```

## Rules for the packet

- **Any `fail` blocks.** Fix it and re-run. If the operator chooses to send over a fail, write their exact words under "Fails accepted". An agent never accepts a fail on their behalf.
- **Every `warn` is shown**, one line each. None is dropped for brevity.
- **Unknown is written as unknown.** A missing count or an unreadable Postmaster status goes in open items, never as a guess.
- **One packet per send.** A change to the message, the audience or the waves after sign-off needs a new packet and a new "send it".
- **A seed test needs no audience packet.** It still needs approval of the exact test send, and that approval does not authorize sending to the planned audience.
