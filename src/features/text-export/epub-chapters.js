import { normalizeEpubPreferences } from './epub-preferences.js';
import { validateMessages } from './export-common.js';

function chineseNumber(value) {
    for (const [unit, name] of [[100000000, '亿'], [10000, '万'], [1000, '千'], [100, '百'], [10, '十']]) {
        if (value < unit) continue;
        const rest = value % unit;
        return chineseNumber(Math.floor(value / unit)) + name
            + (rest ? (rest < unit / 10 ? '零' : '') + chineseNumber(rest) : '');
    }
    return '零一二三四五六七八九'[value];
}

// positions：每条消息在完整导出里排第几条；只导出其中一部分时传入，章名才能和导出页对上。
export function createEpubChapters(messages, preferences = {}, positions = null) {
    validateMessages(messages, 'plain');
    const { floorsPerChapter, chapterNames } = normalizeEpubPreferences(preferences);
    const chapters = [];
    let current = -1;
    // 按最终消息顺序计数，过滤造成的原楼层空缺不占位置。
    for (const [offset, message] of messages.entries()) {
        const index = Math.floor((positions?.[offset] ?? offset) / floorsPerChapter);
        if (index === current) {
            chapters.at(-1).messages.push(message);
            continue;
        }
        current = index;
        const customName = chapterNames[index];
        // 默认标题与界面占位一致：999 章以内用中文，1000 章起用数字；按实际章数连续编号，略过的章不留空号。
        const number = chapters.length + 1;
        chapters.push({
            name: customName?.trim() ? customName : `第${number < 1000 ? chineseNumber(number).replace(/^一十/, '十') : number}章`,
            messages: [message],
        });
    }
    return chapters;
}
