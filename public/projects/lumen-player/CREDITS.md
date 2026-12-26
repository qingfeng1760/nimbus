# Lumen 播放器 · 音频出处与许可（CREDITS）

本页所有内置曲目都是**开放许可的录音（performance / recording 本身）**，不是"无版权歌曲"。
全部为 **CC0 1.0**（公有领域贡献），无署名义务、可商用；页面仍在底部列出出处与许可链接。

许可核验方式：逐个打开 OpenGameArt 作品页，读取页面 `License(s)` 字段（CC0 图标 + 链接指向
`creativecommons.org/publicdomain/zero/1.0/`），并确认页面 `File(s)` 中即是被许可的音频文件本身
（作者上传的成品录音，而非乐谱/作品），再记下作者与直链。**没有使用任何许可不明的音频。**
OpenGameArt 的 CC0 条目其录音与作品同步进入公有领域，不存在"作品 PD 但录音有版权"的叠加问题。

## 曲目表

| # | 曲名 | 作者 | 来源页面 | 音频直链 | 许可 | 许可链接 | 页面标注大小 | 落盘文件 |
|---|------|------|----------|----------|------|----------|--------------|----------|
| 1 | Crystal Cave (song18) | cynicmusic（The Cynic Project） | https://opengameart.org/content/crystal-cave-song18 | https://opengameart.org/sites/default/files/song18_0.mp3 | CC0 1.0 | https://creativecommons.org/publicdomain/zero/1.0/ | 534.9 KB | `audio/song18-crystal-cave.mp3` |
| 2 | Cyberpunk Moonlight Sonata | Joth | https://opengameart.org/content/cyberpunk-moonlight-sonata | https://opengameart.org/sites/default/files/Cyberpunk%20Moonlight%20Sonata_0.mp3 | CC0 1.0 | https://creativecommons.org/publicdomain/zero/1.0/ | 2.3 MB | `audio/cyberpunk-moonlight-sonata.mp3` |
| 3 | 8bit Bossa | Joth | https://opengameart.org/content/bossa-nova | https://opengameart.org/sites/default/files/8bit%20Bossa.mp3 | CC0 1.0 | https://creativecommons.org/publicdomain/zero/1.0/ | 1.2 MB | `audio/8bit-bossa.mp3` |

页面显示作者说明：

- **Crystal Cave**：作者 cynicmusic 在页面写有 "Credit pixelsphere.org / The Cynic Project"，
  但许可为 CC0，署名是作者的**请求而非义务**；页面仍照登出处。
- **Cyberpunk Moonlight Sonata**：页面 `Copyright/Attribution Notice` 为
  "Attribution appreciated, but not required"（同样非义务）。
- **8bit Bossa**：作者 Joth，作品页标签 `loop / Jazz / bossa nova`。

风格覆盖：氛围（1）、电子/新编古典钢琴（2）、8-bit 爵士（3）。

## v3 音频压缩（2026-12-25）

为减小部署包体积，三首音频已用 FFmpeg 6.1 重新编码为 **96 kbps 立体声 MP3（44.1 kHz，libmp3lame）**。
许可、作者与来源页面均未改动，仍然全部是 CC0 1.0。编码前已将原件备份到仓库外/忽略目录
（开发机 `/root/nimbus/.audio-original/`，不随仓库与发布包分发）。若听感不接受，可从该本地备份恢复后重新打包；
仓库与线上包只包含压缩后的文件。转码前后的时长差均小于 0.03 秒，完整解码校验通过。

## 实测数据（下载后回填）

时长与字节数用 `ffprobe` 实测；浏览器 `<audio>` 的 `duration` 已在 Lumen e2e 中核对过三首可播放与 Range 206。
下表为 v3 压缩后的落盘文件（原文件 534,852 / 2,338,920 / 1,196,325 字节，总计 3,930,097 字节）：

| # | 文件 | 字节数 | 时长 | 码率 / 采样率 / 声道 | 核验 |
|---|------|--------|------|----------------------|------|
| 1 | `audio/song18-crystal-cave.mp3` | 595,636 | 49.606531s（原 49.608000s） | 96kbps / 44100Hz / stereo | ✅ ffprobe + 解码 + 浏览器可播 |
| 2 | `audio/cyberpunk-moonlight-sonata.mp3` | 1,401,848 | 116.767347s（原 116.741200s） | 96kbps / 44100Hz / stereo | ✅ ffprobe + 解码 + 浏览器可播 |
| 3 | `audio/8bit-bossa.mp3` | 716,291 | 59.637551s（原 59.611450s） | 96kbps / 44100Hz / stereo | ✅ ffprobe + 解码 + 浏览器可播 |

压缩后总计 2,713,775 字节（约 2.6 MiB），较原文件减少约 1.22 MB。每次发布前请保留本表随文件同步；
真实听感受人工抽听限制，无法由自动化验证。

## 下载（沙箱内无 bash 时由 Lead 执行）

```bash
cd public/projects/lumen-player
mkdir -p audio
node -e '
const files=[
 ["https://opengameart.org/sites/default/files/song18_0.mp3","audio/song18-crystal-cave.mp3"],
 ["https://opengameart.org/sites/default/files/Cyberpunk%20Moonlight%20Sonata_0.mp3","audio/cyberpunk-moonlight-sonata.mp3"],
 ["https://opengameart.org/sites/default/files/8bit%20Bossa.mp3","audio/8bit-bossa.mp3"]
];
(async()=>{for(const [u,p] of files){
  const r=await fetch(u,{headers:{"user-agent":"Mozilla/5.0 (compatible; NimbusAssetFetch/1.0)"}});
  if(!r.ok) throw new Error(p+" -> HTTP "+r.status);
  const b=Buffer.from(await r.arrayBuffer());
  require("fs").writeFileSync(p,b);
  console.log(p,b.length,"bytes",r.headers.get("content-type"));
}})()'
```

校验点：HTTP 200、`content-type` 以 `audio/` 开头、字节数与上表量级一致（0.5 / 2.3 / 1.2 MB）。

## 页面展示

`index.html` 页底「曲目出处与许可」区列出每首的曲名、作者、许可、来源页面与许可全文链接，
全部 `target="_blank" rel="noopener noreferrer"`；卡片内当前曲目的许可 chip 也指向许可全文。

## 未采用的来源（记录，避免重复试探）

- commons.wikimedia.org / archive.org / musopen.org / freemusicarchive 文件域 / incompetech：本机实测不可达（403/超时），未使用。
- 任何 YouTube 抓取、来源不明或"免版税"但无书面许可的音频：一律未使用。
- Snowfall（Kistol，CC0，仅 OGG，1.1 MB）、Tragic ambient main menu（brandon75689，CC0/OGA-BY，仅 OGG，2 MB）：
  许可没问题，但站点需要覆盖 Safari/iOS，只收录 MP3，故未采用。
