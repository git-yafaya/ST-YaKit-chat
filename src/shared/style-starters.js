// 内置文风：第一次使用就有得选；只补入一次，之后当普通文风编辑、删除。
const STARTERS = [
    { id: 'builtin-style-plain', name: '克制白描', content: '以短句为主，一句只写一个动作或一个细节，长句只用来过渡。叙述站在人物两步之外，只写看得见、听得见的；情绪交给动作、停顿和物件，原文明写的心理用最平直的话写出，不渲染。对白干净，提示语多用“说”，看得出是谁就不写。不另添比喻和形容，原文叠用的只留最准的一个。段落短，越到要紧处句子越短，写完就停，不总结。' },
    { id: 'builtin-style-romance', name: '细腻言情', content: '句子中等偏长，用逗号把动作和感受连成一口气，情绪到顶时用一个短句收住。叙述贴着视角人物，原文写到的目光、呼吸、温度和距离都写得具体。对白和它引起的反应分开写，让迟疑和沉默各占一句。原文的心理写成清楚的念头，不用套话。节奏偏慢，靠近、触碰、对视逐步写开，不一笔带过，也不堆叠形容词。' },
    { id: 'builtin-style-light', name: '轻快日常', content: '句子短而活，用口语词，少用书面连词和四字词。叙述语气松弛，像熟人在讲刚发生的事，但不替人物下评语。对白打头，一来一往各自成段，提示语尽量短，保留每个人的口头禅和语气词。描写点到为止，优先写清手上的事和身边的小物件。段落短，转场快，好笑的地方放在句尾，不解释笑点。原文沉重的地方收起俏皮，平实地写。' },
    { id: 'builtin-style-classical', name: '古风', content: '用浅白的语言带一点文言底子，长短句错落，四字短语偶尔用，不连着堆，也不写成文言文。叙述从容，与人物隔开半步，先写景物和举止，再写心事。对白合乎身份，长幼、主仆、敌友的称呼和口气分得清，不用网络词和翻译腔，原文的专名与称谓不改。描写着重原文写到的颜色、声响、衣物和器具。平时舒缓，交手或离别时句子收短。' },
];

// 用标记判断而不是“缺了就补”，用户删掉的不会再回来；不改正在用的文风。
export function seedStyleStarters(settings) {
    if (settings.styleStartersSeeded === true) return;
    const { items } = settings.prompts.style;
    // 同名文风会让整份备份无法恢复，已有同名的就跳过。
    const names = new Set(items.map(item => String(item.name).trim().toLowerCase()));
    items.push(...STARTERS.filter(({ name }) => !names.has(name)).map(item => ({ ...item, target: 'user' })));
    settings.styleStartersSeeded = true;
}
