import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

export const name = 'video-asr-summary';

const DEFAULTS = {
  python: '',
  ffmpeg: '',
  model: '',
  tokens: '',
  numThreads: 3,
  transcriptLimitChars: 30000,
};

function settings(config) {
  const c = config && typeof config === 'object' ? config : {};
  const out = { ...DEFAULTS, ...c };
  out.numThreads = Math.min(Math.max(Number(out.numThreads) || 3, 1), 8);
  out.transcriptLimitChars = Math.min(Math.max(Number(out.transcriptLimitChars) || 30000, 2000), 200000);
  return out;
}

function currentRoute(ctx, config) {
  const provider = String(config?.provider ?? '').trim();
  const model = String(config?.model ?? '').trim();
  if (provider && model) return { provider, model };
  try {
    const selection = ctx?.agentDefaultModel?.currentSelection?.();
    if (selection?.provider && selection?.model) {
      return { provider: String(selection.provider), model: String(selection.model) };
    }
  } catch {
    // 服务缺席或选择为空：交给调用方报错
  }
  return null;
}

async function summarizeWithLlm(llm, route, title, transcript, budget) {
  const system =
    '你是一个视频内容总结助手。请把用户提供的视频文字稿整理成一份清晰的结构化大纲总结，' +
    '用 Markdown 输出：先一句「一句话总结」，再「核心观点」，再「内容脉络」（分节列出，每节带小标题），最后「关键要点」。' +
    '只依据文字稿内容总结，不要编造。文字稿是无标点的语音识别结果，个别同音字可能有误，请结合上下文理解。';
  const prompt =
    `视频标题：${title}\n\n` +
    `文字稿：\n${transcript.slice(0, budget)}\n\n` +
    '请输出这份视频的结构化大纲总结。';

  let text = '';
  const options = {
    provider: route.provider,
    model: route.model,
    system,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    maxTokens: 2400,
  };
  for await (const chunk of llm.stream(options)) {
    if (chunk?.type === 'text-delta') {
      text += chunk.text;
    } else if (chunk?.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) {
      throw new Error(`模型调用失败：${chunk.reason?.failure?.message ?? '未知错误'}`);
    }
  }
  return text.trim();
}

export function apply(ctx, config) {
  const ai = { llm: null, agentDefaultModel: null };
  ctx.inject(['llm', 'agentDefaultModel'], (aiCtx) => {
    ai.llm = aiCtx.llm;
    ai.agentDefaultModel = aiCtx.agentDefaultModel;
    aiCtx.effect(() => () => {
      ai.llm = null;
      ai.agentDefaultModel = null;
    }, 'video-asr-summary: llm refs');
  });

  const tool = {
    name: 'video_asr',
    description:
      '把 B 站视频本地下载并语音识别（SenseVoice）成文字稿，可选生成结构化大纲总结。' +
      '当用户要求总结、转写、了解 B 站视频的完整口播内容（而不仅是标题/简介/官方章节）时使用本工具。' +
      '流程：yt-dlp 下载音频 → ffmpeg 转 16kHz → 本地 SenseVoice 转写 → （可选）用模型总结。' +
      '全程本地、免费、无需登录，音频不出本机。链接支持完整 URL、b23.tv 短链、BV 号。',
    parameters: {
      url: { type: 'string', required: true, description: 'B 站视频链接或 BV 号' },
      summarize: {
        type: 'boolean',
        description: '是否把转写稿交给模型总结成大纲。缺省 false（只返回文字稿）；用户要「总结」时设 true。',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    async execute(args) {
      const s = settings(config);
      const url = String(args?.url ?? '').trim();
      if (!url) throw new Error('需要 url 参数');
      const wantSummary = args?.summarize === true;

      const bvidMatch = /BV[0-9A-Za-z]{10}/.exec(url);
      if (!bvidMatch) throw new Error(`无法识别的 B 站视频链接：${url.slice(0, 80)}`);
      const bvid = bvidMatch[0];

      const python = String(s.python ?? '').trim() || 'python';
      const model = String(s.model ?? '').trim() || join(homedir(), '.dsh', 'video-models', 'sensevoice', 'model.int8.onnx');
      const tokens = String(s.tokens ?? '').trim() || join(homedir(), '.dsh', 'video-models', 'sensevoice', 'tokens.txt');
      const transcribePy = fileURLToPath(new URL('./transcribe.py', import.meta.url));

      const workdir = await mkdtemp(join(tmpdir(), 'video-asr-'));
      const wav = join(workdir, 'audio.wav');
      try {
        // 1. 下载 + 转 16kHz wav
        const ytdlpArgs = [
          '-m', 'yt_dlp', '-f', 'bestaudio', '-x', '--audio-format', 'wav',
          '--postprocessor-args', '-ar 16000 -ac 1',
          ...(s.ffmpeg ? ['--ffmpeg-location', s.ffmpeg] : []),
          '-o', wav, '--no-warnings',
          `https://www.bilibili.com/video/${bvid}`,
        ];
        await execFileAsync(python, ytdlpArgs, { timeout: 30 * 60 * 1000, maxBuffer: 10 * 1024 * 1024 });

        // 2. SenseVoice 转写
        const { stdout } = await execFileAsync(
          python,
          [transcribePy, model, tokens, wav, String(s.numThreads)],
          { timeout: 2 * 60 * 60 * 1000, maxBuffer: 100 * 1024 * 1024 },
        );
        const transcript = String(stdout ?? '').trim();
        if (!transcript) throw new Error('转写结果为空');

        // 3. 可选：总结
        if (wantSummary) {
          const route = currentRoute(ai, config);
          if (!route?.provider || !route?.model) {
            return `${transcript}\n\n（当前没有可用模型，无法生成总结，以上为完整文字稿）`;
          }
          if (!ai.llm?.stream) {
            return `${transcript}\n\n（当前 profile 未挂载 LLM 服务，无法生成总结，以上为完整文字稿）`;
          }
          const summary = await summarizeWithLlm(ai.llm, route, `BV${bvid}`, transcript, s.transcriptLimitChars);
          return summary;
        }

        return transcript;
      } finally {
        await rm(workdir, { recursive: true, force: true }).catch(() => {});
      }
    },
  };

  ctx.inject(['tools'], (toolCtx) => {
    toolCtx.effect(() => toolCtx.tools.register(tool), 'video-asr-summary: tool');
  });
}
