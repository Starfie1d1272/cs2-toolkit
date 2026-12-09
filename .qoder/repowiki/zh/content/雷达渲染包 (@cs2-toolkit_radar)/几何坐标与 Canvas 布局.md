# 几何坐标与 Canvas 布局

<cite>
**本文引用的文件**   
- [geometry.ts](file://packages/radar/src/geometry.ts)
- [effect-geometry.ts](file://packages/radar/src/effect-geometry.ts)
- [types.ts](file://packages/radar/src/types.ts)
- [index.ts](file://packages/radar/src/index.ts)
- [maps.ts](file://packages/game-data/src/maps.ts)
- [game-data types.ts](file://packages/game-data/src/types.ts)
- [radar geometry test](file://packages/radar/test/geometry.test.ts)
</cite>

## 目录

1. [引言](#引言)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能考量](#性能考量)
8. [故障排查指南](#故障排查指南)
9. [结论](#结论)
10. [附录](#附录)

## 引言

CS2 小地图雷达需要把游戏世界中的三维坐标投影到用户屏幕上的二维 Canvas。这个投影链条有三个关键阶段：

- **世界坐标**由游戏数据中的 `MapCalibration` 定义，包括左下角起点、全局缩放和参考尺寸。
- **归一化坐标**是 `[0, 1] × [0, 1]` 的概览空间，使不同地图、不同分辨率的雷达使用统一数学描述。
- **Canvas 像素坐标**以固定的逻辑画布尺寸为基础，通过视口裁剪、矩形适配、缩放和交互反转得到最终绘制位置。

本文聚焦 `packages/radar/src/geometry.ts` 与 `packages/radar/src/effect-geometry.ts`，说明世界坐标到归一化像素再到屏幕坐标的完整转换链，并解释多图层地图、自定义 placement、烟雾效果几何以及校准哈希匹配策略。

## 项目结构

与本次文档相关的代码主要集中在两个包中：

- `@cs2-toolkit/game-data`：提供 `MapCalibration`、地图解析、`worldToNormalized`、`normalizedToReferencePixel`、`classifyMapLayer` 等基础坐标与层级工具。
- `@cs2-toolkit/radar`：封装雷达 Canvas 布局、视口、矩形、缩放、交互坐标反查及特效几何。

```mermaid
graph TB
    GameData["游戏数据 MapCalibration<br/>posX / posY / scale / referenceSize / splitZ"]
    Geometry["@cs2-toolkit/radar/geometry.ts"]
    EffectGeometry["@cs2-toolkit/radar/effect-geometry.ts"]
    RadarTypes["@cs2-toolkit/radar/types.ts"]
    Renderer["Canvas/WebGL 渲染层"]

    GameData --> Geometry
    Geometry --> Renderer
    GameData --> RadarTypes
    EffectGeometry --> Renderer
```

**图示来源**  
- [maps.ts:118-174](file://packages/game-data/src/maps.ts#L118-L174)
- [geometry.ts:1-18](file://packages/radar/src/geometry.ts#L1-L18)
- [effect-geometry.ts:1-14](file://packages/radar/src/effect-geometry.ts#L1-L14)
- [types.ts:1-10](file://packages/radar/src/types.ts#L1-L10)

**章节来源**  
- [geometry.ts:1-18](file://packages/radar/src/geometry.ts#L1-L18)
- [maps.ts:118-174](file://packages/game-data/src/maps.ts#L118-L174)

## 核心组件

### 世界坐标到归一化坐标的三段式处理

世界坐标到归一化坐标的实际数学位于游戏数据层：

- `worldToNormalized` 用 `(x - posX) / scale / referenceSize` 计算横坐标。
- `y` 方向按 `(posY - y) / scale / referenceSize` 计算，将游戏 Y 轴向上增长转为画布 Y 轴向下增长的逻辑。
- `normalizedToReferencePixel` 只乘 `referenceSize`，用于在 0 到 1 坐标与像素之间缩放。
- `classifyMapLayer` 根据 `z` 和 `splitZ` 判定 `'default' | 'lower' | 'single' | 'unknown'`。

雷达层把这些函数以命名导入方式引入，再重新导出，使外部消费者可以通过 `@cs2-toolkit/radar` 拿到相同的世界 → 归一化能力。

**章节来源**  
- [maps.ts:118-174](file://packages/game-data/src/maps.ts#L118-L174)
- [geometry.ts:1-18](file://packages/radar/src/geometry.ts#L1-L18)
- [game-data types.ts:74-120](file://packages/game-data/src/types.ts#L74-L120)

### RADAR_CANVAS_GEOMETRY 的设计

`RADAR_CANVAS_GEOMETRY` 定义了雷达固定逻辑画布的三个常量：

| 常量名 | 值 | 含义与设计原因 |
|---|---:|---|
| `logicalSize` | 1000 | 所有内部逻辑坐标、缩放基准、`clientPointToNormalized` 的归一化窗口都以 1000×1000 为基准，降低浮点缩放差异带来的边界误差。 |
| `inset` | 10 | 留白边距，把归一化 `(0, 0)` 映射到逻辑画布的左上偏内区域，防止贴边内容被裁剪或点击边缘模糊。 |
| `artworkSize` | 980 | 有效 artwork 宽度；与 `logicalSize` 差值正好等于两侧 `inset` 之和，确保无裁剪布局下归一化 X/Y 恰好填满 10 到 990 区间。 |

这种“逻辑尺寸 − 左右/上 inset = artwork”的组合，使得：

- 默认无视口时，`(0, 0)` 落到 `(10, 10)`，`(1, 1)` 落到 `(990, 990)`。
- 有视口时，`radarCanvasPoint` 按相对比例在 `rect` 中重采样。
- `radarCanvasArtworkRect` 能在正方形逻辑画布中以居中、保持纵横比的方式插入非正方形 artwork。

**章节来源**  
- [geometry.ts:20-26](file://packages/radar/src/geometry.ts#L20-L26)
- [geometry.ts:240-259](file://packages/radar/src/geometry.ts#L240-L259)
- [geometry.ts:274-288](file://packages/radar/src/geometry.ts#L274-L288)

### NormalizedRadarPoint 类型契约

`NormalizedRadarPoint` 表示已归一化的 XY 点，只有 `x` 和 `y` 两个只读数字字段。它代表地图概览中的相对位置，不携带像素、缩放或 DOM 信息。

该类型同时作为 `radarCanvasPoint` 的输入、`clientPointToNormalized` 的反向结果，也间接服务于半径、特效点和视口判断。

**章节来源**  
- [geometry.ts:28-32](file://packages/radar/src/geometry.ts#L28-L32)
- [geometry.ts:274-288](file://packages/radar/src/geometry.ts#L274-L288)
- [geometry.ts:308-349](file://packages/radar/src/geometry.ts#L308-L349)

### RadarCanvasViewport、RadarCanvasRect、RadarCanvasPlacement 与 RadarZoomState

`RadarCanvasViewport` 表示归一化视图，四个字段均为相对 `0–1` 范围：

| 字段 | 含义 |
|---|---|
| `x` | 视图在归一化概览空间中的左边界 |
| `y` | 视图上边界 |
| `width` | 视图宽度占概览的比例 |
| `height` | 视图高度占概览的比例 |

`RadarCanvasRect` 表示 Canvas 逻辑像素矩形，单位为内部逻辑像素。两者通过 `fitPlacement`、`selectLayerPlacement`、`radarCanvasPoint`、`clientPointToNormalized` 相互绑定。

`RadarCanvasPlacement` 把一个“归一化视口”和一个“逻辑像素矩形”绑定在一起。这允许：

- 同一世界点在不同图层中对应不同屏幕区域。
- 全屏全图与 de_nuke lower floor 的局部放大共享同一个 `worldToNormalized` 计算。
- `fitPlacement` 在不拉伸的前提下居中对齐宽高比。

`RadarZoomState` 包含 `x`、`y`、`scale`，描述用户在 1000×1000 逻辑空间中的平移与缩放中心。`clientPointToNormalized` 使用它们把 DOM 点击坐标反查回归一化坐标。

**章节来源**  
- [geometry.ts:34-72](file://packages/radar/src/geometry.ts#L34-L72)
- [geometry.ts:152-176](file://packages/radar/src/geometry.ts#L152-L176)
- [geometry.ts:240-259](file://packages/radar/src/geometry.ts#L240-L259)
- [geometry.ts:308-349](file://packages/radar/src/geometry.ts#L308-L349)

### RadarLayoutPreset、RadarCustomPlacements 与 RadarSiteBadge

`RadarLayoutPreset` 是三种布局预设：`clean`、`broadcast`、`canonical`。

`RadarCustomPlacements` 是一个字符串 key 到 layout 条目的不可变映射，key 通常为地图 ID。每个条目可以是：

- 直接的一个 `RadarCanvasPlacement`；
- 按 `MapLayer` 键选择 floor 的 Partial 映射；
- `null`，表示显式禁用某个 floor 的裁剪。

`RadarSiteBadge` 描述 A/B 点的显示标记，包含标签、归一化位置和目标图层。de_ancient、de_vertigo、de_nuke 的已知布局可通过 `calibrationSha256` 精确打开这些标记。

**章节来源**  
- [geometry.ts:63-72](file://packages/radar/src/geometry.ts#L63-L72)
- [geometry.ts:74-86](file://packages/radar/src/geometry.ts#L74-L86)
- [geometry.ts:195-204](file://packages/radar/src/geometry.ts#L195-L204)
- [geometry.ts:209-222](file://packages/radar/src/geometry.ts#L209-L222)

## 架构总览

下图展示一次典型世界坐标 → 归一化坐标 → Canvas 坐标的调用路径。

```mermaid
sequenceDiagram
    participant Consumer as "雷达使用者"
    participant Geometry as "geometry.ts"
    participant GameDataMaps as "game-data/maps.ts"
    participant Canvas as "Canvas 绘制"

    Consumer->>Geometry: worldToCanvasPoint(worldPos, calibration, placement)
    Geometry->>GameDataMaps: worldToNormalized(worldPos, calibration)
    GameDataMaps-->>Geometry: normalized Point2D
    Geometry->>Geometry: radarCanvasPoint(normalized, viewport, rect)
    Geometry-->>Consumer: logical canvas Point2D
    Consumer->>Canvas: 使用逻辑像素坐标绘图
```

**图示来源**  
- [geometry.ts:296-306](file://packages/radar/src/geometry.ts#L296-L306)
- [geometry.ts:274-288](file://packages/radar/src/geometry.ts#L274-L288)
- [maps.ts:130-145](file://packages/game-data/src/maps.ts#L130-L145)

下面的流程图说明布局决策优先级：`customPlacements` 优先于 `KNOWN_MAP_LAYOUTS`，后者只在 `calibrationSha256` 完全匹配时生效，否则返回 null，由调用方走 canonical 全图行为。

```mermaid
flowchart TD
    Start(["resolveRadarCanvasPlacement(mapId, layer, layout, customPlacements, calibrationSha256)"])
    CustomCheck{"customPlacements 中包含 mapId?"}
    CustomResolve["读取自定义条目<br/>selectLayerPlacement(entry, layer)"]
    CanonicalCheck{"layout === 'canonical'?"}
    KnownCheck{"KNOWN_MAP_LAYOUTS 中存在 mapId<br/>且 calibrationSha256 精确匹配?"}
    PresetSelect["选择 clean 或 broadcast<br/>selectLayerPlacement(presetEntry, layer)"]
    Fallback(["返回 null<br/>调用方使用 canonical 全图布局"])
    End(["返回 RadarCanvasPlacement 或 null"])

    Start --> CustomCheck
    CustomCheck -->|是| CustomResolve --> End
    CustomCheck -->|否| CanonicalCheck
    CanonicalCheck -->|是| Fallback --> End
    CanonicalCheck -->|否| KnownCheck
    KnownCheck -->|是| PresetSelect --> End
    KnownCheck -->|否| Fallback --> End
```

**图示来源**  
- [geometry.ts:201-222](file://packages/radar/src/geometry.ts#L201-L222)
- [geometry.ts:234-251](file://packages/radar/src/geometry.ts#L234-L251)

## 详细组件分析

### KNOWN_MAP_LAYOUTS 的精确定位表

`KNOWN_MAP_LAYOUTS` 用地图 ID 与 `calibrationSha256` 共同构成键空间。只有当运行时传入的校准哈希与注册项一致时，才应用精确裁剪布局和 site badge。

#### de_ancient

| 字段 | 值或结构 |
|---|---|
| `calibrationSha256` | 精确匹配哈希 |
| `clean` | `ANCIENT_PLACEMENT` |
| `broadcast` | 与 `clean` 相同的全图裁剪 |
| `siteBadges` | A 点在 `layer: 'single'` 的 `(0.302, 0.26)`，B 点在 `layer: 'single'` 的 `(0.8, 0.4)` |

de_ancient 是单层地图，因此 site badges 都指向 `'single'` 层。`viewport` 宽度约 81%，高度约 95%，`rect` 起始于 `(55, 4)`，宽 890、高 992。

#### de_vertigo

| 字段 | 值或结构 |
|---|---|
| `calibrationSha256` | 精确匹配哈希 |
| `clean` | `VERTIGO_PLACEMENT` |
| `broadcast` | 与 `clean` 相同 |

`VERTIGO_PLACEMENT` 的视口从 `(0.075, 0.1)` 开始，宽 0.78、高 0.78；逻辑矩形为 `(25, 15)`、宽 950、高 950。

#### de_nuke

de_nuke 是唯一支持 default 与 lower 两套 layout 的地图。

| 键 | `viewport` | `rect` |
|---|---|---|
| `NUKE_DEFAULT_PLACEMENT.default` | `(0.04, 0.22)`，宽 0.94、高 0.56 | `(0, 0)`，宽 980、高 595 |
| `NUKE_DEFAULT_PLACEMENT.lower` | `(0.5, 0.28)`，宽 0.2、高 0.52 | `(90, 460)`，宽 280、高 540 |
| `NUKE_BROADCAST_DEFAULT_PLACEMENT.default` | 复用 default 视口 | `(55, -35)`，宽 923、高 560 |
| `NUKE_BROADCAST_DEFAULT_PLACEMENT.lower` | 复用 lower 视口 | `(170, 400)`，宽 210、高 405 |

de_nuke 的 site badges：

- A 点：`(0.58, 0.48)`，`layer: 'default'`。
- B 点：`(0.58, 0.58)`，`layer: 'lower'`。

这表明 A 点与 B 点分别属于不同楼层，必须通过图层区分站点标记归属。

#### unknown calibration 的回退策略

`resolveRadarCanvasPlacement` 的行为如下：

1. 若 `customPlacements` 中包含 `mapId`，直接走自定义解析。
2. 若 `layout` 是 `'canonical'`，返回 `null`。
3. 若没有 `KNOWN_MAP_LAYOUTS[mapId]`、未提供 `calibrationSha256`，或哈希不匹配，也返回 `null`。
4. 只有全部满足时才选择 `clean` 或 `broadcast` 条目，再通过 `selectLayerPlacement` 解析指定图层。

`canonical` 语义不是“回到某个硬编码全图 rectangle”，而是“不要应用任何已知精准裁剪”。调用方通常据此改用 `radarCanvasPoint(point, null)` 或 `worldToCanvasPoint(point, calibration)` 的全图表现。测试确认旧校准、缺失校准以及 `canonical` preset 都应返回 null。

**章节来源**  
- [geometry.ts:120-189](file://packages/radar/src/geometry.ts#L120-L189)
- [geometry.ts:201-222](file://packages/radar/src/geometry.ts#L201-L222)
- [radar geometry test:38-96](file://packages/radar/test/geometry.test.ts#L38-L96)

### fitPlacement 的宽高比居中算法

`fitPlacement` 对单个 `RadarCanvasPlacement` 执行以下计算：

1. 如果输入为 `null`，直接返回 `null`。
2. 取 `rect.width / viewport.width` 与 `rect.height / viewport.height` 的较小值作为缩放比例。
3. 用该缩放比例生成 `width`、`height`。
4. 把原始 `rect.x`、`rect.y` 加上宽高差的一半，形成居中后的新矩形。
5. 返回包含原 `viewport` 与新居中 `rect` 的副本。

这样做的原因是：已知布局中的 `rect` 是设计者提供的目标像素框，但渲染端可能因视口比例变化而需要调整。`Math.min` 保证不会超出视口，多余的空白通过偏移居中。

```mermaid
flowchart TD
    Input(["输入 placement 或 null"])
    NullCheck{"placement 是否为 null?"}
    ComputeScale["scale = min(rect.width / viewport.width,<br/>rect.height / viewport.height)"]
    Size["width = viewport.width × scale<br/>height = viewport.height × scale"]
    Center["newRect.x = rect.x + (rect.width - width) / 2<br/>newRect.y = rect.y + (rect.height - height) / 2"]
    ReturnFit["返回 { viewport, newRect }"]

    Input --> NullCheck
    NullCheck -->|是| ReturnNull["返回 null"]
    NullCheck -->|否| ComputeScale --> Size --> Center --> ReturnFit
```

**图示来源**  
- [geometry.ts:189-201](file://packages/radar/src/geometry.ts#L189-L201)

**章节来源**  
- [geometry.ts:189-201](file://packages/radar/src/geometry.ts#L189-L201)

### selectLayerPlacement 的图层选择规则

`selectLayerPlacement` 接收一个条目和目标 `layer`，返回经过 `fitPlacement` 的结果或 `null`。

规则顺序如下：

1. 如果条目本身已经是 `{ viewport, rect }` 对象，直接对它调用 `fitPlacement`。
2. 如果 `layer === 'single'`，取 `entry.single`；若不存在则视为 `null`。
3. 否则，把 `'default'` 和 `'lower'` 保留，其他值归约为 `'default'`。
4. 先从 `entry[layerKey]` 取值；若存在就使用该值，即使它为 `null`。
5. 若 `entry[layerKey]` 不存在，回退到 `entry.default`。
6. 对最终对象调用 `fitPlacement`。

这里的一个重要细节是第 4 步：显式写 `lower: null` 会返回 `null`，而不是自动回退到 default。测试验证了这一点。

```mermaid
flowchart TD
    Entry["条目标记 entry"]
    Layer["目标 layer"]
    IsPlacementObject{"entry 是否含有 viewport 和 rect?"}
    SingleCheck{"layer 是否为 single?"}
    NormalizeKey["normalize layer to default/lower"]
    LookupKey{"entry[normalizedKey] 是否存在?"}
    FinalObject{"最终对象"}
    Fit["fitPlacement(FinalObject)"]
    Result(["返回 RadarCanvasPlacement 或 null"])

    Entry --> IsPlacementObject
    IsPlacementObject -->|是| Fit --> Result
    IsPlacementObject -->|否| SingleCheck
    SingleCheck -->|是| FinalSingle["entry.single ?? null"] --> Fit --> Result
    SingleCheck -->|否| NormalizeKey --> LookupKey
    LookupKey -->|是| UseKey["使用 entry[key]，允许 null"] --> FinalObject --> Fit --> Result
    LookupKey -->|否| UseDefault["使用 entry.default ?? null"] --> FinalObject --> Fit --> Result
```

**图示来源**  
- [geometry.ts:222-234](file://packages/radar/src/geometry.ts#L222-L234)

**章节来源**  
- [geometry.ts:222-234](file://packages/radar/src/geometry.ts#L222-L234)
- [radar geometry test:97-120](file://packages/radar/test/geometry.test.ts#L97-L120)

### 多图层 de_nuke 的 default 层与 lower 层差异

de_nuke 的 default 层和 lower 层使用不同的视口与逻辑矩形。下面是两者的精确数值对比。

| 布局预设 | 图层 | 视口 | 逻辑像素矩形 |
|---|---|---|---|
| `clean` | `default` | `(0.04, 0.22)`，宽 0.94、高 0.56 | `(0, 0)`，宽 980、高 595 |
| `clean` | `lower` | `(0.5, 0.28)`，宽 0.2、高 0.52 | `(90, 460)`，宽 280、高 540 |
| `broadcast` | `default` | 复用 clean default 视口 | `(55, -35)`，宽 923、高 560 |
| `broadcast` | `lower` | 复用 clean lower 视口 | `(170, 400)`，宽 210、高 405 |

从可视化角度看：

- default 层占据更宽的横向范围，但只覆盖上半部分高度。
- lower 层在 default 层右侧，宽度缩小到约五分之一，高度更高并向右下方移动。
- `broadcast` 预设保持相同的归一化视口，但把 `rect` 整体移动到更适合广播 UI 的位置，例如 lower 层向左上收缩并减少高度。
- de_nuke 的 B 点位于 lower 层，A 点位于 default 层，因此站点标签也必须随图层变化。

```mermaid
graph TB
    subgraph CleanLayout["clean 默认布局"]
        DefaultLayer["default 层<br/>viewport: 0.04, 0.22<br/>size: 0.94 × 0.56"]
        LowerLayer["lower 层<br/>viewport: 0.5, 0.28<br/>size: 0.2 × 0.52"]
    end

    subgraph BroadcastLayout["broadcast 默认布局"]
        BroadcastDefault["default 层<br/>rect: 55, -35<br/>size: 923 × 560"]
        BroadcastLower["lower 层<br/>rect: 170, 400<br/>size: 210 × 405"]
    end

    DefaultLayer --> BroadcastDefault
    LowerLayer --> BroadcastLower
```

**图示来源**  
- [geometry.ts:106-152](file://packages/radar/src/geometry.ts#L106-L152)
- [geometry.ts:159-175](file://packages/radar/src/geometry.ts#L159-L175)

**章节来源**  
- [geometry.ts:106-189](file://packages/radar/src/geometry.ts#L106-L189)

### resolveRadarCanvasPlacement 的优先级

函数的调用签名为：

```text
resolveRadarCanvasPlacement(
  mapId,
  layer,
  layout = 'clean',
  customPlacements,
  calibrationSha256
)
```

优先级如下：

1. **自定义 placement 优先**：只要 `customPlacements[mapId]` 存在，就会用它解析图层条目，跳过 `KNOWN_MAP_LAYOUTS` 与 `canonical` 分支。
2. **canonical 强制无裁剪**：如果 `layout` 是 `'canonical'`，函数立即返回 `null`，不查看已知布局。
3. **精确校准哈希匹配**：只有当地图存在已知布局，且 `calibrationSha256` 与注册项完全一致时，才继续。
4. **预设选择**：`broadcast` 使用 `known.broadcast`，其余使用 `known.clean`。
5. **失败回退**：任一条件不满足就返回 `null`。

对于 de_nuke 的自定义 placement，`customPlacements` 可写成：

```text
{
  de_nuke: {
    lower: {
      viewport: { x, y, width, height },
      rect: { x, y, width, height }
    }
  }
}
```

也可以对整个地图写成一个 `RadarCanvasPlacement`，或者对多个图层写入 Partial Record。显式值为 `null` 会使该图层返回 null，而不是隐藏整张地图。

**章节来源**  
- [geometry.ts:201-222](file://packages/radar/src/geometry.ts#L201-L222)
- [radar geometry test:57-120](file://packages/radar/test/geometry.test.ts#L57-L120)

### effect-geometry.ts 的伪随机种子扩散

`effect-geometry.ts` 实现了三个主要能力：

| 导出项 | 参数 | 输出 | 作用 |
|---|---|---|---|
| `smokeLobes(seed, radius)` | 字符串种子、半径 | `SmokeLobe[]` | 生成主瓣加八个扩散花瓣 |
| `smokeContour(seed, radius, segments)` | 字符串种子、半径、线段数 | `RadarEffectPoint[]` | 生成带旋转的种子圆形轮廓点 |
| `effectCentroid(points)` | 点数组 | `RadarEffectPoint \| null` | 计算重心，空数组返回 null |

内部的 `seedValue` 采用线性同余式组合：

- 初始值 17；
- 逐字符乘以 131 再加字符码后模 `2147483647`。

`unit(seed, salt)` 在此基础上再次加盐并做二次散列，然后把结果归一化到 `0–1`。

`smokeLobes` 的行为：

- 用 `unit(seed, 1)` 得到初始旋转角度。
- 先生成中心瓣，半径为 `radius * 0.72`。
- 循环 8 次生成外围瓣，角度由旋转、均分角和扰动共同决定。
- 距离按 `radius × (0.24 + unit × 0.2)` 计算。
- 每个花瓣半径按 `radius × (0.42 + unit × 0.16)` 计算。

`smokeContour` 默认 `segments = 18`，按等分角度加上随机初始旋转后，生成单位圆附近的折线点。

`effectCentroid` 对所有点做算术平均。如果输入为空，返回 `null`。

```mermaid
flowchart TD
    Seed["种子 seed"]
    SeedValue["seedValue(seed): 初始 17，每字符乘 131 加字符码取模"]
    Unit["unit(seed, salt)<br/>二次散列并归一化到 0–1"]
    LobeCount["主瓣 1 个 + 外瓣 8 个"]
    SmokeLobes["返回 SmokeLobe[]"]
    Contour["按 segments 等分角度 + 随机旋转<br/>生成 RadarEffectPoint[]"]
    Centroid["对点数组求平均<br/>空数组返回 null"]

    Seed --> SeedValue --> Unit
    Unit --> LobeCount --> SmokeLobes
    Seed --> Contour
    Contour --> Centroid
```

**图示来源**  
- [effect-geometry.ts:1-63](file://packages/radar/src/effect-geometry.ts#L1-L63)

**章节来源**  
- [effect-geometry.ts:1-63](file://packages/radar/src/effect-geometry.ts#L1-L63)

## 依赖关系分析

geometry.ts 对外暴露的坐标能力实际上是对 game-data 模块的重述。雷达类型层则把 `MapCalibration`、`MapDefinition`、`MapLayer` 等类型进一步包装进 `RadarMapInfo`，并补充 `createRadarMapInfo`。

```mermaid
graph LR
    GameDataTypes["game-data/src/types.ts"]
    GameDataMaps["game-data/src/maps.ts"]
    RadarGeometry["radar/src/geometry.ts"]
    RadarTypes["radar/src/types.ts"]
    RadarIndex["radar/src/index.ts"]

    GameDataTypes --> GameDataMaps
    GameDataTypes --> RadarGeometry
    GameDataMaps --> RadarGeometry
    RadarGeometry --> RadarTypes
    RadarGeometry --> RadarIndex
    RadarTypes --> RadarIndex
```

**图示来源**  
- [geometry.ts:1-18](file://packages/radar/src/geometry.ts#L1-L18)
- [types.ts:1-10](file://packages/radar/src/types.ts#L1-L10)
- [index.ts:1-12](file://packages/radar/src/index.ts#L1-L12)

依赖关系特点：

- `geometry.ts` 只依赖 `@cs2-toolkit/game-data`，不耦合渲染器。
- `index.ts` 主要负责集中导出公共 API，不包含坐标布局实现。
- `types.ts` 负责把 game-data 类型和资产类型合并为雷达呈现接口。
- `effect-geometry.ts` 独立于 `geometry.ts`，仅依赖自身导出的点类型。

**章节来源**  
- [index.ts:1-74](file://packages/radar/src/index.ts#L1-L74)
- [types.ts:1-35](file://packages/radar/src/types.ts#L1-L35)
- [geometry.ts:1-18](file://packages/radar/src/geometry.ts#L1-L18)

## 性能考量

- `RADAR_CANVAS_GEOMETRY` 使用 `Object.freeze` 声明，适合跨帧重复读取而不创建新对象。
- `KNOWN_MAP_LAYOUTS` 也是冻结对象，避免运行时误改部署配置。
- `fitPlacement` 只做常数次数学运算，不应成为热点瓶颈；真正的热点是每帧大量点的 `radarCanvasPoint` 和 `radarCanvasRadius` 调用。
- `radarCanvasPoint` 在无 placement 时使用轻量快捷路径，避免每次都创建 artwork 矩形。
- `clientPointToNormalized` 在进入任何计算前批量校验数值有效性，可减少后续除零或无效投影导致的错误传播成本。
- `smokeLobes`、`smokeContour` 使用固定循环长度 8 和默认 18 段，适合预计算轮廓并在帧间重用。

建议：

- 在每帧绘制前缓存 `RadarCanvasPlacement`，不要在渲染循环中重复构造。
- 把 `smokeContour` 的输出作为可缓存轨迹，仅在种子、半径、分段变化时重建。
- 如果大量点进行 `radarPointInsideViewport` 判断，优先考虑提前进行 AABB 裁剪，再进入逐点比较。

## 故障排查指南

### 自定义 placement 没有生效

常见原因：

- `mapId` 与 `customPlacements` 的 key 不一致。
- `layout` 传入 `'canonical'`，此时函数直接返回 `null`。
- 没有传 `customPlacements`，但期望命中 `KNOWN_MAP_LAYOUTS`，同时缺少 `calibrationSha256`。
- 传入的 `calibrationSha256` 与注册哈希不完全一致，包含多余空格或版本后缀会导致匹配失败。

排查方法：先用不含 `calibrationSha256` 的调用确认是否返回 `null`，再逐步加入 exact hash，最后替换为 `customPlacements`。

### de_nuke 的 lower 层显示异常

de_nuke 的 lower 层布局明确依赖 `layer: 'lower'`。如果调用层是 `'default'`，则会解析 default 布局。检查：

- 调用 `resolveRadarCanvasPlacement(..., 'lower', ...)`` 时是否传入正确图层；
- `customPlacements` 中 lower 是否写成了 `null`，这会显式禁止该图层裁剪；
- `KNOWN_MAP_LAYOUTS` 中的 `calibrationSha256` 是否与运行时 `RadarMapInfo.calibrationSha256` 一致；
- site badge 的 `layer` 是否正确指向 `'default'` 或 `'lower'`。

### clientPointToNormalized 返回 null

函数会在以下情况下返回 `null`：

- 客户端点坐标或 canvas 矩形含非有限值；
- canvas 宽或高小于等于 0；
- zoom scale 不是正数；
- placement 的 `rect.width` 或 `rect.height` 小于等于 0。

这些保护可以避免除法错误或指针落在非法映射区域。

### smoke 特效形状变化不符合预期

`smokeLobes` 和 `smokeContour` 的行为完全取决于 `seed` 字符串。改变任何字符都会得到完全不同的花瓣角度、距离和半径。若需要稳定回放，必须在相同游戏时间或相同事件标识下使用相同种子。

**章节来源**  
- [geometry.ts:189-234](file://packages/radar/src/geometry.ts#L189-L234)
- [geometry.ts:308-349](file://packages/radar/src/geometry.ts#L308-L349)
- [effect-geometry.ts:16-32](file://packages/radar/src/effect-geometry.ts#L16-L32)
- [radar geometry test:38-120](file://packages/radar/test/geometry.test.ts#L38-L120)

## 结论

这套坐标体系的核心价值在于把“游戏世界坐标系”和“Canvas 显示坐标系”彻底分离：

- 世界到归一化的过程集中在 `game-data/maps.ts`，只依赖 `posX`、`posY`、`scale`、`referenceSize`。
- `radar.geometry.ts` 维护固定逻辑画布、视口、矩形、zoom 和图层选择。
- `KNOWN_MAP_LAYOUTS` 用 `mapId` + `calibrationSha256` 双键精确定位布局，保证只有与注册资源一致的运行时才能启用裁剪版布局。
- `customPlacements` 为第三方或未来地图提供覆盖入口，但不破坏 canonical 的全图回退安全网。
- `effect-geometry.ts` 提供基于确定性种子的烟雾花瓣与轮廓，保证同一地图同一事件的视觉一致性。

在实际使用中，推荐流程是：先用 `MapCalibration` 和世界坐标计算归一化坐标，再用 `resolveRadarCanvasPlacement` 取得 placement，最后用 `radarCanvasPoint`、`radarCanvasRadius`、`clientPointToNormalized` 完成渲染、半径投影与交互回查。

## 附录

### 世界到 Canvas 的实用方法速查

| 方法 | 输入 | 输出 |
|---|---|---|
| `worldToNormalized` | 世界点 + calibration | `[0, 1]` 归一化点 |
| `normalizedToReferencePixel` | 归一化点 + referenceSize | 像素点 |
| `classifyMapLayer` | z + splitZ | `'default' | 'lower' | 'single' | 'unknown'` |
| `resolveRadarCanvasPlacement` | mapId、layer、layout、customPlacements、hash | placement 或 null |
| `resolveRadarSiteBadges` | mapId、hash | site badges |
| `radarCanvasPoint` | 归一化点 + viewport/rect | 逻辑像素点 |
| `radarCanvasRadius` | 归一化半径 + viewport/rect | 逻辑像素半径 |
| `worldToCanvasPoint` | 世界点 + calibration + placement | 逻辑像素点 |
| `clientPointToNormalized` | DOM 点 + canvasRect + placement + zoom | 归一化点或 null |
| `radarCanvasArtworkRect` | viewport | 居中 artwork 矩形 |
| `radarPointInsideViewport` | 点 + viewport | 布尔 |

### 自定义 placement 配置示例

下面给出可在 `resolveRadarCanvasPlacement` 第三个参数之后传入的 `customPlacements` 结构示例。它以地图 ID 为 key，按需求覆盖 entire placement 或单个 floor。

```json
{
  "de_nuke": {
    "lower": {
      "viewport": {
        "x": 0.4,
        "y": 0.4,
        "width": 0.2,
        "height": 0.2
      },
      "rect": {
        "x": 100,
        "y": 100,
        "width": 200,
        "height": 200
      }
    }
  }
}
```

如果需要让 lower 层不进行裁剪，可以在该 floor 处赋 `null`；如果希望整个地图的 layout 都由开发者接管，可以直接在 `de_nuke` key 上写单个 `RadarCanvasPlacement`。

### 常用地图校准数据摘要

| 地图 | 用途 | 关键坐标来源 |
|---|---|---|
| de_ancient | clean/broadcast + A/B site badge | `posX`、`posY`、`scale`、`referenceSize`、`splitZ = null` |
| de_vertigo | clean/broadcast 全图裁剪 | 同上 |
| de_nuke | default 与 lower 分开定位 | `splitZ` 决定层级，A/B badge 按 default/lower 拆分 |

所有地图的世界→归一化转换都来自同一组 `MapCalibration` 字段，区别仅在于 `referenceSize`、`posX`、`posY`、`scale`、`splitZ` 和 `calibrationSha256`。

**章节来源**  
- [geometry.ts:106-222](file://packages/radar/src/geometry.ts#L106-L222)
- [geometry.ts:240-349](file://packages/radar/src/geometry.ts#L240-L349)
- [maps.ts:118-174](file://packages/game-data/src/maps.ts#L118-L174)
- [types.ts:11-23](file://packages/radar/src/types.ts#L11-L23)
- [radar geometry test:38-120](file://packages/radar/test/geometry.test.ts#L38-L120)