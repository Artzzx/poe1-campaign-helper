# PoE2 campaign data — source

`act1.json`–`act4.json`, `scenes.json` and `dialogue.json` are copied
unchanged from **ExileCompass** by juddisjudd:
https://github.com/juddisjudd/exilecompass (`src/lib/data/campaign`, commit 3096e77, v1.6.8)

ExileCompass is licensed **AGPL-3.0**. This fork is for personal use and is not
distributed; if that ever changes, the AGPL terms apply to this data.

Format reference: ExileCompass's `src/lib/data/campaign/README.md`.
- `actN.json`: acts → zones → objectives (`optional`, `league`, `reward`, `notes`)
- `scenes.json`: zone id → exact `[SCENE] Set Source [...]` name in Client.txt
- `dialogue.json`: objective id → NPC lines that fire at that objective

To refresh after a game patch (e.g. PoE2 1.0 on 2026-12-11, which adds Acts 5–6
and removes the Interludes): copy the same files again from upstream, plus
`act5.json` / `act6.json` once they're populated, and add them in
`web/src/poe2/campaign.ts`.
