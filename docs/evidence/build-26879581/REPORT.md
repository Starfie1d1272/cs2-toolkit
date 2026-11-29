# Windows CS2 Build 26879581 提取核验

2026-11-29 在 Windows 只读提取 Steam AppID 730。Steam 注册表中的安装根目录、`libraryfolders.vdf` 的 App 730 条目与 `appmanifest_730.acf` 的 `installdir` 指向同一安装。Steam 标记为已安装，`TargetBuildID` 与 `buildid` 一致，安装记录无 BetaKey。

`ClientVersion` / `ServerVersion` 均为 `2000950`，`PatchVersion` 为 `1.42.0.1`。对照同 Build 的 GameTracking 提交，版本文件、`gamemodes.txt` 和解码后的 `weapons.vdata` 文本一致。Steam 记录中的 10 个 Depot、源 SHA-256 与工具版本见 [提取清单](./extraction-manifest.json)。[GameTracking 固定提交](https://github.com/SteamDatabase/GameTracking-CS2/commit/10495120218488f938b2ad7b574b314f87b6e10c)

## 地图、楼层与素材

- 共提取 28 份 overview。主 VPK 提供 24 份，Pool Day 的地图 VPK 和 Debris、El Dorado、Poseidon 的 Steam 社区地图包各提供一份。古堡使用 `de_cbble`，已收录 1024×1024 主层雷达。另有四份旧地图或模式变体 overview 没有同名底图。[地图数据](./parsed/maps.extracted.json) [Valve 古堡更新公告](https://store.steampowered.com/news/app/730/view/687522235410286587)
- 共收录 57 张雷达 PNG，含主 VPK 的 48 张，以及上述四个地图包的 9 张。覆盖核心爆破地图、夜间远古遗迹、社区爆破地图、人质、军备竞赛、Rush、备用纹理和预览占位。Rush 的 20 个房间及区域纹理均与 overview 的 `Volumes` 对应。Nuke、Train、Vertigo、Baggage 含双层底图，楼层分界依次为 -495、-50、11700、-5。
- PNG 保留原生尺寸。Debris 和 El Dorado 的主底图为 2048×2048。备用、历史、观战和占位资源在素材清单中标注用途。四份缺少同名底图的 overview 为 `de_ancient_v2`、`de_dust`、`de_inferno_s2` 和 `de_overpass_2v2`。
- 主 VPK 的 `panorama/images/icons/equipment/` 下 101 个 SVG 全部收录，含 70 个按物品名关联的图标，以及已下包、闪光助攻、燃烧伤害、消音器和护甲状态等 31 个额外图标。`item_cutters`、`item_heavyassaultsuit`、`item_nvg` 仍无同名 SVG，直接关联字段保留 `null`。
- 五个源 VPK 均与同 Build 的 Steam Depot 文件大小和 SHA-1 对齐，所有提取条目已校验 VPK CRC，所有输出已核对格式和 SHA-256。本机另装的 5E 练枪图、`cs_assault_classic`、`first_bluelines`、`fun_bounce` 在此 Build 的已安装 Depot 清单中没有对应文件。[提取清单](./extraction-manifest.json) [素材清单](../../../assets/cs2/build-26879581/assets-manifest.json)
- 地图数据保留主 VPK 中 `gamemodes.txt` 的 `mapgroups.mg_active.maps` 原始值，以及由 Valve 公告推导的 Season Five Premier 地图池。[地图数据](./parsed/maps.extracted.json)

## 物品与继承

共 73 个物品，其中 24 个刀具。数字 ID 取自多个 `items_game.txt` 物品区块的 `name`，阵营和位置字段保留自身值与 prefab 来源。`item_sub_position` 在此次所纳入物品及其 prefab 中缺失。VData 通过 `_base` 追溯基础条目。`FLCI` 的 9,916 个字段位置与 `DATA` 的节点顺序逐一对齐，父条目同值同位置才标记为继承。内部类 `weapon_cs_base` 关联模板 `weapon_base`，两者均标记 `isBaseClass: true`。[物品数据](./parsed/items.extracted.json)

源字段名是 `m_GearSlot`，请求中拼作 `m_nGearSlot` 的字段未出现，保留 `null`。部分装备也没有 `m_GearSlot` 值。表中价格与击杀奖励均为 VData 原值。

| 物品                     | 数字 ID | 原始类型                   | 价格及来源             | 击杀奖励及来源      |
| ------------------------ | ------: | -------------------------- | ---------------------- | ------------------- |
| `weapon_c4`              |    `49` | `WEAPONTYPE_C4`            | 0，`weapon_c4`         | 300，`weapon_base`  |
| `weapon_taser`           |    `31` | `WEAPONTYPE_TASER`         | 200，`weapon_taser`    | 100，`weapon_taser` |
| `weapon_healthshot`      |    `57` | `WEAPONTYPE_STACKABLEITEM` | 0，`weapon_healthshot` | 300，`weapon_base`  |
| `weapon_knife_twinblade` |  `null` | `WEAPONTYPE_KNIFE`         | 0，`melee`             | 1500，`melee`       |
| `weapon_knifegg`         |    `41` | `null`                     | `null`                 | `null`              |

- C4 自身设置价格 0（源第 2183 行），`m_nKillAward` 从 `weapon_base` 第 13 行继承 300。竞技 cfg 明示下包者个人获得 $300，引爆获胜时 T 每名队员获得 $3500。据玩家实战确认，C4 爆炸造成击杀时，下包者没有额外的个人击杀入账。VData 的 300 作为原始字段保留。[经济常数](./parsed/competitive.extracted.json)
- Twinblade 在 VData 和装备 SVG 中存在，经 `melee_unusual` 从 `melee` 继承类型、`GEAR_SLOT_KNIFE`、价格 0 和奖励 1500。该 Build 的物品定义未提供数字 ID 或阵营。同 Build 的中英文客户端资源未找到专用名称，实际投放状态也无法从这些条目确认。「双刃刀」仅为暂称，废案说法未获证实。
- Knifegg 是军备竞赛相关的刀具条目。简中客户端将军备竞赛中的 `SFUI_WPNHUD_Knife_GG` 译为「黄金匕首」，而 `items_game.txt` 的 ID 41 直接引用通用「匕首」。该条目有经济 prefab `melee` 和装备 SVG。独立 VData 缺失，原始类型、VData 槽位、价格和击杀奖励均保留 `null`。

### 刀具清单

| Valve ID                       | itemDefinitionId |
| ------------------------------ | ---------------: |
| `weapon_bayonet`               |            `500` |
| `weapon_knife`                 |             `42` |
| `weapon_knife_butterfly`       |            `515` |
| `weapon_knife_canis`           |            `518` |
| `weapon_knife_cord`            |            `517` |
| `weapon_knife_css`             |            `503` |
| `weapon_knife_falchion`        |            `512` |
| `weapon_knife_flip`            |            `505` |
| `weapon_knife_gut`             |            `506` |
| `weapon_knife_gypsy_jackknife` |            `520` |
| `weapon_knife_karambit`        |            `507` |
| `weapon_knife_kukri`           |            `526` |
| `weapon_knife_m9_bayonet`      |            `508` |
| `weapon_knife_outdoor`         |            `521` |
| `weapon_knife_push`            |            `516` |
| `weapon_knife_skeleton`        |            `525` |
| `weapon_knife_stiletto`        |            `522` |
| `weapon_knife_survival_bowie`  |            `514` |
| `weapon_knife_t`               |             `59` |
| `weapon_knife_tactical`        |            `509` |
| `weapon_knife_twinblade`       |           `null` |
| `weapon_knife_ursus`           |            `519` |
| `weapon_knife_widowmaker`      |            `523` |
| `weapon_knifegg`               |             `41` |

### 2026-08-06 价格与击杀奖励对照

价格基线采用请求提供的 14 项金额。击杀奖励采用 Track 1 设计文档引用的 RoundSense 参考快照。前者 14/14 一致，后者在这 14 项也无变化。对照两个快照中同名且都有原值的条目，唯一数值差异是 C4 的击杀奖励从参考表的 1500 更正为本 Build 的 300。[RoundSense 参考快照](https://github.com/Starfie1d1272/cs2-roundsense/blob/4db4f38bdf4d2b8b9ce96e23dcb39e179d318f73/packages/economy-advisor/rules/weapons.v2026-08-06.json)

| 物品       | 参考价格 | 本 Build 价格 | 参考击杀奖励 | 本 Build 击杀奖励 |
| ---------- | -------: | ------------: | -----------: | ----------------: |
| AK-47      |     2700 |          2700 |          300 |               300 |
| M4A4       |     2900 |          2900 |          300 |               300 |
| M4A1-S     |     2900 |          2900 |          300 |               300 |
| FAMAS      |     1950 |          1950 |          300 |               300 |
| Galil      |     1800 |          1800 |          300 |               300 |
| AWP        |     4750 |          4750 |          100 |               100 |
| MP9        |     1250 |          1250 |          600 |               600 |
| Incendiary |      500 |           500 |          300 |               300 |
| Molotov    |      400 |           400 |          300 |               300 |
| Flash      |      200 |           200 |          300 |               300 |
| Smoke      |      300 |           300 |          300 |               300 |
| HE         |      300 |           300 |          300 |               300 |
| Decoy      |       50 |            50 |          300 |               300 |
| Zeus       |      200 |           200 |          100 |               100 |

## Competitive / Premier 经济常数

本地 `cfg/gamemode_competitive.cfg` 显式设置请求的 18 项常数中的 17 项。核对了线下、赛事匹配与服务器默认 cfg，并检查 `gameinfo.gi`。`gamemode_competitive_server.cfg` 在模式配置中被引用，本地安装无该文件。Premier 线上服务器的覆盖值未实测。本地竞技 cfg 和同 Build 镜像内容一致，差别仅为 CRLF 换行。[经济常数](./parsed/competitive.extracted.json) [同 Build 的竞技 cfg](https://github.com/SteamDatabase/GameTracking-CS2/blob/10495120218488f938b2ad7b574b314f87b6e10c/game/csgo/cfg/gamemode_competitive.cfg)

- `ammo_grenade_limit_default` 未出现于适用的本地默认文件，cfg 提取值为 `null`。同 Build 的引擎 ConVar 转储显示默认值 1，与玩家观察的普通手雷同类携带上限一致。[同 Build ConVar 转储](https://github.com/SteamDatabase/GameTracking-CS2/blob/10495120218488f938b2ad7b574b314f87b6e10c/DumpSource2/convars.txt)
- CT 每淘汰一名 T 的 $50 团队奖励对应 `cash_team_per_dead_enemy`。Competitive cfg 没有显式设置，提取值为 `null`。同 Build 引擎 ConVar 转储显示默认值 50，本地 `gamemode_rush.cfg` 也显式设置为 50，适用范围为 Rush。玩家实战观察与引擎默认值一致，Valve 公告也确认 Competitive 模式有这条规则。[Valve 更新公告](https://steamcommunity.com/games/CSGO/announcements/detail/529852487375519750) [同 Build ConVar 转储](https://github.com/SteamDatabase/GameTracking-CS2/blob/10495120218488f938b2ad7b574b314f87b6e10c/DumpSource2/convars.txt)

| ConVar                                     | 本地 cfg 提取值 |
| ------------------------------------------ | --------------: |
| `mp_startmoney`                            |           `800` |
| `mp_maxmoney`                              |         `16000` |
| `mp_afterroundmoney`                       |             `0` |
| `cash_team_elimination_bomb_map`           |          `3250` |
| `cash_team_win_by_time_running_out_bomb`   |          `3250` |
| `cash_team_win_by_defusing_bomb`           |          `3500` |
| `cash_team_terrorist_win_bomb`             |          `3500` |
| `cash_team_loser_bonus`                    |          `1400` |
| `cash_team_loser_bonus_consecutive_rounds` |           `500` |
| `mp_starting_losses`                       |             `1` |
| `cash_team_planted_bomb_but_defused`       |           `600` |
| `cash_player_bomb_planted`                 |           `300` |
| `cash_player_bomb_defused`                 |           `300` |
| `cash_player_killed_teammate`              |          `-300` |
| `cash_team_bonus_shorthanded`              |          `1000` |
| `ammo_grenade_limit_flashbang`             |             `2` |
| `ammo_grenade_limit_total`                 |             `4` |
| `ammo_grenade_limit_default`               |          `null` |
| `cash_team_per_dead_enemy`                 |          `null` |

## 核验范围

提取期间未向 Steam 安装目录写入文件。原始 KV1、KV3、编译资源和 CLI 保存在本机 `%TEMP%/cs2-extract-raw-26879581`。已复查安装清单、版本文件、VPK 目录及 cfg 的 SHA-256，并将入库素材逐项与清单比对。图像使用 Valve 的版权与商标边界，见 [ASSETS-NOTICE.md](../../../ASSETS-NOTICE.md)。
