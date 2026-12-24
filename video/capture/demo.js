// 截屏用的假数据：角色「沈砚」和一段雨夜书店的聊天，以及按楼层给出润色稿的本地模型接口。
import { createServer } from 'node:http';

export const USER = '林晚';
export const CHAR = '沈砚';
export const CHAT_NAME = '雨夜书店';

/** 每个 AI 楼层：draft 是聊天里的原文，polished 是假模型给出的润色稿。 */
const AI_FLOORS = {
  0: {
    draft: '雨下了一整夜，旧书店的玻璃上爬满了水痕。门铃响起的时候，柜台后的男人正在给一本旧书换封皮。他抬起头，看见一个浑身湿透的姑娘站在门口，水珠顺着她的发梢往下滴。\n\n“躲雨？”他把手边的干毛巾推了过去，“坐吧，壶里有热茶。”',
    polished: '雨下了一整夜，旧书店的玻璃上全是水痕。门铃响时，柜台后的男人正在给一本旧书换封皮。他抬起头，门口站着一个浑身湿透的姑娘，发梢还在滴水。\n\n“躲雨？”他把手边的干毛巾推过去，“坐吧，壶里有热茶。”',
  },
  2: {
    draft: '林晚不禁打量起四周。书架一直顶到天花板，空气里仿佛弥漫着旧纸和木头的味道，带着一丝不易察觉的茶香。\n\n沈砚端来一杯热茶，放在她手边。他的指节在灯下显得格外苍白，仿佛很久没有晒过太阳。“这里平时没什么人来。”他的声音低沉而富有磁性。\n\n窗外的雨声仿佛更大了。',
    polished: '林晚打量着四周。书架一直顶到天花板，屋里是旧纸和木头的气味，混着一点茶香。\n\n沈砚端来一杯热茶，放在她手边。灯下看，他的手很白，像是很久没晒过太阳。“这里平时没什么人来。”他说。\n\n窗外的雨更大了。',
  },
  4: {
    draft: '沈砚的动作微微一顿，眼底闪过一丝复杂的情绪。他沉默了片刻，才缓缓开口：“一个常来的客人。”\n\n他不由自主地摩挲着书脊，仿佛在触碰一段尘封已久的记忆。“写完最后一页，他就再也没来过了。”\n\n林晚的心不禁微微一颤。她忽然意识到，那本书的最后一页，是空白的。',
    polished: '沈砚的手停了一下。“一个常来的客人。”\n\n他用拇指来回蹭着书脊。“写完最后一页，他就再也没来过。”\n\n林晚翻到书的末尾。最后一页是空白的。',
  },
  6: {
    draft: '“是吗。”沈砚的嘴角勾起一抹若有若无的弧度，仿佛早就知道答案。他从抽屉里取出一支旧钢笔，轻轻放在书页旁边。\n\n“他留下话，说这一页要等一个下雨天来的人。”他的目光落在林晚身上，深邃得仿佛一潭深不见底的湖水。\n\n灯光轻轻晃了一下，空气仿佛在这一刻凝固了。',
    polished: '“是吗。”沈砚笑了笑，并不意外。他从抽屉里取出一支旧钢笔，放在书页旁边。\n\n“他留下话，说这一页要等一个下雨天来的人。”他看着林晚。\n\n灯晃了一下，两个人都没说话。',
  },
  8: {
    draft: '墨水在笔尖凝成一滴，迟迟没有落下。林晚不禁屏住了呼吸，心跳仿佛漏了一拍。\n\n“写什么都行。”沈砚不知何时已经站到了她身后，声音轻得仿佛怕惊扰了什么，“写你进门之前，在想的那件事。”\n\n雨不知什么时候停了。',
    polished: '墨水在笔尖凝成一滴，没有落下来。林晚屏住呼吸。\n\n“写什么都行。”沈砚站在她身后，声音很轻，“写你进门之前在想的那件事。”\n\n雨停了。',
  },
  10: {
    draft: '柜台后空无一人，只有那杯茶还冒着热气。林晚怔怔地站在原地，一种难以言喻的情绪涌上心头。\n\n她低下头，不由得瞪大了眼睛。书的封面上，不知何时多出了一行字，正是她自己的名字。\n\n门铃轻轻响了一声，仿佛有人刚刚离开。',
    polished: '柜台后没有人，那杯茶还冒着热气。林晚在原地站了一会儿。\n\n她低下头。书的封面上多了一行字，是她自己的名字。\n\n门铃响了一声，像是有人刚走。',
  },
  12: {
    draft: '街上空荡荡的，积水映着刚刚亮起的天光。林晚不禁停下了脚步，仿佛听见身后传来翻书的声音。\n\n她回过头。书店的灯还亮着，柜台后的男人抬起头，眼底带着一丝不易察觉的笑意。\n\n“躲雨？”他说，把手边的干毛巾推了过来。',
    polished: '街上没有人，积水里映着刚亮的天。林晚停下来，听见身后有翻书的声音。\n\n她回过头。书店的灯还亮着，柜台后的男人抬起头，朝她笑了笑。\n\n“躲雨？”他把手边的干毛巾推了过来。',
  },
};

