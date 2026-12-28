---
title: Better points for house numbers we don't have
date: 2026-12-28
description: An unknown house number now points to its nearest known neighbour, and more are estimated. New accuracy value nearest.
tags: API
---

Some house numbers are missing from every open source. Answers for them are now closer to the door.

- **New accuracy value.** `properties.accuracy` can be `nearest`: the number isn't known, and the point is the closest known house on the same side of the street, up to 12 numbers away. Until now it was the middle of the street. `confidence` stays `street`, the text and the id still name only the street, and `POST /v1/verify` still doesn't confirm the number.
- **More estimated numbers.** A number between two known houses is `interpolated` when they are up to 300 m apart. In 21 countries that is now 600 m, and in the United States and Sweden 1 km, where at least 90% of the estimates we checked were within 300 m of the real house.

Clients that list the values of `accuracy` should ignore ones they don't know: new values may be added within `/v1`. [Result confidence](/docs/concepts/confidence) explains them all.
