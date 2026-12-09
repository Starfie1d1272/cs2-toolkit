# 自定义素材绑定与 RadarAssetProvider

<cite>
**本文档引用的文件**   
- [packages/radar/src/assets.ts](file://packages/radar/src/assets.ts)
- [packages/radar/src/renderer.ts](file://packages/radar/src/renderer.ts)
- [packages/radar/src/types.ts](file://packages/radar/src/types.ts)
- [packages/radar/README.md](file://packages/radar/README.md)
- [packages/assets/src/types.ts](file://packages/assets/src/types.ts)
- [packages/assets/src/compatibility.ts](file://packages/assets/src/compatibility.ts)
- [packages/radar/test/assets-integration.test.ts](file://packages/radar/test/assets-integration.test.ts)
- [packages/radar/test/replay-visual-config.test.ts](file://packages/radar/test/replay-visual-config.test.ts)
- [assets/cs2/build-26879581/assets-manifest.json](file://assets/cs2/build-26879581/assets-manifest.json)
</cite>

## 目录

1. [文档目标与适用范围](#文档目标与适用范围)
2. [项目结构定位](#项目结构定位)
3. [核心类型契约](#核心类型契约)
4. [双层地图语义与校准哈希](#双层地图语义与校准哈希)
5. [RadarAssetProvider 抽象](#radarassetprovider-抽象)
6. [createUrlRadarAssetBinding 行为规则](#createradargassetbinding-行为规则)
7. [验证资源结构与 @cs2-toolkit/assets 兼容约定](#验证资源结构与-cs2-toolkita-assets-兼容约定)
8. [渲染期绑定校验与诊断](#渲染期绑定校验与诊断)
9. [依赖关系分析](#依赖关系分析)
10. [自定义底图与图标完整绑定示例](#自定义底图与图标完整绑定示例)
11. [独立注入雷达素材的步骤指南](#独立注入雷达素材的步骤指南)
12. [性能与错误处理建议](#性能与错误处理建议)
13. [常见问题排查](#常见问题排查)
14. [结论](#结论)

## 文档目标与适用范围

本说明聚焦 `@cs2-toolkit/radar` 中的素材绑定体系，重点解释以下内容：

- 双层雷达地图的 `default`、`lower` 地板语义。
- 内置战术道具图标 id 集合及其关联的类型。
- 地图素材描述符与图标素材描述符字段含义。
- 图片源类型的扩展点。
- `RadarAssetProvider.loadImage(url, signal?)` 的取消语义。
- 已验证资源结构与 `@cs2-toolkit/assets` 中 `verifiedAssets` 的结构兼容约定。
- `createUrlRadarAssetBinding(options)` 的默认值、收敛策略与资源构造。
- 资源不匹配时由渲染器触发的 `unsupported-map`、`map-calibration-mismatch` 诊断。
- 不安装 `@cs2-toolkit/assets` 时如何自行实现完整素材注入流程。

该文档面向需要嵌入自定义底图或使用自有资源加载器的开发者，同时帮助维护者理解素材绑定如何影响渲染可用性。

## 项目结构定位

素材绑定相关的代码主要分布在两个包中：

| 位置 | 职责 |
|---|---|
| `packages/radar/src/assets.ts` | 定义双层地板类型、内置图标 id、素材描述符、可替换图片源、资产提供器接口及 URL 绑定工厂函数。 |
| `packages/radar/src/renderer.ts` | 接收并提供 `RadarVerifiedMapAssets`，在 `checkBinding` 中完成 mapId、校准哈希、楼层描述符等关键校验。 |
| `packages/radar/src/types.ts` | 定义 `RadarMapInfo`、地图信息构造函数、状态与诊断类型。 |
| `packages/assets/src/types.ts` | 定义官方包中的同名或结构等价类型，包括验证资源、兼容性结果和资源覆盖能力。 |
| `packages/assets/src/compatibility.ts` | 把游戏数据与资源提供器合并为统一的 `verifiedAssets`。 |

```mermaid
graph TB
    AssetsTypes["@cs2-toolkit/assets<br/>类型与兼容性"]
    AssetsCompat["@cs2-toolkit/assets<br/>checkMapAssetCompatibility"]
    RadarAssets["@cs2-toolkit/radar<br/>RadarAssetProvider 与 createUrlRadarAssetBinding"]
    RadarTypes["@cs2-toolkit/radar<br/>RadarMapInfo 与诊断"]
    Renderer["@cs2-toolkit/radar<br/>checkBinding 与渲染状态"]
    Manifest["已提取雷达素材清单"]

    AssetsTypes --> RadarAssets
    AssetsTypes --> AssetsCompat
    AssetsCompat --> RadarTypes
    RadarTypes --> Renderer
    RadarAssets --> Renderer
    Manifest --> AssetsTypes
```

图表来源

- [packages/radar/src/assets.ts:1-157](file://packages/radar/src/assets.ts#L1-L157)
- [packages/radar/src/renderer.ts:1-200](file://packages/radar/src/renderer.ts#L1-L200)
- [packages/radar/src/types.ts:1-200](file://packages/radar/src/types.ts#L1-L200)
- [packages/assets/src/types.ts:1-176](file://packages/assets/src/types.ts#L1-L176)
- [packages/assets/src/compatibility.ts:1-200](file://packages/assets/src/compatibility.ts#L1-L200)

本节仅给出模块关系概览。

## 核心类型契约

`RadarAssetFloor` 表示一个雷达地图可呈现的垂直分层：

- `default` 为主楼层。
- `lower` 为下层地板。

这是整个绑定体系的统一地板标识。渲染态、地图信息与已验证资源都围绕它组织。

```mermaid
flowchart LR
    Default["默认底层<br/>'default'"] --> FloorType["RadarAssetFloor"]
    Lower["下层地板<br/>'lower'"] --> FloorType
```

内置七个战术道具图标 id 以只读数组形式导出：

| 图标 id | 用途类别 |
|---|---|
| `weapon_smokegrenade` | 烟雾弹 |
| `weapon_flashbang` | 闪光弹 |
| `weapon_hegrenade` | 高爆手雷 |
| `weapon_decoy` | 诱饵手雷 |
| `weapon_molotov` | 燃烧瓶 |
| `weapon_incgrenade` | 燃烧手雷 |
| `weapon_c4` | C4 炸药 |

这组 id 是雷达界面显示常用投掷物时的最小内置图标范围；`RadarCoreIconId` 由其字面量类型推导得出。

`RadarMapAssetDescriptor` 描述一张雷达底图的具体来源和尺寸：

| 字段 | 含义 |
|---|---|
| `mapId` | 游戏地图 id。 |
| `floor` | 当前素材对应的 `default` 或 `lower`。 |
| `url` | 素材图片访问地址。 |
| `width` / `height` | 素材宽高，供纹理映射与缩放使用。 |
| `origin` | `'official'` 表示官方提取资源，`'custom'` 表示调用方提供的自定义资源。 |
| `vtexSha256` | Vtex 纹理哈希；官方资源必填，`custom` 通常为 `null`。 |
| `outputSha256` | PNG 输出字节哈希；官方资源通常非空。 |
| `calibrationSha256` | 已校验的校准哈希；官方与自定义场景都可用于身份比对。 |
| `geometricTransform` | 可选几何变换声明；官方资源要求 `'none'`。 |

`RadarIconAssetDescriptor` 则只描述单个战术图标：

| 字段 | 含义 |
|---|---|
| `itemId` | 图标 id。 |
| `url` | 图标图片 url。 |
| `origin` | 素材来源。 |
| `outputSha256` | 图标输出哈希。 |

`RadarImageSource` 允许 `HTMLImageElement` 或 `ImageBitmap`，使 WebGL 既可直接绘制原生图片，也可从解码后的位图上传纹理。

**本节来源**

- [packages/radar/src/assets.ts:1-45](file://packages/radar/src/assets.ts#L1-L45)
- [packages/radar/src/assets.ts:31-45](file://packages/radar/src/assets.ts#L31-L45)
- [packages/assets/src/types.ts:1-45](file://packages/assets/src/types.ts#L1-L45)

## 双层地图语义与校准哈希

`default` 与 `lower` 并不是任意字符串，而是固定联合类型的一部分。这种设计保证了三层数据结构保持一致：

1. `RadarAssetFloor` 作为顶层约束。
2. `RadarMapInfo.requiredFloors` 表达游戏数据要求的楼层集合。
3. `RadarVerifiedMapAssets.floors` 用 floor 作为键提供实际可加载素材。

单楼层地图只有 `['default']`，并且 `layers` 收敛为 `['single']`。  
支持上下层的地图具有 `['default', 'lower']` 以及对应 `layers: ['default', 'lower']`。

```mermaid
flowchart TD
    MapDef["游戏地图数据"] --> HasLower{"是否包含<br/>下层语义"}
    HasLower -->|否| SingleFloor["requiredFloors=['default']<br/>layers=['single']"]
    HasLower -->|是| DualFloor["requiredFloors=['default','lower']<br/>layers=['default','lower']"]
    SingleFloor --> Material["default 楼层素材"]
    DualFloor --> DefaultMaterial["default 楼层素材"]
    DualFloor --> LowerMaterial["lower 楼层素材"]
```

`RadarMapInfo` 中还必须携带 `calibration.calibrationSha256`。该哈希是素材正确性的主键之一：渲染器将比较当前渲染态中的 `state.calibrationSha256` 与绑定传入的 `verified.calibrationSha256`，二者不一致时触发 `map-calibration-mismatch`。

在素材清单中，每个官方雷达条目也包含 `calibrationSha256`、`outputSha256`、`width`、`height` 等信息，说明官方资源本身已经通过构建阶段提取和校验。

**本节来源**

- [packages/radar/src/types.ts:9-28](file://packages/radar/src/types.ts#L9-L28)
- [packages/radar/src/assets.ts:1-45](file://packages/radar/src/assets.ts#L1-L45)
- [assets/cs2/build-26879581/assets-manifest.json:1-180](file://assets/cs2/build-26879581/assets-manifest.json#L1-L180)

## RadarAssetProvider 抽象

`RadarAssetProvider` 是一个极简但稳定的三方法结构契约：

| 方法 | 输入 | 返回 | 用途 |
|---|---|---|---|
| `getMapAsset` | `mapId`、`floor` | 地图描述符或 `null` | 官方素材库按地图和楼层查询。 |
| `getItemIconAsset` | `itemId` | 图标描述符或 `null` | 根据战术道具 id 获取图标。 |
| `loadImage` | `url`、可选 `AbortSignal` | 图片元素或图像位图 | 统一读取并返回可写入 WebGl 纹理的图片源。 |

URL 绑定内部实现的 Provider 中：

- `getItemIconAsset` 默认返回 `null`，因为 URL 绑定只负责地图底图。
- `loadImage` 包装了一个可被 `AbortSignal` 取消的异步图片加载。

这种拆分让渲染器不必知道素材来自本地打包文件、同步服务还是自定义 HTTP 服务，只需依赖上述三个契约即可加载地图与图标。

```mermaid
classDiagram
    class RadarAssetProvider {
        +getMapAsset(mapId, floor)
        +getItemIconAsset(itemId)
        +loadImage(url, signal)
    }
    class UrlRadarAssetBinding {
        +mapInfo
        +provider
        +verifiedAssets
    }
    class RadarMapAssetDescriptor {
        +mapId
        +floor
        +url
        +width
        +height
        +origin
        +vtexSha256
        +outputSha256
        +calibrationSha256
        +geometricTransform
    }
    class RadarIconAssetDescriptor {
        +itemId
        +url
        +origin
        +outputSha256
    }
    UrlRadarAssetBinding --> RadarAssetProvider : "持有"
    RadarMapAssetDescriptor --> RadarImageSource : "产出给提供者加载"
```

图表来源

- [packages/radar/src/assets.ts:39-87](file://packages/radar/src/assets.ts#L39-L87)

**本节来源**

- [packages/radar/src/assets.ts:39-87](file://packages/radar/src/assets.ts#L39-L87)

## createUrlRadarAssetBinding 行为规则

### 参数与默认 crossOrigin

工厂接收 `UrlRadarAssetBindingOptions`，包含：

| 选项 | 说明 |
|---|---|
| `mapInfo` | 由 `createRadarMapInfo(mapDefinition)` 生成的地图元信息。 |
| `defaultUrl` | 始终存在的默认楼层地图 url。 |
| `lowerUrl` | 可选的下层地图 url，可为 `null`。 |
| `crossOrigin` | 传给 `Image.crossOrigin`；未指定时为 `'anonymous'`，传 `null` 时表示省略该属性。 |

### lowerUrl 缺失时的收敛策略

若 `mapInfo.requiredFloors` 包含 `lower`，但调用方未提供有效的 `lowerUrl`，工厂会把有效地图信息收敛为：

- `requiredFloors` → `['default']`
- `layers` → `['single']`

这一步非常重要。它不仅让 `verifiedAssets` 只暴露 `default` 楼层，也让后续采样器、WebGL 层和 SVG 叠加层共享一致的“单层地图”假设，避免上层逻辑误以为存在 `lower` 素材。

### descriptor 的 width、height 与 origin

URL 绑定创建的 `RadarMapAssetDescriptor` 满足以下约定：

- `width` 和 `height` 均取 `calibration.referenceSize`。
- `origin` 固定为 `'custom'`。
- `vtexSha256` 与 `outputSha256` 设为 `null`。
- `calibrationSha256` 取自 `mapInfo.calibrationSha256`。

因此，自定义地图不使用 Vtex 或 PNG 字节一致性判定，而是由 `calibrationSha256` 和 `requiredFloors` 共同决定绑定有效性。

### loadImage 的取消与清理语义

`loadImage(url, signal?)` 的行为如下：

1. 如果信号已中止，立即拒绝并返回原原因。
2. 创建新的 `Image`。
3. 当 `crossOrigin !== null` 时设置 `image.crossOrigin = crossOrigin`。
4. 注册 `onload`、`onerror`、`signal.abort`。
5. 加载成功时清除所有监听器并 resolve。
6. 加载失败时清除监听器并拒绝。
7. 信号中止时移除 `src` 并拒绝。

`abort` 回调先执行通用清理，再调用 `image.removeAttribute('src')`，从而中断正在进行的网络请求，减少内存泄漏风险。

```mermaid
sequenceDiagram
    participant Caller as "调用方"
    participant Binding as "createUrlRadarAssetBinding"
    participant Image as "浏览器 Image"
    participant Signal as "AbortSignal"

    Caller->>Binding: loadImage(url, signal)
    Binding->>Binding: 检查信号是否已中止
    alt 已中止
        Binding-->>Caller: 拒绝信号原因
    else 正常加载
        Binding->>Image: new Image()
        Binding->>Image: 设置 crossOrigin
        Binding->>Image: 注册 onload、onerror
        Binding->>Signal: 注册 abort
        Binding->>Image: image.src = url
        Image-->>Binding: onload 或 onerror
        alt 成功
            Binding-->>Caller: resolve 图片源
        else 失败
            Binding-->>Caller: reject 错误
        end
        Signal->>Signal: 移除 abort 事件
        Binding->>Image: 清空 onload/onerror
    end
```

图表来源

- [packages/radar/src/assets.ts:88-156](file://packages/radar/src/assets.ts#L88-L156)

**本节来源**

- [packages/radar/src/assets.ts:60-156](file://packages/radar/src/assets.ts#L60-L156)

## 验证资源结构与 @cs2-toolkit/assets 兼容约定

`RadarVerifiedMapAssets` 与 `@cs2-toolkit/assets` 中的验证资源具有相同结构：

| 字段 | 含义 |
|---|---|
| `mapId` | 资源所属地图。 |
| `calibrationSha256` | 用于运行时身份比对的校准哈希。 |
| `requiredFloors` | 所需楼层数组。 |
| `floors` | 以 `default`、`lower` 为键的描述符映射。 |

`@cs2-toolkit/assets` 中的 `checkMapAssetCompatibility` 会执行更严格的资源级验证，其输出的 `verifiedAssets` 可以直接作为 `@cs2-toolkit/radar` 的 `verifiedAssets` 传入。官方资源还需满足：

- `mapId` 与 `floor` 与实际需求一致。
- `width`、`height` 为正数且符合预期。
- `calibrationSha256` 为合法的 64 位十六进制字符串，并与游戏数据一致。
- 官方资源的 `geometricTransform` 必须是 `'none'`。
- 官方资源必须包含合法的 `vtexSha256` 和 `outputSha256`。
- `origin === 'custom'` 的资源允许省略 `geometricTransform`。

`checkMapAssetCompatibility` 最终构造的 `verifiedAssets` 字段顺序和内容与 `RadarVerifiedMapAssets` 完全一致，因此两者可以无缝互换。

```mermaid
flowchart TD
    GameData["game-data 地图定义"] --> Compare["checkMapAssetCompatibility"]
    Provider["RadarAssetProvider"] --> Compare
    Compare --> Status{"是否兼容"}
    Status -->|否| Reject["返回不兼容原因"]
    Status -->|是| Verified["构造 verifiedAssets"]
    Verified --> RadarRenderer["renderer.setMapResources<br/>或直接传入 options.verifiedAssets"]
```

图表来源

- [packages/assets/src/compatibility.ts:56-208](file://packages/assets/src/compatibility.ts#L56-L208)
- [packages/radar/src/assets.ts:46-70](file://packages/radar/src/assets.ts#L46-L70)

**本节来源**

- [packages/assets/src/compatibility.ts:1-208](file://packages/assets/src/compatibility.ts#L1-L208)
- [packages/assets/src/types.ts:117-176](file://packages/assets/src/types.ts#L117-L176)
- [packages/radar/src/assets.ts:46-70](file://packages/radar/src/assets.ts#L46-L70)

## 渲染期绑定校验与诊断

渲染器通过 `checkBinding(state, provider, verified)` 在进入渲染前锁定可用资源。它会依次判断：

1. `state.mapId`、`state.requiredFloors`、`state.calibrationSha256` 是否为有效值。
2. `provider` 和 `verified` 是否已绑定。
3. `verified.mapId` 与 `state.mapId` 是否一致。
4. `verified.calibrationSha256` 与 `state.calibrationSha256` 是否一致。
5. `state.requiredFloors` 中的每个楼层是否都在 `verified.floors` 中。

相关诊断码包括：

| 诊断码 | 典型触发条件 |
|---|---|
| `unsupported-map` | 地图缺少有效校准、缺少必要楼层描述符，或未绑定资源。 |
| `map-calibration-mismatch` | 已绑定验证资源的 mapId 或 calibrationSha256 与当前渲染态不一致。 |

当任一判断失败时，渲染器不再继续尝试上传纹理或绘制底图，状态回退为不可用，并通过 `onDiagnostic` 向宿主报告。

```mermaid
flowchart TD
    Start(["checkBinding"]) --> MapIdCheck{"mapId、<br/>requiredFloors、<br/>calibrationSha256 是否有效"}
    MapIdCheck -->|否| UnsupportedNoCal["返回 unsupported-map"]
    MapIdCheck -->|是| ProviderCheck{"provider 与 verified 是否存在"}
    ProviderCheck -->|否| UnsupportedNoResource["返回 unsupported-map"]
    ProviderCheck -->|是| IdentityCheck{"mapId 与 calibrationSha256 是否一致"}
    IdentityCheck -->|否| CalibrationMismatch["返回 map-calibration-mismatch"]
    IdentityCheck -->|是| FloorCheck{"requiredFloors<br/>全部存在于 verified.floors"}
    FloorCheck -->|否| UnsupportedMissingFloor["返回 unsupported-map"]
    FloorCheck -->|是| Ok["绑定有效"]
```

图表来源

- [packages/radar/src/renderer.ts:94-150](file://packages/radar/src/renderer.ts#L94-L150)

**本节来源**

- [packages/radar/src/renderer.ts:94-150](file://packages/radar/src/renderer.ts#L94-L150)

## 依赖关系分析

`createUrlRadarAssetBinding` 只依赖同包中的 `RadarMapInfo` 类型，没有直接依赖 `@cs2-toolkit/assets`。这使得它可以在不引入官方素材包的前提下工作。

然而，真正的“可播放雷达”通常需要三类输入：

1. 地图信息和 `createRadarMapInfo`。
2. 一种素材提供方式：`@cs2-toolkit/assets` 的 Provider，或通过 `createUrlRadarAssetBinding` 的 URL 绑定。
3. 渲染器与可视化组件，用于把绑定传入 `assetProvider` 与 `verifiedAssets`。

单元测试覆盖了以下事实：

- `checkMapAssetCompatibility` 可与 `createAssetProvider` 组合，生成可直接使用的 `RadarVerifiedMapAssets`。
- 未提供 `lowerUrl` 的 dual-floor 地图会被收敛为单层语义。
- `crossOrigin` 显式传 `null` 时可省略跨域标记。

```mermaid
graph TB
    MapInfo["createRadarMapInfo"]
    Binding["createUrlRadarAssetBinding"]
    AssetCompat["checkMapAssetCompatibility"]
    AssetProvider["createAssetProvider"]
    Renderer["createRadarRenderer"]

    MapInfo --> Renderer
    MapInfo --> Binding
    AssetCompat --> Renderer
    AssetProvider --> AssetCompat
    Binding --> Renderer
```

图表来源

- [packages/radar/src/assets.ts:78-156](file://packages/radar/src/assets.ts#L78-L156)
- [packages/radar/src/types.ts:9-28](file://packages/radar/src/types.ts#L9-L28)
- [packages/radar/test/replay-visual-config.test.ts:464-535](file://packages/radar/test/replay-visual-config.test.ts#L464-L535)
- [packages/radar/test/assets-integration.test.ts:166-190](file://packages/radar/test/assets-integration.test.ts#L166-L190)

**本节来源**

- [packages/radar/test/replay-visual-config.test.ts:464-535](file://packages/radar/test/replay-visual-config.test.ts#L464-L535)
- [packages/radar/test/assets-integration.test.ts:166-190](file://packages/radar/test/assets-integration.test.ts#L166-L190)

## 自定义底图与图标完整绑定示例

由于文档不应展开具体源码内容，此处仅给出应调用的 API 路径与数据组装顺序。

### 步骤一：准备地图信息

从 `@cs2-toolkit/game-data` 中取得地图定义，然后调用 `createRadarMapInfo(mapDefinition)`。返回对象应包含：

- `mapId`。
- `requiredFloors`。
- `layers`。
- `calibration.posX`、`posY`、`scale`、`referenceSize`。
- `calibration.calibrationSha256`。

### 步骤二：选择素材来源

#### 方案 A：使用 @cs2-toolkit/assets

1. 调用 `loadAssetProvider({ baseUrl })`。
2. 调用 `checkMapAssetCompatibility(mapDefinition, assetProvider)`。
3. 从返回值中取得 `verifiedAssets`。
4. 将其传给渲染器或 `<RadarView>` 的 `verifiedAssets`。

#### 方案 B：使用 URL 绑定

调用 `createUrlRadarAssetBinding(options)`，其中：

| 项 | 值 |
|---|---|
| `mapInfo` | 步骤一的结果。 |
| `defaultUrl` | 已托管的 `default` 地图 png。 |
| `lowerUrl` | 如有下层地图则提供，否则省略或传 `null`。 |
| `crossOrigin` | 默认 `'anonymous'`；如需省略则传 `null`。 |

### 步骤三：接入图标

URL 绑定的 `provider.getItemIconAsset()` 默认返回 `null`。若需要战术图标，有两种做法：

1. 使用 `@cs2-toolkit/assets` 的实际 Provider，它可通过 `getItemIconAsset(itemId)` 返回 `RadarIconAssetDescriptor`。
2. 自行封装一层 Provider，对 `RADAR_CORE_ICON_IDS` 中的 itemId 返回自定义 url。

### 步骤四：传给渲染器

将 `provider` 与 `verifiedAssets` 一起传入：

- `createRadarRenderer(canvas, options)` 的 `assetProvider`、`verifiedAssets`。
- React 模式下的 `assetProvider`、`verifiedAssets` 属性。

若资源不匹配，渲染器会通过 `onDiagnostic` 发出 `unsupported-map` 或 `map-calibration-mismatch`。

**本节来源**

- [packages/radar/README.md:200-260](file://packages/radar/README.md#L200-L260)
- [packages/radar/src/assets.ts:60-156](file://packages/radar/src/assets.ts#L60-L156)
- [packages/radar/src/types.ts:9-28](file://packages/radar/src/types.ts#L9-L28)

## 独立注入雷达素材的步骤指南

在不安装 `@cs2-toolkit/assets` 的情况下，仍可独立完成雷达素材注入。整体流程如下：

1. 安装 `@cs2-toolkit/radar` 与 `@cs2-toolkit/game-data`。
2. 准备好 `default` 层图片 url；若地图支持 `lower`，还需要 `lower` 层图片 url。
3. 从游戏快照中取得地图定义，并调用 `createRadarMapInfo(mapDefinition)`。
4. 调用 `createUrlRadarAssetBinding({ mapInfo, defaultUrl, lowerUrl, crossOrigin })`。
5. 将返回的 `provider` 与 `verifiedAssets` 交给渲染器。
6. 根据需要自行实现图标获取，或接受默认不提供图标。
7. 监听 `onStatusChange` 和 `onDiagnostic`，以便追踪加载、渲染与资源问题。

关键注意事项：

- 未提供 `lowerUrl` 时，`requiredFloors` 和 `layers` 会被收敛为单层语义。
- `width` 和 `height` 由 `calibration.referenceSize` 填充，不要手动赋予不同值。
- `origin` 固定为 `'custom'`，因此不会进入官方资源几何与 Vtex 校验路径。
- `calibrationSha256` 是运行期绑定校验的关键键值。
- 若同一 canvas 切换地图，应重新调用 `setMapResources(provider, nextVerifiedAssets)`，使 `checkedBinding` 能基于新资源重新评估。

**本节来源**

- [packages/radar/src/assets.ts:78-156](file://packages/radar/src/assets.ts#L78-L156)
- [packages/radar/src/types.ts:9-28](file://packages/radar/src/types.ts#L9-L28)
- [packages/radar/README.md:202-246](file://packages/radar/README.md#L202-L246)

## 性能与错误处理建议

### 取消语义的性能意义

`loadImage` 支持 `AbortSignal`，适合以下场景：

- 快速切图时丢弃旧的地图下载。
- 页面销毁或 render cycle 提前结束时释放资源。
- 在长连接回放或频繁地图切换中避免多余流量。

实现上，取消会触发通用清理函数，清除 `onload`、`onerror` 并移除信号监听器，同时通过 `removeAttribute('src')` 停止图片请求。

### 避免重复诊断

渲染器记录最近一次发出的诊断 key，防止同一 `code`、`mapId`、`url` 的组合在每帧中重复上报。这对控制台日志或遥测系统很重要。

### 图片缓存责任边界

官方包的注释明确指出：`loadImage` 返回的图片资源归属 Provider 实例共享缓存，渲染器只借用绘制引用，不能调用销毁方法。自定义 Provider 应保持此约定，避免渲染阶段关闭或释放仍被 GPU 纹理引用的图片。

### 尺寸与校准一致性

`checkMapAssetCompatibility` 要求官方资源尺寸为正数，并在部分分支中期望 `1024x1024` 与 game-data 声明对齐。URL 绑定走 `custom` 路径，因此主要依赖 `calibrationSha256` 与 `requiredFloors` 保证行为稳定。

**本节来源**

- [packages/radar/src/assets.ts:100-142](file://packages/radar/src/assets.ts#L100-L142)
- [packages/assets/src/compatibility.ts:100-190](file://packages/assets/src/compatibility.ts#L100-L190)
- [packages/assets/src/types.ts:52-63](file://packages/assets/src/types.ts#L52-L63)

## 常见问题排查

### 渲染状态一直为 unavailable

常见原因：

- `createRadarMapInfo` 未正确注入 `requiredFloors` 或 `calibrationSha256`。
- `verifiedAssets` 与 `state` 中的 `mapId` 或 `calibrationSha256` 不一致。
- `lower` 楼层出现在 `requiredFloors` 中，但 `verified.floors.lower` 不存在。
- `lowerUrl` 未提供，但地图元信息仍保留了下层语义。

此时应检查 `onDiagnostic` 输出的 `unsupported-map` 或 `map-calibration-mismatch`。

### 切图后旧图片仍在占用网络资源

如果上游没有使用 `AbortController` + `AbortSignal`，旧图片加载不会被取消。URL 绑定虽然支持信号，但如果调用方未在加载链路上传递该信号，仍然可能出现挂起请求。

### 图标始终不显示

URL 绑定中的 `getItemIconAsset` 默认返回 `null`。若无 `@cs2-toolkit/assets`，需要自行提供 Provider 实现，并为 `RADAR_CORE_ICON_IDS` 中需要的 id 返回 `RadarIconAssetDescriptor`。

### 自定义地图坐标偏移

`width` 与 `height` 应来自 `calibration.referenceSize`。若宿主传入的 `mapInfo` 中 `referenceSize` 与实际图片不符，纹理可能拉伸，导致玩家位置、爆炸位置和投掷物投影出现偏差。

**本节来源**

- [packages/radar/src/renderer.ts:94-150](file://packages/radar/src/renderer.ts#L94-L150)
- [packages/radar/src/assets.ts:100-142](file://packages/radar/src/assets.ts#L100-L142)

## 结论

`RadarAssetProvider` 把地图素材、图标与图片加载解耦成最小稳定契约。`createUrlRadarAssetBinding` 则在不调用 `@cs2-toolkit/assets` 的前提下，提供了一组安全、可取消、具备明确单层收敛行为的 URL 绑定。

对于生产环境：

- 如果已有 `@cs2-toolkit/assets`，优先使用 `checkMapAssetCompatibility` 产出的 `verifiedAssets`，以获得官方资源完整性校验。
- 如果部署自有雷达素材，请确保 `calibrationSha256`、`requiredFloors`、`width`、`height` 与 `referenceSize` 严格一致。
- 对切图、地图切换和页面销毁使用 `AbortSignal`，降低网络和内存压力。
- 订阅 `onDiagnostic`，通过 `unsupported-map`、`map-calibration-mismatch` 快速定位素材装配问题。

这套结构的核心价值是：类型与校验集中在少数几个接口中，而真正的数据来源、托管方式和加载策略可以由宿主自由选择。