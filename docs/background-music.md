# 城市之声

背景音乐在「设置 → 外观与提醒 → 背景音乐」。自动跟随按存档开局城市选择。指定曲目和个人歌单由玩家决定；进度、音量和播放器控制独立于回合完成提示音。第一次交互后请求播放，移动设备仍可用播放器的「播放」按钮授予权限。前台播放标签页独占音频；离开标签页的位置保留到再次播放。个人音频字节保存在独立的 IndexedDB，只有选中时才读取并由浏览器解码，个人偏好及歌单保存在本机。单首曲目播放失败时可从播放器选择其他曲目。

首页、创角页和游玩界面的右上角提供背景音乐快捷开关，与设置页共用偏好。页面第一次成功播放时从静音渐入 3 秒，普通切曲保留 450 毫秒交叉淡化。关闭时淡出约 220 毫秒并暂停当前曲目。重新开启时从同一位置恢复，若期间切换了开局城市，按当前播放模式选择新曲。

## 官方曲库与许可

配乐来源和署名按项目负责人确认的 Free Music Archive 版本记录，许可为 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。游戏构建自行托管下表已收录的 MP3，播放时按需请求。播放器保留曲名、艺术家和原始出处。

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

## 音频处理及校验

已收录曲目转换为 44.1 kHz 双声道、160 kbps MP3。按目标 −20 LUFS 测量并使用每首固定增益，保留原录音的动态及编排。开头施加 80 ms 淡入，结尾施加 180 ms 淡出，让循环回到开头时的电平变化更平缓。两份《Crystal Brook》附件的 SHA-256 相同，仅收录一份。

广州的固定增益优先保留真峰值余量。曲名及原件记录见[广州配乐核对记录](#广州配乐核对记录)。

| 文件 | 成品时长（秒） | LUFS-I | 真峰值 dBTP | 成品 SHA-256 |
| --- | ---: | ---: | ---: | --- |
| `home.mp3` | 261.016 | -20.44 | -9.90 | `3450eb015b793fcfe0f4e083c03c4b08155e5aa388f1dd4c50ac5f437dd3fc6d` |
| `harbin.mp3` | 144.039 | -20.45 | -5.60 | `67fd0d699f38ce8a4e10909b0bb3c685d3442a452b847f10883c5144242f4b5a` |
| `chongqing.mp3` | 215.406 | -20.44 | -7.41 | `7552bf1648fb54c610325cd4e4d44953c2126481023c78d0c4cd7c112aa14ce3` |
| `shanghai.mp3` | 138.031 | -20.44 | -9.51 | `3fca0fb91bbf57984813f8d1631d70e359994a592fd6200bcc98bde24a8a71c3` |
| `guangzhou.mp3` | 153.704 | -21.36 | -2.73 | `075689d5ab67803181f754093fc34bad81456e3f4aff259b7ba4182ed04e7631` |
| `beijing.mp3` | 157.388 | -20.45 | -6.66 | `50c4daab08ed931899d2b735d79e02cb62ea597d98c25583a53d8ea32132755f` |
| `hangzhou.mp3` | 182.387 | -20.44 | -7.23 | `a53b77eca56fcce9263d02168e90703c5d886ca08c4bc3a8be38c86197f1bd2b` |
| `changsha.mp3` | 126.354 | -20.45 | -12.10 | `b7378052e6010cac9b68ce3e4bfbed494fcf333b0ea6d4c4245b01257c81391f` |
| `sanya.mp3` | 216.033 | -20.44 | -6.24 | `f23e39a44b3d694d99429c19a63b9f7bdf30f8d6baa2546a563f416aedffff06` |
| `custom.mp3` | 134.034 | -20.45 | -9.97 | `f441d3c853c80c7f4fbe8decfea354766a707005dcb7c035801c93be8289d393` |

## 广州配乐核对记录

**作者与许可**。据项目负责人补充的 [Matthew C. Wright 在 itch.io 的《Sweater Weather》发行页](https://matthewcwright.itch.io/sweater-weather)，作者将整张专辑的作曲与录音均按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 发布，提供 MP3 和 FLAC。授权范围和具体音轨的认定分别核对。

| 证据 | 曲名和时长 | 核实情况 |
| --- | --- | --- |
| 作者发行页 | 《Pumpkin Spice Depression》2 分 34 秒，《School Buses》1 分 49 秒 | 项目负责人提供的页面信息，曲名与时长的对应关系和 FMA 相反。 |
| [FMA 条目](https://freemusicarchive.org/music/matthew-c-wright/dreamy-royalty-free-acoustic-guitar-sweater-weather/relaxing-acoustic-guitar-school-buses/) | 《School Buses》2 分 33 秒 | 现用曲库来源。保留上表的署名与链接。 |
| [#286](https://github.com/WJT111222/HeiJinWangChao/pull/286) 及[入库记录](https://github.com/WJT111222/HeiJinWangChao/commit/0b45e9e2d0cd688c6fb7b2a5d1e436d8a83416b8) | 原件 ID3 为《Pumpkin Spice Depression》第 11 轨，文件名对应《School Buses》 | 两次提交的原件 SHA-256 均记为 `b59f41a344425a7f76bd661398b0130f2079944071145d963e1fbad5c3653540`。本次未取得原件。 |
| 游戏成品 `guangzhou.mp3` | 《School Buses》，Matthew C. Wright，153.704 秒 | 本次用 ffprobe 读取成品标签及长度，SHA-256 与上表一致。转码成品的标签与曲库一致，不能据此反推原曲名。 |

**当前判断**。原件标签与时长更符合作者页的《Pumpkin Spice Depression》。本次环境访问 itch.io、FMA 和作者网站均被网络代理拒绝（HTTP 403），未能取得作者录音，尚未完成音频比对。沿用当前曲库显示，保留此疑点。

取得两首作者版录音后，先对齐采样率、时间偏移和响度，避开已处理的首尾，用多个中段做音频指纹和试听对照，或向作者确认。转码成品与原版文件的哈希不宜直接用于判定曲目身份。

## 浏览器验收

```sh
npm run check
npx playwright test -c playwright.music.config.ts --project=desktop --project=mobile --retries=0
MUSIC_PRODUCTION=1 npx playwright test -c playwright.music.config.ts --project=desktop --project=mobile --retries=0 -g '官方曲库'
```
