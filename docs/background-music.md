# 城市之声

背景音乐在「设置 → 外观与提醒 → 背景音乐」。自动跟随按存档开局城市选择。指定曲目和个人歌单由玩家决定；进度、音量和播放器控制独立于回合完成提示音。第一次交互后请求播放，移动设备仍可用播放器的「播放」按钮授予权限。前台播放标签页独占音频；离开标签页的位置保留到再次播放。个人音频 Blob 保存在独立的 IndexedDB，只有选中时才读取并由浏览器解码，个人偏好及歌单保存在本机。单首曲目播放失败时可从播放器选择其他曲目。

## 官方曲库与许可

配乐按项目负责人确认的 Free Music Archive 版本登记，许可为 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。广州原始页面当前返回 403，曲名、时长、出处按负责人提供的信息记录。目录内的官方音频待导入，运行时使用游戏构建内的文件。播放器列出待导入的曲目及作者和来源。

| 文件 | 场景 | 曲目及作者 | 来源 |
| --- | --- | --- | --- |
| `home.mp3` | 首页、创角 | Quest For Truth — Pamela Yuen | [FMA · Ambient Music，04:21](https://freemusicarchive.org/music/pamela-yuen/ambient-music-1/quest-for-truth/) |
| `harbin.mp3` | 哈尔滨 | Winter In The Woods (Piano) — Zight | [FMA](https://freemusicarchive.org/music/zight/single/winter-in-the-woods-piano/) |
| `chongqing.mp3` | 重庆 | Darkening of the Light — Mr Smith | [FMA](https://freemusicarchive.org/music/mr-smith/studio-city/darkening-of-the-light/) |
| `shanghai.mp3` | 上海 | Jazz Lounge Relaxing Background Music — AurosonMusic | [FMA](https://freemusicarchive.org/music/aurosonmusic/single/jazz-lounge-relaxing-background-music/) |
| `guangzhou.mp3` | 广州 | Relaxing Acoustic Guitar - "School Buses" — Matthew C. Wright | [FMA，02:33](https://freemusicarchive.org/music/matthew-c-wright/dreamy-royalty-free-acoustic-guitar-sweater-weather/relaxing-acoustic-guitar-school-buses/) · [作者入口](https://matthewcwright.com/16g0d) |
| `beijing.mp3` | 北京 | Quiet Years (Less Is More Mix II) — Pamela Yuen | [FMA](https://freemusicarchive.org/music/pamela-yuen/cinematic-orchestral-hybrid/quiet-years-less-is-more-mix-ii/) |
| `hangzhou.mp3` | 杭州 | Emotional Acoustic Guitar & Strings "Crystal Brook".mp3 — Vlad Annenkov | [FMA](https://freemusicarchive.org/music/vlad-annenkov/single/emotional-acoustic-guitar-strings-crystal-brookmp3/) |
| `changsha.mp3` | 长沙 | Dream Diary — Pamela Yuen | [FMA · Paws For A While，02:06](https://freemusicarchive.org/music/pamela-yuen/paws-for-a-while/dream-diary/) |
| `sanya.mp3` | 三亚 | Ocean — Lucien Kemper × Fachhochschule Dortmund | [FMA](https://freemusicarchive.org/music/lucien-kemper/single/ocean-1/) |
| `custom.mp3` | 自定义城市 | One And Only — Pamela Yuen | [FMA · Piano Pieces，02:14](https://freemusicarchive.org/music/pamela-yuen/piano-pieces/one-and-only-3/) |

导入时，将原曲转换为浏览器广泛支持的 MP3，做响度统一并听检循环接点，将实际处理内容和文件摘要追加到上表。构建前按文件名保存到 `src/services/music/tracks/`。用 `ffprobe` 核对时长，再分别检查进入存档、返回首页、试听、音量以及切换时的淡入淡出。测试生成的 WAV 只存在于浏览器测试的输入中。

## 浏览器验收

```sh
npm run check
npx playwright test e2e/background-music.spec.ts --retries=0
```
