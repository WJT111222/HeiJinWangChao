# 全球目录浏览器实测

## 五轮结果

[浏览器专项](../../e2e/geography-catalog.spec.ts)在桌面与受限移动 Chromium 上分别连续执行五轮，每端每轮三项，30/30 通过，用时 2.0 分钟。以下时间单位为毫秒，单元格给出五轮中位数和最大值。

| 查询 | 桌面 | 受限移动 | 累计文件请求 | 累计压缩字节 |
| --- | ---: | ---: | ---: | ---: |
| 国内创角与国内搜索 | — | — | 0 | 0 |
| 首次前缀搜索 20 条 | 301.6 / 715.9 | 746.5 / 1,218.3 | 9 | 703,783 |
| 同前缀第 2 页 | 121.9 / 311.3 | 406.5 / 480.3 | 16 | 1,219,385 |
| 直接定位第 12,001 条 | 1.1 / 1.9 | 4.3 / 5.4 | 16 | 1,219,385 |
| 同一区间下一页 | 1.2 / 2.6 | 1.4 / 2.7 | 16 | 1,219,385 |

两端每轮的文件请求数及压缩字节数一致。该组查询的深分页恰好命中缓存。首次搜索最慢一轮仍分别低于 2 秒和 4 秒预算。堆增量峰值均小于 64 MiB。

| 环境 | 五次冷查询耗时（毫秒） | JS 堆上限 | 基线中位数 | 采样峰值 | 最大单轮增量 |
| --- | --- | ---: | ---: | ---: | ---: |
| 桌面 | 715.9、363.6、268.5、301.6、242.7 | 4,192 MiB | 24.1 MiB | 36.3 MiB | 12.2 MiB |
| 受限移动 | 746.5、730.1、766.4、582.1、1,218.3 | 224 MiB | 23.7 MiB | 33.7 MiB | 10.0 MiB |

在首页进入国内创角后，分别模拟 503、200 截断及 200 等长损坏。国际查询均报错，国内搜索值仍保留，可选苏州并进入主角步骤。解除故障后同一实例可重新查到东京。另测主动取消和旧请求已发出时改搜新城市，两者都以 `AbortError` 结束旧查询。以「日本」「Tokyo」「东京」「東京」查询国家、行政区与城市，分别命中 JP、40 和 `geo-gn-1850147`。

## 基准与复现

预算见[一期设计](README.md)。目录 v1 共 574 个文件，压缩后合计 18,057,418 字节，最大分片 123,683 字节，均在 32 MiB 和 512 KiB 以内。各片摘要见[校验清单](catalog-checksums.json)。

在 Linux、AMD EPYC 7763、容器限额 4 核与 16 GiB 下，使用 Node 24.19.0、Playwright 1.64.1、无头 Chromium 154.0.8037.57。桌面视口 1440 × 1000。移动端用 Pixel 7 设备参数，视口 412 × 839，DPR 2.625，查询期间通过 CDP 将 CPU 放慢 4 倍，另以 V8 参数限制老生代 128 MiB。该参数只约束部分 JS 堆。低内存真机、系统内存压力、弱网和生产 CDN 延迟均待验证。

在仓库根目录用以下临时 Playwright 配置 `geography.local.config.ts` 可以复现实测。使用独立端口 5191，沿用工程的两个 worker、零重试与默认时限。

```ts
import base from './playwright.config';
const baseURL = 'http://127.0.0.1:5191';
export default {
  ...base,
  use: { ...base.use, baseURL },
  projects: base.projects!.map(project => ({
    ...project,
    use: { ...project.use, launchOptions: {
      ...base.use!.launchOptions,
      args: ['--enable-precise-memory-info',
        ...(project.name === 'mobile' ? ['--js-flags=--max-old-space-size=128'] : [])],
    } },
  })),
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 5191 --strictPort',
    url: baseURL, reuseExistingServer: false,
  },
};
```

```sh
CHROMIUM_PATH=/usr/bin/chromium npx playwright test -c geography.local.config.ts e2e/geography-catalog.spec.ts --repeat-each=5 --reporter=line
```

## 测量口径

- 每个用例独立浏览器上下文。首页、进入「城市与世界」及搜索苏州期间监听所有 `/geography/` 请求。国际模块由测试动态导入，正式页面本阶段没有国际创角入口。
- 进入国内自定义城市页后，用空目录缓存查询美国的 `San` 前缀，依次取第 1 和第 21 条起的 20 条。随后浏览美国的 21,783 条城市，直接取第 12,001 和第 12,021 条起的 20 条。每对相邻页要有 40 个不同身份。深分页最多多读一个分片。
- 从调用 `search` 到返回以页面的 `performance.now()` 计时，包含本地 HTTP、校验、解压、过滤和组装。统计资源计时条目的 `encodedBodySize`，不含 HTTP 头、Vite 模块、页面启动或渲染。使用本地静态分片，查询不发模型请求。
- 在初次查询前主动回收一次并记录 `Runtime.getHeapUsage.usedSize`。查询期间每 20 ms 发起采样，同一时刻最多一个采样，各页返回时另取样。报告采样峰值及同轮峰值减基线，未计浏览器原生内存或可能短于采样间隔的瞬时分配。

## 初跑记录

第一轮调试 4/6 通过。桌面测得冷查询约 1,545 ms，整项超过 30 秒。Trace 中进入创角等待约 17 秒，查询后仍有排队的 CDP 采样。改为复用在途采样，时限不变。移动端在重建切换的窗口读到旧清单与新索引，触发版本校验。Trace 中 `catalog.bin` 摘要前缀为 `259b2686`，要求 `search-83.bin` 为 `458e3777`，实际为新版的 `cbba3ba4`。最终清单为 `a1d8d990`。部署目录时应保持清单和所有索引、分片同版，避免混用。
