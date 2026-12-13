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
const ECHOED_INPUT = /<(user_turn|previous|next|story_so_far)\s*>[\s\S]*?<\/\1\s*>/giu;
const CLOSE_TAG = /<\/floor\s*>/iu;
const ANY_FLOOR_TAG = /<\/?floor\b/iu;
// 截断时最后可能只写出半个开始标签
const PARTIAL_OPEN = /^<(?:f(?:l(?:o(?:o(?:r(?:\s[^>]*)?)?)?)?)?)?$/iu;

// 模型常在楼层外面多包一层：代码围栏、前言、<original> 容器；只去掉这些外壳，楼层内的正文不动
function stripWrapper(text) {
    const first = text.search(/<floor\b/iu);
    let rest = first > 0 ? text.slice(first) : text;
    rest = rest.replace(/(?:\s*<\/original>)?(?:\s*```)?\s*$/u, '');
    return rest.replace(ECHOED_INPUT, '');
}

export function parseFloors(response, floors) {
    const completed = [];
    let rest = stripWrapper(typeof response?.text === 'string' ? response.text.trimStart() : '');
    const length = response?.finishReason === 'length';
    const invalid = reason => Object.assign(
        new Error(`AI 返回的楼层格式不对（${reason}），请重新润色这一段`), { code: 'AI_POLISH_FORMAT' });
    for (const { floor } of floors) {
        // 标签只写了一半也保留前缀；完全缺楼仍需 length 作为依据。
        if ((!rest && length) || (rest && PARTIAL_OPEN.test(rest))) return { completed, resumeFloor: floor };
        if (!rest) throw invalid(completed.length ? `第 ${floor} 楼没有写出来` : '回复是空的，可能被模型的安全过滤拦下了');
        const open = OPEN_TAG.exec(rest);
        if (!open) throw invalid(ANY_FLOOR_TAG.test(rest) ? `第 ${floor} 楼的开头标记不对` : '没有按楼层标记回复，可能是模型拒绝了这段内容');
        if (Number(open[1]) !== floor) throw invalid(`该写第 ${floor} 楼，却写成了第 ${open[1]} 楼`);
        const body = rest.slice(open[0].length);
        const close = CLOSE_TAG.exec(body);
        if (!close) {
            // 最后一楼未闭合也视为截断，但不能跳楼或嵌套楼层。
            if (ANY_FLOOR_TAG.test(body)) throw invalid(`第 ${floor} 楼没有闭合`);
            return { completed, resumeFloor: floor };
        }
        const text = body.slice(0, close.index);
        if (!text.trim()) throw invalid(`第 ${floor} 楼是空的`);
        if (ANY_FLOOR_TAG.test(text)) throw invalid(`第 ${floor} 楼里又套了楼层标记`);
        completed.push({ floor, text });
        rest = body.slice(close.index + close[0].length).trimStart();
    }
    // 楼层写完后只取前情摘要；其余多写的说明不影响正文，忽略。
    const summary = SUMMARY.exec(rest)?.[1]?.trim() || null;
    return { completed, resumeFloor: null, summary };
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
        const scan = floors.map(({ text }) => text).reverse();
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
export const SUMMARY_CHARS = 800;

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
    // context：previousTail 前一楼结尾、summary 已有前情、references 选楼重做的前后参考、wantSummary 是否要模型更新前情。
    return async function generate(floors, extra = {}, signal, onWait, limitBudget = { waitedSeconds: 0 }) {
        checkCancelled(signal);
        if (!Array.isArray(floors) || !floors.length || floors.some((item, index) => !Number.isInteger(item?.floor)
            || item.floor < 0 || typeof item.text !== 'string' || !item.text.trim()
            || (index > 0 && item.floor <= floors[index - 1].floor))) {
            throw new Error('这一段没有可润色的正文');
        }
        const { previousTail = '', summary = null, references = [], wantSummary = true } = extra ?? {};
        floors = floors.map(({ floor, text, cue }) => ({ floor, text, cue: typeof cue === 'string' && cue.trim() ? cue.trim() : null }));
        const worldInfoText = worldInfo ? await worldInfoFor(host, floors) : '';
        checkCancelled(signal);
        const buildMessages = () => {
            const tail = clip(previousTail, PREVIOUS_CHARS, true);
            const story = clip(summary, SUMMARY_CHARS, false).trim();
            const referenceText = references.map(({ startFloor, endFloor, previous, next }) => {
                const before = clip(previous, PREVIOUS_CHARS, true);
                const after = clip(next, 300, false);
                return `第 ${startFloor} 至 ${endFloor} 楼衔接参考（仅供参考，不输出）：\n`
                    + `<previous>${before}</previous>\n<next>${after}</next>`;
            }).join('\n\n');
            const original = floors.map(({ floor, text, cue }) => (cue ? `<user_turn>${cue}</user_turn>\n` : '')
                + `<floor n="${floor}">${text}</floor>`).join('\n');
            // 越靠后越贴近原文：人物、文风、补充材料、设定、前情、上一楼结尾，最后是原文。
            const task = (cast ? `人物：\n<cast>${cast}</cast>\n\n` : '')
                + (prompt?.content?.trim() ? `文风要求：\n<style>${prompt.content}</style>\n\n` : '')
                + inputsText
                + (worldInfoText ? `世界书（仅供理解设定，不输出）：\n<world_info>${worldInfoText}</world_info>\n\n` : '')
                + (story ? `前情摘要（仅供保持前后一致，不输出）：\n<story_so_far>${story}</story_so_far>\n\n` : '')
                + (tail ? `前一楼结尾（仅供衔接，不输出）：\n<previous>${tail}</previous>\n\n` : '')
                + (referenceText ? `${referenceText}\n\n` : '')
                + `请按编号逐楼润色以下原文：\n<original>\n${original}\n</original>`
                + (wantSummary ? '' : '\n\n这次是选楼重做，写完楼层即可，不用输出 summary。');
            // 文风和原文只插入一次，不展开其中的宏或替换标记。
            return [{ role: 'system', content: system }, { role: 'user', content: task }];
        };
        // 输出上限取「参数」里的设置，不随原文字数调整。
        for (let attempt = 0; attempt <= retries;) {
            checkCancelled(signal);
            const messages = buildMessages();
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
                attempt++;
            }
        }
    };
}
