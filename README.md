# video-asr-summary

DeepSeek Harness (DSH) 插件：获取 B 站视频的完整口播内容（字幕优先、本地转写兜底），可选生成结构化大纲总结。

全程本地、免费、无需登录，音频不出本机。

## 功能

- 注册全局工具 `video_asr`，任何会话里的 agent 都能调用。
- **字幕优先**：先用 yt-dlp 取 B 站 CC/AI 字幕（秒级），取不到才走本地转写。
- **本地转写兜底**：yt-dlp 下载音频 → ffmpeg 转 16kHz → 本地 SenseVoice（sherpa-onnx）转写。
- **带时间戳**：字幕与转写结果都按 `[mm:ss] 内容` 输出。
- 参数：`url`（B 站链接 / BV 号）、`summarize`（是否总结）、`forceAsr`（跳过字幕强制转写）。

## 依赖（外部工具）

- 安装了 `sherpa-onnx` 和 `yt-dlp` 的 Python 3
- `ffmpeg`
- SenseVoice 模型 `model.int8.onnx` + `tokens.txt`
  （来自 [csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17](https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17)，国内可用 hf-mirror 或 ModelScope 下载）

## 安装

本地目录安装（DSH 桌面版）：

```jsonc
{ "action": "install_bundle", "target": "/path/to/video-asr-summary" }
```

或直接编辑 `~/.dsh/profiles/<profile>/package.json` 后 `pnpm install`。

## 配置

`cordis.patch.yml` 里的 `config` 可改这些路径：

| 键 | 说明 |
|---|---|
| `python` | 装了 sherpa-onnx + yt-dlp 的 Python 路径 |
| `ffmpeg` | ffmpeg 可执行文件路径 |
| `model` | SenseVoice `model.int8.onnx` 路径 |
| `tokens` | SenseVoice `tokens.txt` 路径 |
| `numThreads` | 转写线程数（默认 3，留核给 DSH） |
| `transcriptLimitChars` | 总结时喂给模型的文字稿字数上限 |
| `sessdata` | B 站登录态（SESSDATA），取字幕必需；缺省自动复用 dsh-video-insight 的凭证文件 |
| `subtitleFirst` | 是否字幕优先（默认 true） |

## 许可

MIT