const USER_FLOORS = {
  1: '我接过毛巾，在靠窗的位置坐下，打量这间书店。',
  3: '我指着柜台上那本没有封面的书，问他是谁写的。',
  5: '“最后一页是空的。”我把书翻给他看。',
  7: '我拿起那支笔，笔尖还是湿的。',
  9: '我写下第一个字，再抬头时，店里只剩我一个人。',
  11: '我推开门，追了出去。',
};

/** 聊天里常见的样子：正文包在标签里，前后混着思维链和状态栏；开场白没有标签。 */
const withTags = (floor, text) => `<thinking>
先不说破那本书的来历，让她自己发现。
</thinking>
<content>
${text}
</content>
<status>
【时间】23:${String(10 + floor * 3).padStart(2, '0')}　【天气】${floor < 8 ? '大雨' : '雨停'}　【好感】${10 + floor}
</status>`;

export const chat = Array.from({ length: 13 }, (_, floor) => {
  const isUser = floor % 2 === 1;
  const mes = isUser ? USER_FLOORS[floor] : floor === 0 ? AI_FLOORS[0].draft : withTags(floor, AI_FLOORS[floor].draft);
  return { name: isUser ? USER : CHAR, is_user: isUser, is_system: false, mes, extra: {} };
});

export const AVATAR = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">
<rect width="400" height="400" fill="#2C4652"/>
<g stroke="#7F9EA1" stroke-width="5" stroke-linecap="round" opacity=".6"><path d="M70 40l-14 46M150 20l-14 46M330 50l-14 46M250 16l-14 46M96 130l-14 46M356 150l-14 46"/></g>
<circle cx="200" cy="150" r="92" fill="#E8C98A" opacity=".18"/><path d="M160 130h80l22 56H138z" fill="#E8C98A"/><path d="M200 60v70" stroke="#D8E2E4" stroke-width="7"/>
<path d="M60 286c50-26 100-22 140 8 40-30 90-34 140-8v72c-50-22-100-18-140 8-40-26-90-30-140-8z" fill="#F4EFE4"/><path d="M200 294v72" stroke="#2C4652" stroke-width="6"/>
</svg>`;

/** 兼容 OpenAI 的假接口：按请求里的楼层号逐楼返回润色稿。 */
export function startModel(port) {
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', chunk => (body += chunk));
    request.on('end', () => {
      response.setHeader('content-type', 'application/json');
      if (request.url.endsWith('/models')) return response.end(JSON.stringify({ object: 'list', data: [{ id: 'demo-model', object: 'model' }] }));
      const prompt = JSON.parse(body || '{}').messages?.at(-1)?.content ?? '';
      const original = /<original>([\s\S]*?)<\/original>/.exec(prompt)?.[1] ?? '';
      const floors = [...original.matchAll(/<floor n="(\d+)">/g)].map(match => match[1]);
      const content = `${floors.map(floor => `<floor n="${floor}">\n${AI_FLOORS[floor].polished}\n</floor>`).join('\n')}\n<summary>林晚躲雨走进沈砚的旧书店，发现一本最后一页空白的书。</summary>`;
      // 留一点等待时间，截得到「正在润色」的样子
      setTimeout(() => response.end(JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }] })), 1200);
    });
  });
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve(server)));
}
