import { getAssistantSelection } from '../assistant-management/index.js';
import { getMainClient, generateSecondary } from '../text-export/ai-client.js';
import { buildPolishPrompt } from '../../shared/assistant-prompts.js';
import { buildInputsText } from './task-inputs.js';
import { getRequestSettings, withRequestTimeout } from '../../shared/ai-request.js';

export async function getContext() {
    try {
        const { api, jailbreak, prompt } = getAssistantSelection('polish');
        const usingMainApi = api.source === 'main';
        const model = usingMainApi
            ? (await getMainClient(globalThis.SillyTavern?.getContext?.())).model : api.config.model;
        return {
            apiName: usingMainApi ? '主 API（跟随ST）' : api.config.name,
            model, usingMainApi, jailbreakName: jailbreak?.name ?? null,
            styleName: prompt?.content?.trim() ? prompt.name : null,
        };
    } catch {
        throw new Error('无法读取当前 API 和提示词，请到「设置」检查 API 配置后重试');
    }
}

// 模型偶尔给楼层标签多加属性（如 n="3" status="done"），只认 n。
const OPEN_TAG = /^<floor\b[^>]*?\bn\s*=\s*["']?(\d+)["']?[^>]*>/iu;
const SUMMARY = /<summary\s*>([\s\S]*?)<\/summary\s*>/iu;
// 输入里的提示容器，模型偶尔照抄回来；它们不是正文，解析前去掉。
const ECHOED_INPUT = /<(user_turn|previous|next|story_so_far|finished_part)\s*>[\s\S]*?<\/\1\s*>/giu;
// 只认楼层末尾的摘要：状态栏里的 <details><summary> 也叫这个名字，不能误删。
const TRAILING_SUMMARY = /\s*<summary\s*>([\s\S]*?)<\/summary\s*>\s*$/iu;
// 有的中转把思考过程放进正文开头，里面可能打了楼层草稿；没写完的思考不算正文。
const THINKING = /^\s*<(think|thinking)\s*>[\s\S]*?(?:<\/\1\s*>|$)/iu;
const CLOSE_TAG = /<\/floor\s*>/iu;
const ANY_FLOOR_TAG = /<\/?floor\b/iu;
// 截断时最后可能只写出半个开始标签
const PARTIAL_OPEN = /^<(?:f(?:l(?:o(?:o(?:r(?:\s[^>]*)?)?)?)?)?)?$/iu;

// 模型常在楼层外面多包一层：代码围栏、前言、<original> 容器；只去掉这些外壳，楼层内的正文不动
function stripWrapper(text) {
    text = text.replace(THINKING, '').trimStart();
    const first = text.search(/<floor\b/iu);
    let rest = first > 0 ? text.slice(first) : text;
    rest = rest.replace(/(?:\s*<\/original>)?(?:\s*```)?\s*$/u, '');
    return rest.replace(ECHOED_INPUT, '');
}

export function parseFloors(response, floors) {
    const completed = [];
    let summary = null;
    let rest = stripWrapper(typeof response?.text === 'string' ? response.text.trimStart() : '');
    const length = response?.finishReason === 'length';
    const invalid = reason => Object.assign(
        new Error(`AI 返回的楼层格式不对（${reason}），请重新润色这一段`), { code: 'AI_POLISH_FORMAT', reason });
    for (const { floor } of floors) {
        // 标签只写了一半也保留前缀；完全缺楼仍需 length 作为依据。
        if ((!rest && length) || (rest && PARTIAL_OPEN.test(rest))) return { completed, resumeFloor: floor };
        if (!rest) throw invalid(completed.length ? `第 ${floor} 楼没有写出来` : '回复是空的，可能被模型的安全过滤拦下了');
        const open = OPEN_TAG.exec(rest);
        if (!open) throw invalid(ANY_FLOOR_TAG.test(rest) ? `第 ${floor} 楼的开头标记不对` : '没有按楼层标记回复，可能是模型拒绝了这段内容');
        if (Number(open[1]) !== floor) throw invalid(`该写第 ${floor} 楼，却写成了第 ${open[1]} 楼`);
        const body = rest.slice(open[0].length);
        const close = CLOSE_TAG.exec(body);
        // 漏写结束标记但摘要已经写完，说明正文也写完了。
        const finished = !close && !ANY_FLOOR_TAG.test(body) && TRAILING_SUMMARY.test(body);
        if (!close && !finished) {
            // 最后一楼未闭合视为截断，但不能跳楼或嵌套楼层。
            if (ANY_FLOOR_TAG.test(body)) throw invalid(`第 ${floor} 楼没有闭合`);
            // 模型说写完了、又一楼都没闭合，是漏了标记；续写没有进度可接，按格式问题重试。
            if (!completed.length && response?.finishReason && !length) throw invalid(`第 ${floor} 楼没有写结束标记`);
            return { completed, resumeFloor: floor };
        }
        let text = close ? body.slice(0, close.index) : body;
        const inner = TRAILING_SUMMARY.exec(text);
        if (inner) {
            summary = inner[1].trim() || null;
            text = text.slice(0, inner.index);
        }
        if (!text.trim()) throw invalid(`第 ${floor} 楼是空的`);
        if (ANY_FLOOR_TAG.test(text)) throw invalid(`第 ${floor} 楼里又套了楼层标记`);
        completed.push({ floor, text });
        rest = close ? body.slice(close.index + close[0].length).trimStart() : '';
    }
    // 楼层写完后只取前情摘要；其余多写的说明不影响正文，忽略。
    return { completed, resumeFloor: null, summary: SUMMARY.exec(rest)?.[1]?.trim() || summary };
}

function checkCancelled(signal) {
    if (signal?.aborted) throw Object.assign(new Error('已停止生成'), { code: 'AI_CANCELLED' });
}

async function waitForLimit(seconds, signal, onWait) {
    checkCancelled(signal);
    onWait?.(Date.now() + seconds * 1000);
    try {
        await new Promise((resolve, reject) => {
            const finish = () => { signal?.removeEventListener('abort', abort); resolve(); };
            const abort = () => {
                clearTimeout(timer);
                signal?.removeEventListener('abort', abort);
                reject(Object.assign(new Error('已停止生成'), { code: 'AI_CANCELLED' }));
            };
            const timer = setTimeout(finish, seconds * 1000);
            signal?.addEventListener('abort', abort, { once: true });
            if (signal?.aborted) abort();
        });
    } finally {
        onWait?.(null);
    }
}

// 按本次要润色的楼层原文扫描世界书（不触发宿主事件），返回激活条目拼成的文字。
async function worldInfoFor(host, floors) {
    if (typeof host.getWorldInfoPrompt !== 'function') return '';
    try {
        // 酒馆默认只扫最近几条，整段合成一条，前面楼层提到的设定也能激活。
        const scan = [floors.map(({ text }) => text).join('\n')];
        const maxContext = Number.isFinite(host.maxContext) && host.maxContext > 0 ? host.maxContext : 8192;
        const { worldInfoString } = await host.getWorldInfoPrompt(scan, maxContext, true);
        return typeof worldInfoString === 'string' ? worldInfoString.trim() : '';
    } catch {
        return '';
    }
}

// 一句话告诉模型谁是谁；群聊不支持润色，这里只看单角色聊天。
function castText(host) {
    const clean = value => typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim().slice(0, 60) : '';
    const char = clean(host.name2);
    const user = clean(host.name1);
    if (!char && !user) return '';
    return [char && `角色：${char}`, user && `用户扮演的主角：${user}`].filter(Boolean).join('；');
}

const clip = (text, count, fromEnd) => {
    const chars = Array.from(typeof text === 'string' ? text : '');
    return (fromEnd ? chars.slice(-count) : chars.slice(0, count)).join('');
};
export const PREVIOUS_CHARS = 500;
export const SUMMARY_CHARS = 1000;

export function createGenerator(context, inputs = null, { worldInfo = false } = {}) {
    // 每轮操作开始时固定接口、采样、破限词、文风、润色提示词和本次任务输入，本轮续写与重试沿用。
    const { api, sampling, jailbreak, prompt, rules: assistRules } = structuredClone(getAssistantSelection('polish'));
    const promptText = assistRules?.text ?? '';
    const inputsText = buildInputsText(structuredClone(inputs));
    const { timeoutSeconds, retries, maxTokens } = getRequestSettings();
    const host = { ...context };
    const cast = castText(host);
    // 规则、标签说明和输出格式不随段落变，放 system；破限词在最前面，合成一条，兼容只认一条 system 的接口。
    const system = [jailbreak?.content?.trim() ? jailbreak.content : '', buildPolishPrompt(promptText)].filter(Boolean).join('\n\n');
    let clientPromise;
    // extra：previousTail 前一楼结尾、finished 本段已写完的楼（续写时给，供写摘要）、summary 已有前情、
    // references 选楼重做的前后参考、wantSummary 是否要模型更新前情。
    return async function generate(floors, extra = {}, signal, onWait, limitBudget = { waitedSeconds: 0 }) {
        checkCancelled(signal);
        if (!Array.isArray(floors) || !floors.length || floors.some((item, index) => !Number.isInteger(item?.floor)
            || item.floor < 0 || typeof item.text !== 'string' || !item.text.trim()
            || (index > 0 && item.floor <= floors[index - 1].floor))) {
            throw new Error('这一段没有可润色的正文');
        }
        const { previousTail = '', finished = '', summary = null, references = [], wantSummary = true } = extra ?? {};
        floors = floors.map(({ floor, text, cue }) => ({ floor, text, cue: typeof cue === 'string' && cue.trim() ? cue.trim() : null }));
        const worldInfoText = worldInfo ? await worldInfoFor(host, floors) : '';
        checkCancelled(signal);
        const buildMessages = (problem = '') => {
            const tail = finished ? '' : clip(previousTail, PREVIOUS_CHARS, true);
            const story = clip(summary, SUMMARY_CHARS, false).trim();
            const style = prompt?.content?.trim() ? prompt.content : '';
            const block = (title, tag, content) => (content ? `${title}：\n<${tag}>${content}</${tag}>\n\n` : '');
            const referenceText = references.map(({ startFloor, endFloor, previous, next }) =>
                `第 ${startFloor} 至 ${endFloor} 楼的前后文（只用来衔接，不输出）：\n`
                    + `<previous>${clip(previous, PREVIOUS_CHARS, true)}</previous>\n<next>${clip(next, 300, false)}</next>\n\n`).join('');
            const original = floors.map(({ floor, text, cue }) => (cue ? `<user_turn>${cue}</user_turn>\n` : '')
                + `<floor n="${floor}">${text}</floor>`).join('\n');
            const cueNote = floors.some(({ cue }) => cue) ? '；<user_turn> 是用户在两楼之间的发言，只用来看懂剧情，不改写、不输出' : '';
            const demands = ['改写规则', style && '文风要求', inputs?.instructions && '本次补充要求'].filter(Boolean).join('、');
            // 材料在前、要求在后；格式要求紧贴输出，长原文后也不容易漏标签。
            const task = block('人物（只用来核对称呼）', 'cast', cast)
                + block('文风要求', 'style', style)
                + inputsText
                + block('世界书设定（只用来理解人物、专名和背景，不输出）', 'world_info', worldInfoText)
                + block('前情摘要（用来保持称呼和关系一致）', 'story_so_far', story)
                + block('前一楼结尾（只用来衔接，不输出）', 'previous', tail)
                + block('本段前面已经改好的楼层（用来衔接和写摘要，不输出）', 'finished_part', finished)
                + referenceText
                + `本次原文（n 是原楼号，可能不连续${cueNote}）：\n<original>\n${original}\n</original>\n\n`
                + `以上是本次原文，共 ${floors.length} 楼，楼号：${floors.map(({ floor }) => floor).join('、')}。\n`
                + `请按${demands}逐楼改写，每楼用 <floor n="原楼号"> 开头、</floor> 结尾。`
                + (wantSummary ? '全部楼层写完后，再写 <summary> 前情摘要。' : '这次只写楼层，不写前情摘要。')
                + (problem ? `\n上次的回复格式不对（${problem}），请从头重写全部楼层，严格使用楼层标签。` : '');
            // 文风和原文只插入一次，不展开其中的宏或替换标记。
            return [{ role: 'system', content: system }, { role: 'user', content: task }];
        };
        // 输出上限取「请求参数」里的设置，不随原文字数调整。
        let problem = '';
        for (let attempt = 0; attempt <= retries;) {
            checkCancelled(signal);
            const messages = buildMessages(problem);
            let response;
            try {
                response = await withRequestTimeout(async requestSignal => {
                    if (api.source === 'secondary') return generateSecondary(api.config, messages, requestSignal, { maxTokens, detailed: true, sampling });
                    // 首次准备也计入超时，迟到的准备不能再发请求。
                    clientPromise ??= getMainClient(host, { detailed: true, sampling });
                    const client = await clientPromise;
                    requestSignal.throwIfAborted();
                    return client.generate(messages, requestSignal, maxTokens);
                }, timeoutSeconds, `等了 ${timeoutSeconds} 秒还没完成润色，请检查当前 API 后重试`, signal);
            } catch (error) {
                if (['AI_TIMEOUT', 'AI_CANCELLED', 'AI_OUTPUT_TRUNCATED'].includes(error?.code)) throw error;
                if (error?.code === 'AI_RATE_LIMIT') {
                    const seconds = Number.isFinite(error.retryAfterSeconds) ? Math.max(1, Math.ceil(error.retryAfterSeconds)) : 30;
                    if (seconds > 300) throw new Error('接口要求等待超过 5 分钟，请稍后继续润色');
                    if (limitBudget.waitedSeconds + seconds > 900) throw new Error('这一段因限速等待将超过 15 分钟，请稍后继续润色');
                    // 同一段自动续写共用预算，避免每次续写重新计算等待上限。
                    limitBudget.waitedSeconds += seconds;
                    await waitForLimit(seconds, signal, onWait);
                    continue;
                }
                if (error?.code === 'AI_RULE_FORMAT') response = { text: '', finishReason: null };
                // 保留具体原因（连不上、密钥不对、模型不存在、上游报错），只给笼统提示时看不出该改哪里。
                else {
                    const reason = typeof error?.message === 'string' && /[\u3400-\u9fff]/u.test(error.message) ? error.message : '';
                    throw new Error(reason || 'AI 润色请求失败，请检查当前 API 的连接和额度后重试', { cause: error });
                }
            }
            checkCancelled(signal);
            try {
                return parseFloors(response, floors);
            } catch (error) {
                if (error?.code !== 'AI_POLISH_FORMAT' || attempt === retries) throw error;
                // 括号里的猜测是给用户看的，不发给模型。
                problem = error.reason.split('，可能')[0];
                attempt++;
            }
        }
    };
}
