# WebGL 2 渲染内核与 Quad 绘制

<cite>
**本文引用的文件**
- [webgl-renderer.ts](file://packages/radar/src/webgl-renderer.ts)
- [texture-cache.ts](file://packages/radar/src/texture-cache.ts)
- [renderer.ts](file://packages/radar/src/renderer.ts)
</cite>

## 目录

1. [引言](#引言)
2. [项目结构与职责划分](#项目结构与职责划分)
3. [核心组件总览](#核心组件总览)
4. [顶点与片段着色器实现分析](#顶点与片段着色器实现分析)
5. [WebGL2RadarRenderer 的职责边界](#webgl2radarrenderer-的职责边界)
6. [RadarTextureCache 与纹理缓存键策略](#radartexturecache-与纹理缓存键策略)
7. [资源清理、纹理生命周期与 GPU memory 管理](#资源清理纹理生命周期与-gpu-memory-管理)
8. [依赖关系分析](#依赖关系分析)
9. [性能注意事项](#性能注意事项)
10. [故障排查指南](#故障排查指南)
11. [结论](#结论)

## 引言

本项目是一个面向 Counter-Strike 2 数据的雷达可视化模块，其中 `packages/radar` 包负责把地图资产、GSI 实时数据、图标和烟雾等效果绘制为屏幕坐标下的几何图形。文档聚焦该包的 WebGL 2 渲染内核：

- `webgl-renderer.ts` 提供基于单 quad + vertex attribute instance 的批处理绘制能力；
- `texture-cache.ts` 提供受 LRU 上限约束的离线 Canvas 生成与 WebGL 纹理委托；
- `renderer.ts` 是更上层的框架无关适配器，负责状态校验、资源绑定和渲染生命周期；
- 着色器同时承担纯纹理覆盖与多种程序化几何形状输出。

这份文档按“从接口到实现”的顺序展开，先解释布局与变换，再解释绘制 API 的职责边界，最后给出性能与排错建议。所有技术细节都以源代码为依据。

## 项目结构与职责划分

`packages/radar` 采用按功能组织的结构。与本文直接相关的路径如下：

| 文件 | 职责 |
|---|---|
| `webgl-renderer.ts` | WebGL 2 着色器、实例化 quad 顶点缓冲、draw 系列 API、纹理上传入口、上下文生命周期管理 |
| `texture-cache.ts` | Canvas 离屏绘制、L RU 纹理缓存、artwork/smoke/glyph/image 前缀化 key、CSS filter 字符串生成 |
| `renderer.ts` | 创建上层 `RadarRenderer`、状态校验、资源校验、纹理上传失败与 context lost 诊断信息 |

```mermaid
graph TB
    Renderer["renderer.ts<br/>RadarRenderer 上层接口"] --> WebGL["webgl-renderer.ts<br/>WebGL2RadarRenderer"]
    WebGL --> Cache["texture-cache.ts<br/>RadarTextureCache"]
    WebGL --> Geometry["geometry.js<br/>画布尺寸与裁剪常量"]
    Cache --> Assets["assets.ts<br/>RadarImageSource"]
    WebGL --> Gl["WebGL2RenderingContext"]
    Cache --> ScratchCanvas["HTMLCanvasElement 2D Context"]
```

上图展示的是源码中的实际组件耦合方向：上层 `renderer.ts` 调用 `WebGL2RadarRenderer`，而 `WebGL2RadarRenderer` 把纹理创建责任委托给 `RadarTextureCache`，由后者在 CPU 侧完成 Canvas 绘制后再回调纹理上传。

**本节源文件**
- [webgl-renderer.ts:1-40](file://packages/radar/src/webgl-renderer.ts#L1-L40)
- [texture-cache.ts:1-40](file://packages/radar/src/texture-cache.ts#L1-L40)
- [renderer.ts:1-60](file://packages/radar/src/renderer.ts#L1-L60)

## 核心组件总览

```mermaid
classDiagram
    class WebGL2RadarRenderer {
        +WebGL2RenderingContext gl
        +RadarTextureCache cache
        -program
        -vao
        -instanceBuffer
        -instances
        -capacity
        -count
        -currentTexture
        -currentAdditive
        -disposed
        +beginFrame(size, zoomX, zoomY, zoomScale)
        +endFrame()
        +isReady()
        +handleContextLost()
        +handleContextRestored()
        +flush()
        +drawTexturedQuad(region, cx, cy, width, height, alpha, angleRad, tint)
        +drawRect(cx, cy, width, height, color, alpha, angleRad, dashPeriod, dashOffset)
        +drawCircle(cx, cy, radius, fill, alpha, stroke, strokeWidth, additive)
        +drawDamageArc(...)
        +drawSmokeTimer(...)
        +drawRoundedRect(...)
        +drawFacingArrow(...)
        +drawLine(...)
        +drawFlameGlow(...)
        +dispose()
        -pushInstance(cx, cy, halfW, halfH, cosA, sinA, alpha, mode, u0, v0, u1, v1, c1, c2, p0, p1, p2, p3)
        -setBatchState(texture, additive)
        -uploadTexture(canvas)
        -compileShader(gl, type, source)
        -initGl()
    }

    class RadarTextureCache {
        +clear()
        +clearArtwork()
        +clearGlyphs()
        +clearSmokes()
        +artwork(cacheId, image, placement, size, filterMode)
        +smoke(seed)
        +image(cacheId, image, tintColor)
        +glyph(text, fontSpec, color)
        -entries
        -scratchCanvas
        -scratchCtx
        -uploadTexture
        -deleteTexture
        -getOrCreate(key, width, height, draw)
    }

    class TextureRegion {
        +WebGLTexture texture
        +number width
        +number height
        +number u0
        +number v0
        +number u1
        +number v1
    }

    WebGL2RadarRenderer --> RadarTextureCache : "委托纹理构造"
    RadarTextureCache --> TextureRegion : "返回区域"
```

**图表源文件**
- [webgl-renderer.ts:480-891](file://packages/radar/src/webgl-renderer.ts#L480-L891)
- [texture-cache.ts:36-299](file://packages/radar/src/texture-cache.ts#L36-L299)

### WebGL2RadarRenderer 的核心职责

该类是唯一持有 `WebGL2RenderingContext` 的程序对象，职责边界包括：

- 编译并链接顶点与片段着色器；
- 建立单个顶点数组对象和一个可增长的实例缓冲；
- 把每帧几何数据写入单一 `Float32Array` 实例缓冲；
- 通过 `drawArraysInstanced` 以 `TRIANGLE_STRIP` 批量绘制；
- 维护当前纹理、混合模式与 `u_zoom` uniform；
- 把纹理上传与删除委托给 `RadarTextureCache`；
- 暴露 begin/end frame、draw 系列函数和 dispose。

关键设计点是：渲染器没有为每个 quad 单独创建或绑定 VBO，而是复用同一个实例缓冲，并通过 vertex attribute divisor 将同一 quad 顶点的属性重复应用到每个实例。这样可以显著减少状态切换与显存上传次数。

**本节源文件**
- [webgl-renderer.ts:480-620](file://packages/radar/src/webgl-renderer.ts#L480-L620)
- [webgl-renderer.ts:620-720](file://packages/radar/src/webgl-renderer.ts#L620-L720)

### RadarTextureCache 的核心职责

该类不直接持有 `WebGLRenderingContext`，而是在构造函数中接收两个回调：

| 回调 | 用途 |
|---|---|
| `uploadTexture(canvas)` | 由 WebGL 层创建纹理并将 canvas 像素上传到 GPU |
| `deleteTexture(texture)` | 当条目被 LRU 淘汰或缓存整体清理时释放 GPU 纹理 |

这种注入方式使纹理所有权始终留在 `WebGL2RadarRenderer`，避免多段代码各自操作已绑定的纹理状态。

LRU 实现细节如下：

- `MAX_TEXTURE_CACHE_ENTRIES` 设为 64；
- `Map` 插入后会把旧位置删除再插入新值，从而把最近使用的项推到末尾；
- 插入后立即检查长度，若超过上限则不断弹出最旧的键并调用 `deleteTexture`。

**本节源文件**
- [texture-cache.ts:36-95](file://packages/radar/src/texture-cache.ts#L36-L95)
- [texture-cache.ts:130-195](file://packages/radar/src/texture-cache.ts#L130-L195)

## 顶点与片段着色器实现分析

### 顶点属性布局

顶点着色器使用 `#version 300 es`，并为 6 组 vec4 输入分配了固定 layout location：

| Layout 位置 | 变量名 | 含义 |
|---|---|---|
| `0` | `a_rect` | 中心 x、y 与半宽 zw |
| `1` | `a_rotAlpha` | x 为旋转余弦，y 为正弦，z 为实例透明度，w 为 mode |
| `2` | `a_uvRect` | xy 为 uv 起点，zw 为 uv 终点 |
| `3` | `a_color1` | 主颜色 |
| `4` | `a_color2` | 次要颜色，主要用于描边、进度环外环、虚线组合 |
| `5` | `a_params` | 每种 mode 自定义参数 |

此外还有 uniform `u_zoom`，表示 `(zoomX, zoomY, zoomScale, logicalSize)`。

#### 顶点计算流程

顶点着色器的 main 函数依次执行以下逻辑：

1. 通过 `gl_VertexID` 的低位判断生成本地四角符号；
2. 把本地角点插值为 `v_local`、`v_uv`、`v_halfSize` 等 varying；
3. 用 `a_rect.zw` 缩放角点；
4. 用 `a_rotAlpha.xy` 作为二维旋转矩阵对缩放后的点进行旋转变换；
5. 加上 `a_rect.xy` 得到逻辑空间位置；
6. 用 `u_zoom` 执行线性映射到 NDC；
7. 最终写 `gl_Position`。

NDC 转换采用 `zoomed.x / logicalSize * 2 - 1` 以及 `1 - zoomed.y / logicalSize * 2`，因此 y 轴是屏幕坐标系向下增大、NDC 向上增大的标准 OpenGL 规范。

```mermaid
flowchart TD
    StartNode["Vertex Input"] --> BuildCorner["根据 gl_VertexID 计算 corner"]
    BuildCorner --> InterpVars["插值 UV、halfSize、颜色、mode"]
    InterpVars --> Scale["corner 乘以 a_rect.zw"]
    Scale --> Rotate["用 a_rotAlpha.xy 做旋转"]
    Rotate --> Translate["加上 a_rect.xy 得到逻辑坐标"]
    Translate --> Zoom["用 u_zoom 缩放到视口并归一化为 NDC"]
    Zoom --> EndNode["gl_Position"]
```

**图表源文件**
- [webgl-renderer.ts:1-40](file://packages/radar/src/webgl-renderer.ts#L1-L40)

**本节源文件**
- [webgl-renderer.ts:1-40](file://packages/radar/src/webgl-renderer.ts#L1-L40)

### 片段着色器支持的 mode

片段着色器以 `v_rotAlpha.w` 取整作为 `mode`，并通过分支处理不同绘制模式。每种模式都会用到 `alpha = v_rotAlpha.z`，且大多数输出路径会调用 `premul(v_colorN)` 把 RGB 乘进 alpha。

| Mode | 主要用途 | 关键参数 | 说明 |
|---|---|---|---|
| `0` | 纯纹理覆盖 | `a_uvRect` | 从 `u_tex` 采样并按 `v_color1 * alpha` 输出 |
| `1` | 圆填充加描边 | `v_params[xyz]` | rFill、rStrokeIn、rStrokeOut |
| `2` | 扇形进度环 | remaining、sectorR、arcIn、arcOut | 半透明底座 + 高亮扇区 + 末端圆弧 |
| `3` | 圆弧段 | arcIn、arcOut、startA、endA | 环形区间 + 两端端盖 |
| `4` | 三角形掩码 | 无 | 固定三角形 (1,0)、(-1,-1)、(-1,1) |
| `5` | 虚线矩形或实心矩形 | `box.xy`、`dashPeriod`、`dashOffset` | dashPeriod > 0 走虚线逻辑，否则走 box 框 |
| `6` | 径向柔光辉光 | rCore、blurNorm | 用于火焰等 soft glow |
| `7` | SDF 圆角矩形 /胶囊 | halfBox、radius、strokeW | 圆角矩形填充与可选描边 |

#### mode 0：纯纹理覆盖

mode 0 是最简单的纹理采样路径：读取 `v_uv` 所对应的纹理采样值，然后按 `v_color1 * alpha` 输出。这是 artwork、icon 和 glyph 共用的基础输出模式。

#### mode 1：圆填充加描边

该模式通过 `length(v_local)` 求局部距离，再用 `fwidth(d)` 取得抗锯齿宽度，最低不低于 `0.004`。fill mask 用 `smoothstep` 在 rFill 处过渡，描边则用 rStrokeIn 与 rStrokeOut 的差值构造 ring mask，并把 secondary color premul 后叠加到填充上。

#### mode 2：扇形进度环

mode 2 用于表现烟雾剩余时间。它把向量转为角度并通过模运算归一化到 `[0, 2π)` 范围内；随后同时构建半透明 sector disk、active 扇区、圆弧环 mask，以及两个端点圆盖 mask。active 扇区与 arc mask 之间通过 `max(ringMask * step(t, remaining), capStart, capEnd)` 组合，最终叠加 outColor。

#### mode 3：圆弧段

mode 3 接受 startA 与 endA，使用两步 `step` 构造角度区间，再配合 arcIn/arcOut 得到环形 mask，并对 startA 与 endA 两个端点分别构造端盖，最终合并 mask。

#### mode 4：三角形掩码

mode 4 通过三条直线方程求 signed distance 的最小值，并用 `smoothstep` 进行边缘软化。它对应 `drawFacingArrow` 所需的箭头头部三角形形状。

#### mode 5：虚线矩形与实心矩形

mode 5 有两种分支：

- 当 `v_params.z` 即 `dashPeriod` 大于 0 时，使用半长、逻辑偏移、周期取模计算沿线条的位置，并与横向虚线段距离比较；
- 否则使用 `abs(v_local) - box` 的曼哈顿式 box mask。

这里的 `v_halfSize` 参与虚线段的距离推导，因此宽高变化会直接影响 dash period 的空间尺度。

#### mode 6 与 mode 7：软光与圆角矩形

- mode 6 通过 `smoothstep` 在核心半径附近做衰减，生成柔光；
- mode 7 使用 SDF 计算圆角矩形，并支持 strokeW；

两者都符合 `premul` 输出约定，便于后续混合。

#### 抗锯齿与 premultiplied Alpha

片段着色器在每个需要硬边距的模式中统一使用以下模式：

- 计算距离 `d`；
- 计算 `aa = max(fwidth(d), minThreshold)`；
- 使用 `smoothstep(-aa, aa, dist)` 或 `1.0 - smoothstep(...)` 得到 mask；
- 颜色输出前调用 `premul`；
- 最终乘以 `alpha`。

预乘 alpha 的优势在于后续默认混合 `ONE, ONE_MINUS_SRC_ALPHA` 能正确叠加半透明形状，而不产生明显的黑边或二次 alpha 错误相乘。

**本节源文件**
- [webgl-renderer.ts:42-200](file://packages/radar/src/webgl-renderer.ts#L42-L200)
- [webgl-renderer.ts:200-240](file://packages/radar/src/webgl-renderer.ts#L200-L240)

## WebGL2RadarRenderer 的职责边界

### Quad 顶点缓冲提交机制

顶点缓冲容量初始为 `INITIAL_CAPACITY = 512`，每个实例占用 `FLOATS_PER_INSTANCE = 24` 个 float，相当于每帧最多可容纳 512 个 quad。每新增一个实例时，`pushInstance` 首先检查 `count >= capacity`；若溢出则申请两倍容量的 `Float32Array`、拷贝已有数据，并在 WebGL 层面重建 instance buffer。

实例数据包含以下字段顺序：

| 索引范围 | 内容 |
|---|---|
| 0–3 | 中心 x、y 与半宽、半高 |
| 4–5 | 旋转余弦、正弦 |
| 6–7 | alpha、mode |
| 8–11 | uvRect 四个分量 |
| 12–15 | color1 四个分量 |
| 16–19 | color2 四个分量 |
| 20–23 | params 四个分量 |

每帧结束时调用 `flush()`，把 `subarray(0, count * FLOATS_PER_INSTANCE)` 写入 buffer，再调用 `drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count)`。这样每帧只发生一次批量提交，而不是每个四边形一次提交。

#### 批次状态与纹理切换

`setBatchState` 负责两件事：

1. 当 addtive 与上次不同时，切换到加法混合 `ONE, ONE`；
2. 当纹理不同于 `currentTexture` 时，先 flush，再设置 `currentTexture` 并 bind texture。

注意这里有一个重要性能约束：**相同纹理可以连续 batch 合并绘制，只要 blend mode 不变。** 如果调用方频繁改变纹理或开启 additive，就会触发中间 flush，降低批处理效率。

#### 帧初始化

`beginFrame` 做如下工作：

- 重置 count、当前纹理与 additive 标志；
- 设置 viewport、scissor 与 clear color；
- 启用 scissor test，仅允许在 artwork 区域绘制；
- 打开 normal 混合 `gl.ONE` 与 `gl.ONE_MINUS_SRC_ALPHA`；
- 设置 `u_zoom` 与 `u_tex` uniform，bind VAO。

`endFrame` 只做 flush、解除 VAO 绑定并关闭 scissor。

```mermaid
sequenceDiagram
    participant Caller as "上层 renderer.ts"
    participant R as "WebGL2RadarRenderer"
    participant C as "RadarTextureCache"
    participant GL as "WebGL2RenderingContext"

    Caller->>R: beginFrame(...)
    R->>GL: set viewport and scissor
    R->>GL: enable blending
    Loop "多个 draw 调用"
        Caller->>R: drawTexturedQuad(...)
        R->>C: getOrCreate(...)
        C-->>R: TextureRegion
        R->>GL: setBatchState(texture)
        R->>R: pushInstance(Float32Array)
    end
    Caller->>R: endFrame()
    R->>GL: bufferSubData
    R->>GL: drawArraysInstanced
```

**图表源文件**
- [webgl-renderer.ts:620-720](file://packages/radar/src/webgl-renderer.ts#L620-L720)
- [webgl-renderer.ts:720-780](file://packages/radar/src/webgl-renderer.ts#L720-L780)

### 纹理缓存委托

纹理缓存不是内联实现的，而是通过构造函数注入回调。这一点非常重要：一旦纹理上传发生在纹理缓存层内部，纹理所有权就会模糊，可能造成同一对象被重复 delete 或者 context lost 后仍继续操作失效资源。

`handleContextLost` 会清空 program、VAO、instance buffer、uniform 位置和 current texture，并把 count 清零。`handleContextRestored` 先清空纹理缓存，再重新 initGl。这样即使 WebGL context 丢失，下一次恢复后也能从零重建状态。

**本节源文件**
- [webgl-renderer.ts:620-700](file://packages/radar/src/webgl-renderer.ts#L620-L700)
- [webgl-renderer.ts:720-790](file://packages/radar/src/webgl-renderer.ts#L720-L790)
- [webgl-renderer.ts:860-891](file://packages/radar/src/webgl-renderer.ts#L860-L891)

### drawTexturedQuad

`drawTexturedQuad(region, cx, cy, width, height, alpha, angleRad, tint)` 负责纯纹理四边形的绘制：

- 调用 `setBatchState(region.texture, false)` 保证正常合成混合；
- 零角度时使用快捷 1/0 值，避免多余的 `cos`/`sin` 计算；
- 传入 mode `0` 和 region 的 uv 矩形；
- secondary color 设为完全透明。

这是 artwork、icon 和部分 overlay 的基础绘制方式。

### drawRect、drawCircle、drawArc 等几何 draw 方法

| 方法 | 映射 mode | 说明 |
|---|---|---|
| `drawRect` | `5` | 普通或虚线矩形；dashPeriod=0 退化为实心 box |
| `drawCircle` | `1` | 填充圆形，可选 stroke |
| `drawSmokeTimer` | `2` | 扇形剩余时间环 |
| `drawDamageArc` | `3` | 伤害指示圆弧段 |
| `drawFacingArrow` | `4` | 朝向三角形 |
| `drawRoundedRect` | `7` | SDF 圆角矩形，可选描边 |
| `drawFlameGlow` | `6` | 径向柔光 |
| `drawLine` | 间接调用 `drawRect` | 两点线段，自动计算角度和长度 |

这些方法的共同特征是：都把逻辑尺寸转换为 local space 的 halfW/halfH 或 normalized params，然后只修改 `pushInstance` 的对应字段。由于 all geometry uses the same quad base with rotation around center，所有 draw 方法都可以被同一份顶点着色器正确变换。

**本节源文件**
- [webgl-renderer.ts:720-780](file://packages/radar/src/webgl-renderer.ts#L720-L780)
- [webgl-renderer.ts:790-891](file://packages/radar/src/webgl-renderer.ts#L790-L891)

## RadarTextureCache 与纹理缓存键策略

### LRU 上限与条目结构

`TextureRegion` 描述一块纹理及其 UV 范围。UV 可以是全局 `[0,1]`，也可以是 grid glyph 内部的局部子区域。例如 `grid:` 字体表通过 `col * cellUv` 与 `row * cellUv` 生成不同的 u/v 边界，从而共享同一张字形大图。

LRU 的上限是 `MAX_TEXTURE_CACHE_ENTRIES = 64`，即最多保留 64 个纹理区域。淘汰顺序是 Map 插入顺序中的最早条目。

### scratchCanvas 复用

缓存使用单个 `HTMLCanvasElement` 与 `CanvasRenderingContext2D`，每次 `getOrCreate` 只在宽高变化时才 resize。写入前会保存 context 状态，并恢复 transform、clearRect、filter、globalAlpha 和 composite operation。这避免了多次 offscreen 绘制时残留上一帧的滤镜或透明度。

### uploadTexture 与 deleteTexture 回调注入

构造函数接收两个回调：

| 参数 | 行为 |
|---|---|
| `uploadTexture(canvas)` | 立即交给 WebGL2RadarRenderer.uploadTexture，其中会主动 flush 已有批次、createTexture、设置 wrap/min/mag filter、texImage2D |
| `deleteTexture(texture)` | 删除纹理时检查 context 是否仍存活，并清除 currentTexture 引用 |

如果 `context.isContextLost()`，任何上传都会提前返回 null，避免无效显存操作。

### 四类 clear 方法与键前缀约定

| 方法 | 删除条件 | 典型键前缀 |
|---|---|---|
| `clearArtwork` | `key.startsWith('map:')` | map 地图 artwork |
| `clearGlyphs` | `key.startsWith('grid:')` 或 `key.startsWith('lbl:')` | 公共字形表和 label 文本 |
| `clearSmokes` | `key.startsWith('smoke:')` | smoke puff |
| `clear` | 全部 | 所有纹理 |

此外，`smoke` 方法直接以种子为键，不经过 artwork key 拼装规则；`image` 方法会在 tint 存在时拼入 `img:${cacheId}:tint:${tintColor}`。

### artwork 纹理缓存键构造规则

`artwork` 方法的 key 构造公式如下：

```
map:${cacheId}:${filterMode}:${rasterSize}:${placement}
```

其中 placement 部分又进一步拼接：

- `viewport.x,viewport.y,viewport.width,viewport.height`；
- 以及 `rect.x,rect.y,rect.width,rect.rectHeight`；
- 当 placement 为空时使用 `full`。

这一构造确保：

1. 不同地图使用独立的 `cacheId`；
2. 不同 CSS 风格 filter（clean/broadcast/none）不会共享同一条目；
3. 不同分辨率 rasterSize 不被错误复用；
4. 不同视口裁剪或不同 rect 目标尺寸拥有独立纹理；
5. 同一份图像可以被裁剪到多个不同放置位置并同时缓存。

`rasterSize` 由 `Math.max(size, Math.min(logical, size * 2))` 决定，从而在较小尺寸下保持至少一倍放大，防止极小纹理出现采样抖动。

```mermaid
flowchart TD
    ArtworkCall["artwork(cacheId, image, placement, size, filterMode)"] --> GetDims["读取图片宽高"]
    GetDims --> CalcRaster["计算 rasterSize"]
    CalcRaster --> BuildKey["拼接 map:key:filter:rasterSize:placement"]
    BuildKey --> FindEntry{"缓存命中?"}
    FindEntry -->|"是"| TouchEntry["从 Map 删除并重新插入"]
    FindEntry -->|"否"| DrawToScratch["在 scratchCanvas 上绘制"]
    DrawToScratch --> Upload["调用 uploadTexture"]
    Upload --> CheckMax{"条目数超过 64?"}
    CheckMax -->|"是"| EvictOldest["删除最旧条目并 deleteTexture"]
    CheckMax -->|"否"| ReturnRegion["返回 TextureRegion"]
    TouchEntry --> ReturnRegion
```

**图表源文件**
- [texture-cache.ts:130-195](file://packages/radar/src/texture-cache.ts#L130-L195)
- [texture-cache.ts:196-235](file://packages/radar/src/texture-cache.ts#L196-L235)

**本节源文件**
- [texture-cache.ts:130-195](file://packages/radar/src/texture-cache.ts#L130-L195)
- [texture-cache.ts:196-235](file://packages/radar/src/texture-cache.ts#L196-L235)
- [texture-cache.ts:236-299](file://packages/radar/src/texture-cache.ts#L236-L299)

## 资源清理、纹理生命周期与 GPU memory 管理

### radarArtworkFilter 的三种模式

`radarArtworkFilter(mode, rasterScale)` 返回一个 CSS-style `filter` 字符串，供 `ctx.filter` 使用：

| 模式 | 行为 |
|---|---|
| `none` | 返回 `'none'` |
| `broadcast` | grayscale + contrast 提升 + 白描边 drop-shadow |
| 其他 | grayscale + saturate + contrast + 白描边 drop-shadow |

描边厚度是 `3 * rasterScale`，并使用四个方向的 `drop-shadow` 构造类似轮廓线的效果。色块使用 `rgba(243,246,250,.72)` 近似 CS2 主题背景浅色，形成白色边缘隔离。

`clean` 与 `broadcast` 的关键差异在于是否额外去饱和；`clean` 保留更多饱和度，`broadcast` 更强调灰度突出信号。

### 纹理上传的生命周期

纹理生命周期的关键约束如下：

1. 纹理仅在 `RadarTextureCache.getOrCreate` 成功绘制后立即上传；
2. 上传前先 `flush`，避免把正在绘制的批次推迟到另一帧；
3. 上传成功后设置 `UNPACK_PREMULTIPLY_ALPHA_WEBGL = true`；
4. wrap 和 filter 均使用 `CLAMP_TO_EDGE` 与 `LINEAR`；
5. `currentTexture` 会被设置为刚创建的纹理；
6. 淘汰或 `clear` 时调用 `deleteTexture`；
7. `deleteTexture` 会检查 `isContextLost()`，防止在 context 丢失后删除已失效句柄；
8. `deleteTexture` 还会清除 `currentTexture`，使下一帧 `setBatchState` 重新 bind。

### GPU memory 管理的实际限制

这套实现没有向操作系统查询显存，也没有使用 GPU buffer statistics。它的保护机制来自有限集合：

- 最大纹理数量为 64；
- 每个 artwork 是正方形 rasterSize；
- smoke 贴图固定为 128 × 128；
- 字形表使用共享 grid，只有 fontSpec + color 不同才复制；
- `clear` 系列可按分类释放；
- `clearArtwork` 会在地图切换时释放 map 条目；
- `handleContextRestored` 在上下文恢复后强制清空缓存。

这意味着如果应用大量使用不同尺寸的 artwork 或不同 placement 裁剪，GPU memory 增长主要由 64 条目的 LRU 控制，但每个条目可能仍是高分辨率正方形 texture。

### 销毁时序

`dispose()` 在已 disposed 的情况下返回，避免重复释放。它先清理纹理缓存，然后在非 context lost 的前提下删除 program、VAO、instance buffer，并把三个引用置为 null。

需要注意的是，dispose 并没有显式删除每个 `TextureRegion.texture` 本身；真正的 deleteTexture 由 `RadarTextureCache.clear` 通过之前注入的删除回调完成。

**本节源文件**
- [texture-cache.ts:6-20](file://packages/radar/src/texture-cache.ts#L6-L20)
- [texture-cache.ts:95-195](file://packages/radar/src/texture-cache.ts#L95-L195)
- [webgl-renderer.ts:540-570](file://packages/radar/src/webgl-renderer.ts#L540-L570)
- [webgl-renderer.ts:860-891](file://packages/radar/src/webgl-renderer.ts#L860-L891)

## 依赖关系分析

```mermaid
graph LR
    A["renderer.ts"] --> B["webgl-renderer.ts"]
    B --> C["texture-cache.ts"]
    C --> D["geometry.js"]
    C --> E["effect-geometry.js"]
    C --> F["assets.ts"]
    B --> D
    B --> G["types.ts"]
    B --> H["theme.ts"]
```

- `webgl-renderer.ts` 依赖 `geometry.js` 中的 `RADAR_CANVAS_GEOMETRY`，用于 NDC 换算、viewport inset、artwork 大小和 scissor 区域。
- `texture-cache.ts` 同时依赖 `geometry.js` 的 `RADAR_CANVAS_GEOMETRY` 和 `RadarCanvasPlacement` 类型，以及 `effect-geometry.js` 的 `smokeLobes`。
- `renderer.ts` 作为上层封装，负责 `checkBinding`、`drawContainedWebGL`、`drawProceduralBombFallback`、资源加载与状态诊断。

**图表源文件**
- [webgl-renderer.ts:1-5](file://packages/radar/src/webgl-renderer.ts#L1-L5)
- [texture-cache.ts:1-4](file://packages/radar/src/texture-cache.ts#L1-L4)
- [renderer.ts:1-60](file://packages/radar/src/renderer.ts#L1-L60)

## 性能注意事项

### 批绘制与 draw call 数量

当前实现最重要的性能目标是把大量四边形合并为单次 `drawArraysInstanced`。每帧最多 1 次批量提交；batch 内的切换条件是：

- 纹理变化；
- additive 混合状态变化。

因此推荐：

- 尽量把同一张纹理的 draw 放在连续区域；
- 避免在同一帧频繁切换纹理；
- 除非确实需要亮度叠加效果，不要随意开启 additive；
- 不要每帧重复创建新的 `WebGL2RadarRenderer`，否则会重复 build Float32Array 和重建 VBO。

### 纹理数量与内存

最大纹理数是 64，但纹理像素总量不是常数。若 artwork 的 `size` 很大，例如为高清显示器生成大尺寸 square texture，每条条目都可能占用较多 GPU memory。建议：

- 保持 `size` 与目标显示器 scale 相近；
- 重用 `cacheId`；
- 让 placement 尽可能复用同一张图；
- 地图切换时依赖 `clearArtwork`，或使用 `clear` 完全回收；
- smoke 贴图是固定 128 × 128，适合大量粒子。

### 着色器与抗锯齿开销

mode 1~5、7 都在片段着色器中使用 `fwidth` 和 `smoothstep`。现代 GPU 上这部分开销通常很低，但若每一帧都绘制几千个小 quadrature，片段着色器仍然可能成为瓶颈。优化优先级高于增加 antialias 精度：优先减少 quad 数量。

### 浮点数组扩容

`pushInstance` 在容量不足时翻倍扩容，并同步重建 instance buffer。对于稳定每帧数量的场景，建议在上层保持合理的 quad 规模，以避免每帧或逐帧偶尔触发的 buffer resize 和 `bufferData` 调用。

### CSS filter 的成本

`radarArtworkFilter` 生成的 `grayscale/saturate/contrast/drop-shadow` 是 Canvas 2D 副作用，不是 WebGL。它在 `RadarTextureCache.artwork` 阶段执行，属于 offscreen 准备阶段。对同一 rasterSize + placement + filter 组合而言，因为 LRU 缓存只执行一次真正绘制，所以重复访问 cost 很低。

### 纹理上传频率

由于 `uploadTexture` 会立刻 flush 当前绘制批次，纹理创建会把本帧未完成的全部 draw 提交到 GPU。因此：

- 不要在循环中把纹理上传与绘制交叉太细粒度；
- 优先在每帧开始前准备需要的 region；
- 尽量避免在高频更新动画对象中反复创建 image texture。

## 故障排查指南

### webgl-unavailable

当 canvas 无法获取 `webgl2` context 或 `initGl` 无法创建 program/VAO 时，应视为渲染不可用。检查点包括：

- canvas 是否已经有足够宽高；
- WebGL 2 是否可用；
- shader 编译是否失败；
- program link 是否失败；
- VAO 或 buffer 创建是否失败。

`initGl` 在任一阶段失败时返回 false，并正确 delete shader/program/VAO/buffer，避免泄漏。

### context lost

当 WebGL 上下文丢失时：

- `handleContextLost` 会清空 program、VAO、buffer、uniform、currentTexture 和 count；
- `uploadTexture` 会在 context lost 时返回 null；
- `isReady` 会返回 false；
- `beginFrame` 也会因 isContextLost 或缺少 program 提前退出；
- `handleContextRestored` 先清空缓存再重新 initGl。

常见问题是恢复后仍有残留的 `currentTexture` 或 VAO 指向失效对象。实现已通过 `deleteTexture` 清理 `currentTexture`，并通过 `handleContextRestored` 重建 pipeline，一般可在恢复后继续渲染。

### 纹理加载失败

纹理加载失败的常见原因包括：

- 图片尚未加载完成，`getImageDimensions` 返回 null；
- 图片 naturalWidth/naturalHeight 不大于 0；
- Canvas 2D context 不可用；
- WebGL 上下文已经丢失；
- `texImage2D` 失败；
- 传入的图片已经被 close 掉。

在 `artwork`、`image`、`smoke`、`glyph` 等方法中，如果最终拿不到 region，调用方应视作“不可见”，而不是 panic。对于 `artwork`，缺失 placement 时使用 full 模式键，因此完整图与裁剪图不会互相污染，但也会产生两条独立缓存。

### 虚线矩形看起来不正确

`drawRect` 的虚线逻辑依赖 dashPeriod、dashOffset、halfW、halfH 与 `v_halfSize`。如果宽高传得过小，`max(0.1, hh - 1)` 之类的保护逻辑可能导致视觉畸变；如果 `width * 0.5 + 1` 的结果太小，stroke mask 也可能退化。建议：

- 对非常小的矩形使用最小 padding；
- dashPeriod 要与显示尺度匹配；
- dashOffset 用于滚动动画，但不应让正负周期跳变过于剧烈；
- 避免 width 或 height 为 0；

### 圆角或描边出现锯齿或黑边

如果出现黑边或过度反锯齿：

- 确认片段着色器中使用的是 `premul(v_color)`；
- 确认外层使用 `ONE, ONE_MINUS_SRC_ALPHA`；
- 如果是 SDF shape 出现明显走样，检查 `fwidth` 的保护阈值；
- 圆角矩形 mode 7 使用 `min(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r` 的标准 capsule 距离公式，因此圆角半径不能超过 halfBox。

### 地图切换后纹理未释放

如果地图切换后发现 GPU 用量异常升高，请检查是否调用了 `clearArtwork` 或 `clear`。`clearArtwork` 只删除以 `map:` 开头的条目；`clearGlyphs` 只删除 `grid:` 和 `lbl:`；`clearSmokes` 只删除 `smoke:`；`clear` 才释放全部纹理。

## 结论

WebGL 2 渲染内核的设计目标是：用最少的 draw call 和一致的 quad 基元，表达多种雷达视觉元素。`webgl-renderer.ts` 通过 single instance buffer、fixed attribute locations 和 vertex attribute divisor 实现了批量渲染；`FRAGMENT_SHADER_SOURCE` 以 integer mode 分支支持从纯纹理到 SDF 圆角矩形的多种输出。

`RadarTextureCache` 则把离屏绘制与显存所有权解耦：CPU 侧负责 Canvas 绘制与 LRU 管理，GPU 侧通过注入回调获得纹理生命周期控制权。`map:${cacheId}:${filterMode}:${rasterSize}:${placement}` 这条 key 规则保证了相同图像在不同过滤、分辨率、视口和 rect 裁剪下互不污染，这是 artwork 在多视图场景中既高效又安全的关键。

实际工程中应注意三类问题：第一，避免频繁切换纹理或混合模式导致批次被打断；第二，理解 64 条目的 LRU 只约束计数而非像素总量；第三，在 context lost、image incomplete 和 texImage2D 失败路径上做好降级，不要把不可渲染当作错误抛出。