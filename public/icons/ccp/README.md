The wormhole icon is the unmodified EVE `Icons/Overview/Icon_bracket_wormhole.png` asset from `eve-icons-react@0.1.14`, copied from the EVE-asset variant in PR #532.

The Production Capacity icons are unmodified EVE client assets downloaded from `resources.eveonline.com`, resolved through the EVE client build **3561556** [resource index](https://binaries.eveonline.com/1d/1d34143a37d4b739_b8f96a69c87e4bf1e6cfe65d403e0cea).

| Local file | Original client path | Source |
| --- | --- | --- |
| `industry-manufacturing.png` | `res:/ui/texture/classes/industry/activity/manufacturing.png` | [EVE CDN](https://resources.eveonline.com/85/85906b28d2c321e8_bb17c55646b8d01f9d71f6eeaa9a56d8) |
| `industry-reactions.png` | `res:/ui/texture/classes/industry/activity/reaction.png` | [EVE CDN](https://resources.eveonline.com/65/654aa611e08c2e31_97270e0a9dbdca14cab60bfef6783d90) |
| `industry-science.png` | `res:/ui/texture/eveicon/category_icons/science_32px.png` | [EVE CDN](https://resources.eveonline.com/9f/9f68fe1601cfce68_031f2f103abd4be0d9069feec6da5a8d) |

Manufacturing and reactions match the activity icons in the EVE support article [Activities and Job Types](https://support.eveonline.com/hc/en-us/articles/203210272-Activities-and-Job-Types). Science uses the generic Science category icon for the shared research, copying, and invention slot pool.

The industry planner's ME, TE, and runs glyphs are unmodified EVE client assets from the same CDN, resolved through the EVE client build **3569502** [resource index](https://binaries.eveonline.com/1d/1d34143a37d4b739_d5b708b753fd9006ebdc0ffd66e6cc79). Each file's MD5 matches the index entry.

| Local file | Original client path | Source |
| --- | --- | --- |
| `industry-me.png` | `res:/ui/texture/classes/industry/iconme.png` | [EVE CDN](https://resources.eveonline.com/36/36a4a004f1a12a41_4c2cd03bc50effd317ab47d126890c52) |
| `industry-te.png` | `res:/ui/texture/classes/industry/iconte.png` | [EVE CDN](https://resources.eveonline.com/c0/c0e9b98181eeed3a_cbe29effeb453dfea6ddede5484d457e) |
| `industry-runs.png` | `res:/ui/texture/eveicon/system_icons/refresh_16px.png` | [EVE CDN](https://resources.eveonline.com/6d/6d47009f90400dda_4b8a51fec2d4b6f96bb87c2b3a51a55a) |

ME and TE are the efficiency icons from the client's industry window. The client has no dedicated runs icon, so runs uses the generic refresh system icon. The glyphs are white on transparent, and the planner tints them through a CSS mask.

Structure hulls need no local copy: they use each hull's type icon from the EVE image server, like every other type.

Wormhole Sites uses NPC brackets from the EVE client, tinted with CSS masks. The four effect icons are unmodified module images from the EVE Image Server. They identify effects without implying a particular fit.

| Local file | Original asset | Source |
| --- | --- | --- |
| `npc-battleship.png` | `res:/ui/texture/shared/brackets/npcbattleship_16.png` | [PNG](https://resources.eveonline.com/42/426166d8b24a69f3_0516cb49d67be2ef1c00cb92a9e4cb83) |
| `npc-frigate.png` | `res:/ui/texture/shared/brackets/npcfrigate_16.png` | [PNG](https://resources.eveonline.com/6d/6d67c8a9103130c7_d3f4b354d7641cd83e41d582aecab2f8) |
| `npc-cruiser.png` | `res:/ui/texture/shared/brackets/npccruiser_16.png` | [PNG](https://resources.eveonline.com/09/095cd149b4f2c1c0_5fb121d573d857b44cb7a54f145dbe05) |
| `npc-sentry.png` | `res:/ui/texture/shared/brackets/sentry.png` | [PNG](https://resources.eveonline.com/25/25c7e65e9c4c3e7b_b796ae1da105e646c7e8dedd48c8cc72) |
| `ewar-scram.png` | [Warp Scrambler I](https://esi.evetech.net/latest/universe/types/447/) | [447](https://images.evetech.net/types/447/icon?size=64) |
| `ewar-web.png` | [Stasis Webifier I](https://esi.evetech.net/latest/universe/types/526/) | [526](https://images.evetech.net/types/526/icon?size=64) |
| `ewar-neut.png` | [Small Energy Neutralizer I](https://esi.evetech.net/latest/universe/types/533/) | [533](https://images.evetech.net/types/533/icon?size=64) |
| `ewar-rr.png` | [Small Remote Armor Repairer I](https://esi.evetech.net/latest/universe/types/11355/) | [11355](https://images.evetech.net/types/11355/icon?size=64) |

Atlas marks combat, hacking, and harvestable signatures with the brackets the EVE client draws on sites in space, from client build **3857798**. Each file's MD5 matches the client's resource index. The relic bracket stands for data and relic sites, and the ore bracket for ore and gas sites. These PNGs and the wormhole PNG above are the references for the scalable SVG renditions in `src/mapper/windows/IntelIcon.tsx`. Atlas draws those renditions in the system panel and on the zoomable map.

| Local file | Original client path | Source |
| --- | --- | --- |
| `site-combat.png` | `res:/ui/texture/shared/brackets/combatsite_16.png` | [EVE CDN](https://resources.eveonline.com/d8/d852abf8cb5f245d_7982c0424eb798bee374830a69aba25b) |
| `site-ore.png` | `res:/ui/texture/shared/brackets/ore_site_16.png` | [EVE CDN](https://resources.eveonline.com/57/5797b3dd930976a4_4cb5ba73189bbbfd1299c3d8e70cf5db) |
| `site-relic.png` | `res:/ui/texture/shared/brackets/relic_site_16.png` | [EVE CDN](https://resources.eveonline.com/fe/fe522f3117fcaf9d_857e4cd58d60e970de52d4a20cb5df5d) |

EVE Online and this artwork belong to Fenris Creations. The artwork follows the project's EVE developer-license precedent and is not covered by the repository's MIT license.
