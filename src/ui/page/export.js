/**
 * 「文本导出」页（只管界面，数据和导出都交给业务层）
 *
 * 布局（主次分明）：
 *   导出预览（主要内容）→ 清理正文（直接影响预览，正则规则收在折叠里）→ 底部操作条（预设 + 导出设置 + 导出）
 *   格式、内容、楼层、文件名收在「导出设置」侧边抽屉里
 *
 * ───────── 界面需要的业务接口（YaKitChat，界面通过 parent.YaKitChat 调用）─────────
 *
 * settings 的形状（界面收集后原样传入）：
 *   {
 *     allFloors: boolean,            导出全部楼层
 *     start: string, end: string,    起止楼层（allFloors 为 false 时有效，可能为空字符串）
 *     types: { ai, user, system },   三种消息类型的开关（隐藏的楼层按它原来的类型算）
 *     includeHidden: boolean,        包含在酒馆里隐藏过的楼层
 *     format: 'txt' | 'md' | 'epub' | 'jsonl', 文件格式；jsonl = 酒馆聊天文件，只保留当前显示的回复，其他字段原样保留，labels 不生效
 *     labels: 'with' | 'plain',      用户台词前加名字 / 只有正文
 *     illustrated: boolean,          插画小说：导出 EPUB 时带上柏宝绘、智绘姬生成的图片（只对 EPUB 生效，存进导出预设）
 *                                    loadSettings 返回的设置里没有这一项（且不是 null）时，界面认为还没接入：开关不能点，说明写「还没接入」
 *     fileName: string,              文件名，空字符串表示用默认名
 *     mode: 'delete' | 'keep' | 'replace',  旧设置留下的字段，界面原样带着不再改；三组规则始终同时生效
 *     replaceRules: [{ find, to }],  替换组：find 写法同其他规则，to 是替换成的文字（可为空，{{match}} 表示整段匹配）
 *                                    清洗顺序：保留组 → 替换组 → 删除组
 *     keepRules: string[],           保留组规则：有保留组规则时先只留下它们匹配到的内容，再在其中执行删除组（rules）
 *     rules: string[],               正则规则，每条是用户原样输入的文字
 *   }
 *
 * 1. exportUI.getChatInfo() → { status: 'ok' | 'none', floorCount: number, chatId: string }
 *      none = 没打开聊天，这时没有 chatId；chatId 变了就是换了聊天
 * 2. exportUI.previewMessages(settings, count) → [{ floor, type: 'ai'|'user', name, text, emptied }]
 *      按 settings 读取、过滤、正则匹配后，返回最后 count 条；可以是同步值或 Promise
 *      emptied = 原文有字、清理后变空，这一条不会导出
 * 3. exportUI.isValidRule(source) → boolean
 *      这条规则能不能用；界面据此显示「这条规则无效，已忽略」
 * 4. exportUI.exportFile(settings) → { count: number }
 *      执行导出并触发下载；匹配后没有内容时 throw new Error('无内容')；可以是 Promise
 * 5. exportUI.onChatChanged(callback) → unsubscribe()
 *      酒馆里聊天切换或消息变化时调用 callback
 * 6. exportUI.loadSettings() → settings 或 null；exportUI.saveSettings(settings)
 *      记住用户的导出设置和规则
 * 7. exportUI.scanTagTree({ start, end }) → { from, to, tags }（Promise）
 *      按指定楼层识别标签（含隐藏楼层），start / end 是界面楼层号（从 0 起算），不填就是全部楼层；
 *      填颠倒了自动交换，超出范围夹到首尾楼层，from / to 是实际识别的楼层
 *      tags 是嵌套结构：[{ name, label, count, floors, rule, innerRule, shellRules, children }]
 *      同名兄弟合并成一项，count 是出现次数，floors 是出现在多少层；
 *      shellRules 是「只删标签本身、正文留着」用的三条查找式（开、闭、自闭合），替换成空即可
 *      没提供这个函数时，不显示「整理标签」按钮
 *    exportUI.tagRules(name) → 同上单个节点，名字不合法时返回 null
 *      手动输入标签名时用，拿到和识别结果一样的三套规则
 *    exportUI.getFirstFloorTag() → 首楼正文首尾包着的标签名，没有就是 ''
 *    exportUI.setFirstFloorTag(name) → Promise<新的标签名>；name 为 '' 时去掉包裹，直接改聊天记录
 * 8. YaKitChat.getEpubPreferences() → { floorsPerChapter: number, chapterNames: string[] }
 *    YaKitChat.saveEpubPreferences(patch) → 保存后的完整偏好（可局部更新，失败抛中文异常）
 *      EPUB 分章设置：每章几条消息、每章的标题（按章排，留空用默认标题）
 *      这两个函数在 YaKitChat 上（不在 exportUI 里）；没提供时「EPUB 章节」区域显示「章节设置还没接入」
 *
 * 接口没提供时，界面显示「文本导出还没接入」，不报错。
 *
 * ───────── 给面板里其他页面脚本用（预设页 preset.js）─────────
 *   window.YaKitExportPage.getState()        当前导出设置（副本）
 *   window.YaKitExportPage.replaceState(s)   换成另一份导出设置并刷新界面（切换预设、从备份恢复后调用）
 *   window.YaKitExportPage.addRules(rules, group)  把规则追加到某一组（'delete' / 'keep'，默认当前在看的那一组）并保存（已有的不重复加），返回实际加了几条
 *   window.YaKitExportPage.setStacked(count) 正在叠加几套预设；两套以上时规则列表只读（预设页切换时调用）
 *   window.YaKitExportPage.getChatStatus()   'ok' | 'none' | 'unavailable'
 *   window 事件 yakit-export-change          导出设置有任何改动时触发，event.detail 是改动后的设置副本
 *   window 事件 yakit-preset-create          点了「存为预设」时发出，由预设页打开新建流程
 */
(() => {
  const PREVIEW_COUNT = 2;
  const $ = (id) => document.getElementById(id);

  const TYPE_LABELS = { ai: 'AI', user: '用户' };
  const FORMAT_LABELS = { txt: 'TXT', md: 'Markdown', epub: 'EPUB', jsonl: '酒馆聊天' };
  const EXPORT_LABELS = { txt: '导出 TXT', md: '导出 Markdown', epub: '导出 EPUB', jsonl: '导出聊天文件' };

  const service = () => parent.YaKitChat?.exportUI;
  const ready = () => Boolean(service());

  const defaults = {
    allFloors: true,
    start: '',
    end: '',
    types: { ai: true, user: true },
    includeHidden: true,
    stripComments: true,
    commentText: false,
    format: 'txt',
    labels: 'with',
    illustrated: false,
    fileName: '',
    mode: 'delete',
    rules: [],
    keepRules: [],
    replaceRules: [],
    tagPlan: [],
    tagScan: { start: '', end: '' },
  };

  function loadState() {
    try {
      const saved = service()?.loadSettings?.() || {};
      return { ...structuredClone(defaults), ...saved, types: { ...defaults.types, ...saved.types } };
    } catch {
      return structuredClone(defaults);
    }
  }

  const state = loadState();
  const notifyChange = () => {
    window.dispatchEvent(new CustomEvent('yakit-export-change', { detail: structuredClone(state) }));
  };
  const save = () => {
    try {
      service()?.saveSettings?.(structuredClone(state));
    } catch (error) {
      YaKitErrorLog.warn('保存导出设置失败', error);
    }
    notifyChange();
  };

  const anyType = () => Object.values(state.types).some(Boolean);

  // 叠加多套预设时规则是拼出来的，改哪一套都说不清，所以只看不改
  let stackedCount = 0;
  const isStacked = () => stackedCount > 1;

  function chatInfo() {
    if (!ready()) return { status: 'unavailable', floorCount: 0 };
    try {
      return service().getChatInfo();
    } catch (error) {
      YaKitErrorLog.warn('读取聊天信息失败', error);
      return { status: 'none', floorCount: 0 };
    }
  }

  /* ---------- 预览 ---------- */

  const EMPTY_TEXT = {
    unavailable: '文本导出还没接入',
    none: '先在酒馆里打开一个聊天',
  };

  function showEmpty(text) {
    const body = $('preview-body');
    body.innerHTML = '<div class="preview-empty"></div>';
    body.firstChild.textContent = text;
  }

  let previewToken = 0;
  async function renderPreview() {
    const info = chatInfo();
    $('export-go').toggleAttribute('disabled', info.status !== 'ok' || !anyType());

    if (info.status !== 'ok') {
      showEmpty(EMPTY_TEXT[info.status] || EMPTY_TEXT.none);
      renderEmptied([]);
      return;
    }

    // 放大查看开着时一起刷新全部楼层
    if ($('preview-drawer').open) renderFullPreview();
    const token = ++previewToken;
    // 业务每次都要清洗全部楼层，一次取全：最后几条拿来预览，其余只数清理后变空的
    let all;
    try {
      all = await service().previewMessages(structuredClone(state), Math.max(info.floorCount || 0, 0)) || [];
    } catch (error) {
      if (token === previewToken) {
        showEmpty('预览加载失败');
        renderEmptied([]);
      }
      YaKitErrorLog.warn('预览失败', error);
      return;
    }
    if (token !== previewToken) return; // 期间设置又变了，丢掉旧结果

    renderEmptied(all);
    const messages = all.slice(-PREVIEW_COUNT);
    if (!messages.length) {
      showEmpty('（无可预览内容）');
      return;
    }
    const body = $('preview-body');
    body.replaceChildren(...messages.map(renderMessage));
    body.scrollTop = body.scrollHeight;
    // 分段的高度在排版后才准确，下一帧再滚一次到底
    requestAnimationFrame(() => { body.scrollTop = body.scrollHeight; });
  }

  // 清理后变空的楼层不会导出，多半是没有标签的台词和开场白，写明条数
  function renderEmptied(messages) {
    const count = (type) => messages.filter((message) => message.emptied && message.type === type).length;
    const user = count('user');
    const ai = count('ai');
    const parts = [user && `你的 ${user} 条台词`, ai && `${ai} 条 AI 回复`].filter(Boolean);
    $('emptied-warning').hidden = !parts.length;
    $('emptied-warning-text').textContent = parts.length ? `${parts.join('和 ')}清理后是空的，不会导出。` : '';
  }

  function renderMessage(message) {
    const item = document.createElement('article');
    item.className = 'preview-item';
    item.innerHTML = '<div class="preview-meta"></div><div class="preview-text"></div>';
    item.querySelector('.preview-meta').textContent = `第 ${message.floor} 楼 · ${TYPE_LABELS[message.type] || ''}${message.name ? ` · ${message.name}` : ''}`;
    const text = item.querySelector('.preview-text');
    text.classList.toggle('is-empty', !message.text);
    if (message.text) text.replaceChildren(...splitIntoChunks(message.text));
    else text.textContent = '（清理后为空）';
    return item;
  }

  // 放大查看：按当前设置显示全部楼层导出后的样子（楼层范围、消息类型、规则都生效）
  let previewFloor = null;             // 看第几楼，空着就从头看
  let fullToken = 0;
  async function renderFullPreview() {
    const box = $('preview-drawer-body');
    const note = $('preview-drawer-note');
    const info = chatInfo();
    if (info.status !== 'ok') {
      note.textContent = '';
      box.innerHTML = '<div class="preview-empty"></div>';
      box.firstChild.textContent = EMPTY_TEXT[info.status] || EMPTY_TEXT.none;
      return;
    }
    const token = ++fullToken;
    note.textContent = '正在生成全部楼层的预览…';
    let messages;
    try {
      messages = await service().previewMessages(structuredClone(state), Math.max(info.floorCount || 0, 0));
    } catch (error) {
      if (token !== fullToken) return;
      note.textContent = '';
      box.innerHTML = '<div class="preview-empty">预览加载失败</div>';
      YaKitErrorLog.warn('全部楼层预览失败', error);
      return;
    }
    if (token !== fullToken) return;
    if (!messages?.length) {
      note.textContent = '';
      box.innerHTML = '<div class="preview-empty">（无可预览内容）</div>';
      return;
    }
    // 分批显示：先放一批，滑到底部附近再接着放下一批，楼层很多时打开不卡
    box.replaceChildren();
    fullShown = 0;
    const total = messages.length;
    const appendBatch = () => {
      if (token !== fullToken || fullShown >= total) return;
      const next = messages.slice(fullShown, fullShown + FULL_BATCH);
      fullShown += next.length;
      box.append(...next.map(renderMessage));
      note.textContent = fullShown < total
        ? `按当前设置导出的全部内容，共 ${total} 条，已显示 ${fullShown} 条，往下滑继续加载`
        : `按当前设置导出的全部内容，共 ${total} 条`;
      box.append(sentinel);
      if (fullShown >= total) sentinel.remove();
    };
    fullObserver?.disconnect();
    fullObserver = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) appendBatch();
    }, { rootMargin: '600px 0px' });
    appendBatch();
    // 填了楼号：一直加载到这一楼，再滚到它
    if (previewFloor !== null) {
      const index = messages.findIndex((message) => message.floor >= previewFloor);
      if (index >= 0) {
        while (fullShown <= index) appendBatch();
        // 前面的段落滚过去后才按真实高度排版，目标会被往下推；
        // 跳转后 1.5 秒内内容一变高就重新对齐，用户自己滚动就不再管
        const target = box.children[index];
        target?.scrollIntoView({ block: 'start' });
        keepAligned(target, token);
      }
    }
    fullObserver.observe(sentinel);
  }
  let stopAligning = null;
  function keepAligned(target, token) {
    stopAligning?.();
    if (!target) return;
    const box = $('preview-drawer-body');
    const align = () => {
      if (token !== fullToken || !target.isConnected) stop();
      else target.scrollIntoView({ block: 'start' });
    };
    const observer = new ResizeObserver(align);
    const userEvents = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
    const timer = setTimeout(() => stop(), 1500);
    function stop() {
      observer.disconnect();
      clearTimeout(timer);
      for (const name of userEvents) window.removeEventListener(name, stop, true);
      if (stopAligning === stop) stopAligning = null;
    }
    for (const name of userEvents) window.addEventListener(name, stop, true);
    observer.observe(box);
    stopAligning = stop;
  }
  const FULL_BATCH = 20;
  const sentinel = document.createElement('div');
  sentinel.className = 'preview-sentinel';
  sentinel.setAttribute('aria-hidden', 'true');
  let fullShown = 0;
  let fullObserver = null;

  // 长消息切成多段（满 30 行或满 1500 字另起一段）；配合 CSS content-visibility，
  // 浏览器只排版滚动框里看得到的段落，换字体（如切到「跟随ST」）或刷新预览时不用把几万字全部重排
  const CHUNK_LINES = 30;
  const CHUNK_CHARS = 1500;
  function splitIntoChunks(text) {
    const chunks = [];
    let lines = [];
    let size = 0;
    const flush = () => {
      if (!lines.length) return;
      const chunk = document.createElement('div');
      chunk.className = 'preview-chunk';
      chunk.textContent = lines.join('\n');
      chunks.push(chunk);
      lines = [];
      size = 0;
    };
    text.split('\n').forEach((line) => {
      lines.push(line);
      size += line.length + 1;
      // 不在空行后面断开：段落末尾的空行显示不出来，会让两段之间的空行消失
      if (line && (lines.length >= CHUNK_LINES || size >= CHUNK_CHARS)) flush();
    });
    flush();
    return chunks;
  }

  let previewTimer = null;
  const schedulePreview = () => {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      renderPreview();
      renderChapterSummary();
    }, 200);
  };

  /* ---------- 正则规则列表 ---------- */

  const ruleIsValid = (source) => {
    if (!source || !ready()) return true;
    try {
      return service().isValidRule(source) !== false;
    } catch {
      return true;
    }
  };

  // 正在看的那一组只影响界面，不写进设置，免得换一组看看就让预设变成「有改动」；三组都会生效
  const GROUP_KEYS = { delete: 'rules', keep: 'keepRules', replace: 'replaceRules' };
  const GROUP_LABELS = { delete: '删除匹配', keep: '只保留匹配', replace: '替换' };
  let viewGroup = 'delete';
  const groupRules = (group = viewGroup) => {
    const key = GROUP_KEYS[group];
    if (!Array.isArray(state[key])) state[key] = [];
    return state[key];
  };

  // 正在看的那一组是空的、别的组有规则时，换到有规则的那一组
  function showFilledGroup() {
    if (!groupRules().length) viewGroup = Object.keys(GROUP_KEYS).find((group) => groupRules(group).length) || viewGroup;
    $('rule-mode').value = viewGroup;
  }

  // 替换组：一行两个输入框，左边查找、右边替换成的文字
  function renderReplaceRules() {
    $('rule-list').replaceChildren(...groupRules('replace').map((rule, index) => {
      const row = document.createElement('div');
      row.className = 'rule-row is-replace';
      row.innerHTML = `
        <yakit-input size="sm" placeholder="查找，例如 /<status>[\\s\\S]*?<\\/status>/g"></yakit-input>
        <yakit-input size="sm" placeholder="替换成的文字，可留空"></yakit-input>
        <yakit-button variant="ghost" size="sm" icon="../icons/trash.svg"></yakit-button>
      `;
      const [find, to] = row.querySelectorAll('yakit-input');
      find.setAttribute('aria-label', `第 ${index + 1} 条替换规则的查找内容`);
      to.setAttribute('aria-label', `第 ${index + 1} 条替换规则替换成的文字`);
      find.value = rule.find ?? '';
      to.value = rule.to ?? '';
      const check = () => {
        if (!find.value.trim() || ruleIsValid(find.value)) find.removeAttribute('error');
        else find.setAttribute('error', '这条规则无效，已忽略');
      };
      check();
      find.addEventListener('input', () => {
        groupRules('replace')[index].find = find.value;
        check();
        save();
        renderRuleSummary();
        schedulePreview();
      });
      to.addEventListener('input', () => {
        groupRules('replace')[index].to = to.value;
        save();
        renderRuleSummary();
        schedulePreview();
      });
      const remove = row.querySelector('yakit-button');
      remove.setAttribute('aria-label', `删除第 ${index + 1} 条替换规则`);
      remove.addEventListener('click', () => {
        groupRules('replace').splice(index, 1);
        save();
        renderRules();
        renderPreview();
      });
      return row;
    }));
  }

  function renderRules() {
    const list = $('rule-list');
    const rules = groupRules();
    if (viewGroup === 'replace') renderReplaceRules();
    else list.replaceChildren(...rules.map((rule, index) => {
      const row = document.createElement('div');
      row.className = 'rule-row';
      row.innerHTML = `
        <yakit-input size="sm" placeholder="例如 /<thinking>[\\s\\S]*?<\\/thinking>/g"></yakit-input>
        <yakit-button variant="ghost" size="sm" icon="../icons/trash.svg"></yakit-button>
      `;
      const input = row.querySelector('yakit-input');
      input.setAttribute('aria-label', `第 ${index + 1} 条规则`);
      input.value = rule;
      const check = () => {
        if (ruleIsValid(input.value)) input.removeAttribute('error');
        else input.setAttribute('error', '这条规则无效，已忽略');
      };
      check();
      input.addEventListener('input', () => {
        groupRules()[index] = input.value;
        check();
        save();
        renderRuleSummary();
        schedulePreview();
      });
      const remove = row.querySelector('yakit-button');
      remove.setAttribute('aria-label', `删除第 ${index + 1} 条规则`);
      remove.addEventListener('click', () => {
        groupRules().splice(index, 1);
        save();
        renderRules();
        renderPreview();
      });
      return row;
    }));
    $('rule-empty').hidden = rules.length > 0;
    applyStackedLock();
    renderRuleSummary();
    renderRuleResize();
  }

  /* ---------- 规则列表拖动调高度：列表装不下或拖过高度时才显示拖动条 ---------- */

  const RULE_LIST_MIN = 100;
  let ruleListHeight = null;           // 拖过的最高高度，这次打开网页期间一直保持

  function renderRuleResize() {
    const list = $('rule-list');
    if (ruleListHeight !== null) list.style.maxHeight = `${ruleListHeight}px`;
    $('rule-resize').hidden = ruleListHeight === null && list.scrollHeight <= list.clientHeight + 1;
  }

  // 窗口变宽变窄时一行放得下的内容不同，重新判断要不要显示拖动条
  new ResizeObserver(() => renderRuleResize()).observe($('rule-list'));

  {
    const handle = $('rule-resize');
    let startY = 0;
    let startHeight = 0;
    const move = (event) => {
      const max = Math.max(RULE_LIST_MIN, window.innerHeight * 0.6);
      ruleListHeight = Math.round(Math.min(max, Math.max(RULE_LIST_MIN, startHeight + event.clientY - startY)));
      $('rule-list').style.maxHeight = `${ruleListHeight}px`;
    };
    const end = (event) => {
      handle.classList.remove('dragging');
      handle.releasePointerCapture?.(event.pointerId);
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
    };
    handle.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      startY = event.clientY;
      startHeight = $('rule-list').getBoundingClientRect().height;
      handle.classList.add('dragging');
      handle.setPointerCapture?.(event.pointerId);
      handle.addEventListener('pointermove', move);
      handle.addEventListener('pointerup', end);
      handle.addEventListener('pointercancel', end);
    });
  }

  // 叠加时：输入框只读、删不掉、也不能加新规则，卡片上写清楚为什么
  function applyStackedLock() {
    const locked = isStacked();
    $('rule-card').classList.toggle('is-stacked', locked);
    $('stack-note').hidden = !locked;
    $('stack-note').textContent = locked ? `正在叠加 ${stackedCount} 套预设，规则只能看。要改就先只用一套。` : '';
    for (const input of $('rule-list').querySelectorAll('yakit-input')) {
      input.toggleAttribute('readonly', locked);
    }
    for (const button of $('rule-list').querySelectorAll('yakit-button')) {
      button.toggleAttribute('disabled', locked);
    }
    for (const id of ['rule-add', 'ai-open']) {
      $(id).toggleAttribute('disabled', locked);
    }
    // 标签抽屉开着时跟着当前规则刷新
    if ($('tag-drawer').open) renderTagTree();
  }

  /* ---------- 卡片上的标签入口 ---------- */

  const canOpenTags = () => typeof service()?.scanTagTree === 'function';

  function renderTagEntry() {
    $('tag-open').hidden = !(ready() && canOpenTags() && chatInfo().status === 'ok');
  }

  /* ---------- 标签抽屉：识别楼层 + 嵌套结构 + 每个标签怎么处理 ---------- */

  // 三种处理方式：只要这段（保留组）、删掉整块（替换成空行）、只删标签（壳替换成空）
  const TAG_ACTIONS = [
    { value: '', label: '不处理' },
    { value: 'keep', label: '只要这段' },
    { value: 'delete', label: '删掉整块' },
    { value: 'strip', label: '只删标签' },
  ];

  let tagTree = [];                  // 识别到的嵌套结构
  let manualTags = [];               // 手动输入的，加上存过处理方式但这次没识别到的，排在最前面
  const typedTags = new Set();       // 这次手动输入的标签名
  const folded = new Set();          // 收起来的标签名
  let treeToken = 0;
  let scanning = false;

  const flattenTree = (nodes, list = []) => {
    for (const node of nodes) {
      list.push(node);
      flattenTree(node.children || [], list);
    }
    return list;
  };

  // 找这个标签名对应的规则：先找识别结果，没有就现算一份
  function nodeFor(name) {
    const found = [...manualTags, ...flattenTree(tagTree)].find((node) => node.name === name);
    if (found) return found;
    try {
      return service()?.tagRules?.(name) || null;
    } catch (error) {
      YaKitErrorLog.warn('生成标签规则失败', error);
      return null;
    }
  }

  // 一个标签按选择的处理方式，会写进哪些规则
  function rulesFor(node, action) {
    if (!node) return {};
    if (action === 'keep') return { keep: [node.innerRule] };
    // 删掉整块换成空行，正文不会首尾粘在一起
    if (action === 'delete') return { replace: [{ find: node.rule, to: '\n\n' }] };
    if (action === 'strip') return { replace: (node.shellRules || []).map((find) => ({ find, to: '' })) };
    return {};
  }

  const hasReplace = (rule) => state.replaceRules.some((item) => item.find === rule.find && item.to === rule.to);

  // 从当前规则反推这个标签现在是怎么处理的，规则被删掉或改掉就算不处理
  function actionInRules(node) {
    if (!node) return '';
    for (const { value: action } of TAG_ACTIONS) {
      if (!action) continue;
      const made = rulesFor(node, action);
      const keep = made.keep || [];
      const replace = made.replace || [];
      if (!keep.length && !replace.length) continue;
      if (keep.every((rule) => state.keepRules.includes(rule)) && replace.every(hasReplace)) return action;
    }
    return '';
  }

  // 记下来的标签里，规则还在的那些
  const currentTagPlan = () => state.tagPlan.filter((item) => actionInRules(nodeFor(item.name)) === item.action);

  // 选了就直接改规则：先撤掉这个标签生成过的规则，再按新的处理方式写进去
  function setTagAction(name, action) {
    if (isStacked()) return;
    const node = nodeFor(name);
    if (!node) return;
    for (const { value } of TAG_ACTIONS) {
      const made = rulesFor(node, value);
      if (made.keep) state.keepRules = state.keepRules.filter((rule) => !made.keep.includes(rule));
      if (made.replace) {
        state.replaceRules = state.replaceRules
          .filter((rule) => !made.replace.some((item) => item.find === rule.find && item.to === rule.to));
      }
    }
    const made = rulesFor(node, action);
    for (const rule of made.keep || []) {
      if (!state.keepRules.includes(rule)) state.keepRules.push(rule);
    }
    for (const rule of made.replace || []) {
      if (!hasReplace(rule)) state.replaceRules.push(rule);
    }
    state.tagPlan = state.tagPlan.filter((item) => item.name !== name);
    if (action) state.tagPlan.push({ name, action });
    save();
    renderRules();
    renderPreview();
  }

  function renderTagTree() {
    const list = $('tag-tree');
    const rows = [];
    const walk = (nodes, depth) => {
      for (const node of nodes) {
        rows.push(tagRow(node, depth));
        if (!folded.has(node.name)) walk(node.children || [], depth + 1);
      }
    };
    walk(manualTags, 0);
    walk(tagTree, 0);
    list.replaceChildren(...rows);
    renderTagNote();
    const planned = currentTagPlan().length;
    $('tag-plan-count').textContent = planned ? `已处理 ${planned} 种标签` : '';
    renderFirstFloor();
  }

  // 列表下面的小字：正在识别，或者一个标签都没有
  function renderTagNote() {
    const note = $('tag-tree-note');
    note.hidden = !scanning && $('tag-tree').childElementCount > 0;
    note.textContent = scanning ? '正在识别标签…' : '没有识别到标签。';
  }

  function setScanning(value) {
    scanning = value;
    $('tag-rescan').toggleAttribute('loading', value);
    renderTagNote();
  }

  // 首楼下拉：可选识别到和手动加的成对标签，当前值从首楼正文里读
  function renderFirstFloor() {
    const select = $('tag-first-floor');
    let current = '';
    try {
      current = service()?.getFirstFloorTag?.() || '';
    } catch (error) {
      YaKitErrorLog.warn('读取首楼标签失败', error);
    }
    const names = [...manualTags, ...flattenTree(tagTree)]
      .filter((node) => !node.label.endsWith('/>'))
      .map((node) => node.name);
    if (current && !names.includes(current)) names.unshift(current);
    const options = [{ value: '', label: '不加' }, ...[...new Set(names)].map((name) => ({ value: name, label: `<${name}>` }))];
    select.replaceChildren(...options.map(({ value, label }) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      return option;
    }));
    select.setAttribute('value', current);
  }

  // 存过处理方式、但这次识别范围里没有的标签（多半是别的聊天留下的）；这次手动输入的不算
  const missingTags = () => manualTags.filter((node) => !node.count && !typedTags.has(node.name));

  // 重新识别后清掉没识别到的标签，连同它们写进的规则一起撤掉
  function clearMissingTags() {
    if (isStacked()) return;
    const missing = missingTags();
    if (!missing.length) return;
    for (const node of missing) setTagAction(node.name, '');
    manualTags = manualTags.filter((node) => !missing.includes(node));
    renderTagTree();
    YaKitToast.show(`已清掉 ${missing.length} 个没识别到的标签`, 'success');
  }

  function tagRow(node, depth) {
    const row = document.createElement('div');
    row.className = 'tag-row';
    row.setAttribute('role', 'listitem');
    row.style.setProperty('--depth', String(depth));
    const hasChildren = (node.children || []).length > 0;

    if (hasChildren) {
      const fold = document.createElement('button');
      fold.type = 'button';
      fold.className = 'tag-row-fold';
      fold.setAttribute('aria-expanded', String(!folded.has(node.name)));
      fold.setAttribute('aria-label', `${folded.has(node.name) ? '展开' : '收起'} ${node.label} 里面的标签`);
      fold.addEventListener('mousedown', (event) => event.preventDefault());
      fold.addEventListener('click', () => {
        if (folded.has(node.name)) folded.delete(node.name);
        else folded.add(node.name);
        renderTagTree();
      });
      row.append(fold);
    } else {
      const space = document.createElement('span');
      space.className = 'tag-row-fold is-empty';
      row.append(space);
    }

    const name = document.createElement('span');
    name.className = 'tag-row-name';
    name.textContent = node.label;
    row.append(name);

    const meta = document.createElement('span');
    meta.className = 'tag-row-meta';
    meta.textContent = node.count
      ? `×${node.count}${node.floors > 1 ? ` · ${node.floors} 层` : ''}`
      : typedTags.has(node.name) ? '自己加的' : '这次没识别到';
    row.append(meta);

    const select = document.createElement('yakit-select');
    select.className = 'tag-row-action';
    select.setAttribute('size', 'sm');
    select.setAttribute('aria-label', `${node.label} 怎么处理`);
    select.innerHTML = TAG_ACTIONS.map((item) => `<option value="${item.value}">${item.label}</option>`).join('');
    select.setAttribute('value', actionInRules(node));
    select.toggleAttribute('disabled', isStacked());
    select.addEventListener('change', (event) => setTagAction(node.name, event.detail.value));
    row.append(select);
    return row;
  }

  // 识别成功返回 true；失败或被更新的识别取代返回 false
  async function loadTagTree() {
    if (!canOpenTags()) return false;
    const token = ++treeToken;
    let ok = true;
    setScanning(true);
    try {
      const result = await service().scanTagTree({ start: state.tagScan.start, end: state.tagScan.end });
      if (token !== treeToken) return false;
      tagTree = Array.isArray(result?.tags) ? result.tags : [];
      // 识别结果里已有的标签，从「自己加的」里去掉，避免重复两行
      const known = new Set(flattenTree(tagTree).map((node) => node.name));
      manualTags = manualTags.filter((node) => !known.has(node.name));
    } catch (error) {
      if (token !== treeToken) return false;
      YaKitErrorLog.warn('识别标签失败', error);
      tagTree = [];
      ok = false;
      YaKitToast.show('识别标签失败', 'danger');
    }
    setScanning(false);
    renderTagTree();
    return ok;
  }

  // 列出标签：记下来、这次没识别到的也要能看到和改；还没识别过就识别一次
  function fillTagList() {
    const known = new Set([...manualTags, ...flattenTree(tagTree)].map((node) => node.name));
    for (const { name } of state.tagPlan) {
      if (known.has(name)) continue;
      const node = nodeFor(name);
      if (node) {
        manualTags.push(node);
        known.add(name);
      }
    }
    renderTagTree();
    if (!tagTree.length) loadTagTree();
  }

  function openTagDrawer() {
    $('tag-from').value = state.tagScan.start;
    $('tag-to').value = state.tagScan.end;
    $('tag-drawer').show();
    fillTagList();
  }

  // 换了聊天：上一个聊天识别到的标签全部丢掉，正在跑的识别也作废；处理方式跟着规则走，不动
  function resetTags() {
    treeToken += 1;
    tagTree = [];
    manualTags = [];
    typedTags.clear();
    folded.clear();
    setScanning(false);
    if ($('tag-drawer').open) fillTagList();
  }

  $('tag-open').addEventListener('click', () => openTagDrawer());
  $('tag-rescan').addEventListener('click', () => {
    state.tagScan = { start: $('tag-from').value.trim(), end: $('tag-to').value.trim() };
    save();
    loadTagTree().then((ok) => { if (ok) clearMissingTags(); });
  });
  $('tag-manual-add').addEventListener('click', () => {
    const input = $('tag-manual');
    const node = nodeFor(input.value.trim());
    if (!node) {
      input.setAttribute('error', '这个标签名不能用');
      return;
    }
    input.removeAttribute('error');
    input.value = '';
    const known = [...manualTags, ...flattenTree(tagTree)].some((item) => item.name === node.name);
    if (known) {
      YaKitToast.show(`${node.label} 已经在列表里`, 'warning');
      return;
    }
    typedTags.add(node.name);
    manualTags.unshift(node);
    renderTagTree();
    $('tag-tree').firstElementChild.scrollIntoView({ block: 'nearest' });
  });
  $('tag-manual').addEventListener('input', () => $('tag-manual').removeAttribute('error'));
  $('tag-first-floor').addEventListener('change', async (event) => {
    const name = event.detail.value;
    try {
      await service().setFirstFloorTag(name);
      YaKitToast.show(name ? `开场白已包上 <${name}>` : '开场白已去掉标签', 'success');
    } catch (error) {
      YaKitErrorLog.warn('修改开场白标签失败', error);
      YaKitToast.show(error?.message || '修改开场白标签失败', 'danger');
    }
    // 首楼正文变了，重新识别一次让次数跟上
    loadTagTree();
    renderPreview();
  });
  $('tag-done').addEventListener('click', () => $('tag-drawer').close());

  $('rule-add').addEventListener('click', () => {
    groupRules().push(viewGroup === 'replace' ? { find: '', to: '' } : '');
    save();
    renderRules();
    const inputs = $('rule-list').querySelectorAll('yakit-input');
    inputs[inputs.length - 1]?.focus();
    $('rule-list').scrollTop = $('rule-list').scrollHeight;
  });

  // 切换只换正在编辑的那一组，三组规则都保留、都生效
  $('rule-mode').addEventListener('change', (event) => {
    viewGroup = event.detail.value;
    renderRules();
  });
  $('rule-collapse').addEventListener('toggle', (event) => {
    if (!event.detail.open) return;
    showFilledGroup();
    renderRules();
  });

  // 折叠行尾写总条数，分段选择器写各组条数，卡片副标题写清理了什么；写错的规则不算进「清理了什么」
  function renderRuleSummary() {
    const entries = Object.keys(GROUP_KEYS).flatMap((group) => groupRules(group).map((rule) => (
      group === 'replace' ? { group, source: rule?.find, to: rule?.to } : { group, source: rule }
    ))).filter(({ source }) => source?.trim());
    const invalid = entries.filter(({ source }) => !ruleIsValid(source)).length;

    for (const option of $('rule-mode').querySelectorAll('option')) {
      const count = entries.filter(({ group }) => group === option.value).length;
      const label = `${GROUP_LABELS[option.value]}${count ? ` ${count}` : ''}`;
      // 内容没变就不写：分段选择器一改选项就会重建，键盘焦点会丢
      if (option.textContent !== label) option.textContent = label;
    }
    $('rule-collapse').setAttribute('summary', entries.length
      ? `${entries.length} 条${invalid ? ` · ${invalid} 条无效` : ''}` : '没有');

    // 标签写进来的规则按标签算，剩下的才按条数算
    const tags = currentTagPlan();
    const made = tags.map(({ name, action }) => rulesFor(nodeFor(name), action));
    const byTag = ({ group, source, to }) => made.some(({ keep = [], replace = [] }) => (group === 'keep'
      ? keep.includes(source)
      : group === 'replace' && replace.some((rule) => rule.find === source && rule.to === to)));
    const others = entries.filter((entry) => !byTag(entry) && ruleIsValid(entry.source)).length;
    const parts = [];
    if (tags.length) parts.push(`已处理 ${tags.length} 种标签`);
    if (others) parts.push(tags.length ? `另有 ${others} 条规则` : `已启用 ${others} 条规则`);
    $('rule-card').setAttribute('subtitle', parts.join(' · ') || '还没有清理，导出原文。');
  }

  /* ---------- 导出设置抽屉 ---------- */

  // 预览副标题写当前导出设置，和默认不同的才多写一项；导出按钮带上格式
  function renderSummary() {
    const { floorCount } = chatInfo();
    const last = Math.max((floorCount || 0) - 1, 0);
    const parts = [
      `最近 ${PREVIEW_COUNT} 条`,
      state.allFloors ? '全部楼层' : `第 ${state.start || 0}–${state.end || last} 楼`,
    ];
    if (!anyType()) parts.push('没选消息类型');
    else if (!state.types.user) parts.push('只有 AI 回复');
    else if (!state.types.ai) parts.push('只有用户台词');
    if (state.includeHidden === false) parts.push('不含隐藏楼层');
    parts.push(FORMAT_LABELS[state.format]);
    $('preview-card').setAttribute('subtitle', parts.join(' · '));
    $('export-go').textContent = EXPORT_LABELS[state.format];
    $('floor-hint').textContent = floorCount ? `共 ${floorCount} 条，楼层 0–${last}` : '当前聊天没有消息';
  }

  function changed() {
    $('type-warning').hidden = anyType();
    syncComments();
    save();
    renderSummary();
    schedulePreview();
  }

  // 插画小说：只在 EPUB 时显示；业务还没接上这一项时不能点
  const illustratedReady = (() => {
    try {
      if (typeof service()?.loadSettings !== 'function') return false;
      const saved = service().loadSettings();
      return saved === null || Object.hasOwn(saved, 'illustrated');
    } catch {
      return false;
    }
  })();
  // 酒馆聊天文件自带说话人，不用加名字，换成说明小字
  function syncFormatOptions() {
    const jsonl = state.format === 'jsonl';
    $('opt-labels').hidden = jsonl;
    $('opt-jsonl-note').hidden = !jsonl;
  }

  function syncIllustrated() {
    const toggle = $('opt-illustrated');
    toggle.hidden = state.format !== 'epub';
    syncFormatOptions();
    syncEpubChapters();
    toggle.checked = Boolean(state.illustrated);
    toggle.toggleAttribute('disabled', !illustratedReady);
    toggle.setAttribute('description', illustratedReady ? '可导出柏宝绘、智绘姬和瑟瑟灵感状态栏的文生图' : '还没接入');
  }

  /* ---------- EPUB 章节 ---------- */

  // 章节设置存在业务的 EPUB 偏好里（YaKitChat.getEpubPreferences / saveEpubPreferences），页面不另存一份
  const CHAPTER_DEFAULTS = { floorsPerChapter: 2, chapterNames: [] };
  const chapterApi = () => parent.YaKitChat;
  let epubPrefs = structuredClone(CHAPTER_DEFAULTS);

  const chapterSize = () => {
    const value = Math.trunc(Number(epubPrefs.floorsPerChapter));
    return Number.isFinite(value) && value > 0 ? value : CHAPTER_DEFAULTS.floorsPerChapter;
  };

  const epubReady = (() => {
    const api = chapterApi();
    if (typeof api?.getEpubPreferences !== 'function' || typeof api?.saveEpubPreferences !== 'function') return false;
    try {
      const saved = api.getEpubPreferences() || {};
      epubPrefs = {
        floorsPerChapter: saved.floorsPerChapter,
        chapterNames: Array.isArray(saved.chapterNames) ? saved.chapterNames.map((name) => (typeof name === 'string' ? name : '')) : [],
      };
      return true;
    } catch (error) {
      YaKitErrorLog.warn('读取 EPUB 章节设置失败', error);
      return false;
    }
  })();

  function saveEpub(patch) {
    if (!epubReady) return;
    try {
      const saved = chapterApi().saveEpubPreferences(patch) || {};
      epubPrefs = {
        floorsPerChapter: saved.floorsPerChapter,
        chapterNames: Array.isArray(saved.chapterNames) ? saved.chapterNames.map((name) => (typeof name === 'string' ? name : '')) : [],
      };
    } catch (error) {
      YaKitErrorLog.warn('保存 EPUB 章节设置失败', error);
    }
  }

  // 默认章节标题「第一章、第二章……」：一百以内写中文，再多就写数字
  const CN_DIGITS = '零一二三四五六七八九';
  const cnTens = (value) => (value < 10
    ? CN_DIGITS[value]
    : `${CN_DIGITS[Math.floor(value / 10)]}十${value % 10 ? CN_DIGITS[value % 10] : ''}`);
  function cnNumber(value) {
    if (value < 10) return CN_DIGITS[value];
    if (value < 20) return value === 10 ? '十' : `十${CN_DIGITS[value % 10]}`; // 十一、十二，开头不说「一十」
    if (value < 100) return cnTens(value);
    if (value < 1000) {
      const rest = value % 100;
      const hundreds = `${CN_DIGITS[Math.floor(value / 100)]}百`;
      if (!rest) return hundreds;
      return `${hundreds}${rest < 10 ? `零${CN_DIGITS[rest]}` : cnTens(rest)}`;
    }
    return String(value);
  }
  const defaultChapterTitle = (number) => `第${cnNumber(number)}章`;

  // 只在 EPUB 时显示；每章消息数取已保存的偏好
  function syncEpubChapters() {
    const box = $('epub-chapters');
    box.hidden = state.format !== 'epub';
    if (box.hidden) return;
    $('opt-chapter-size').value = epubReady ? String(chapterSize()) : '';
    $('opt-chapter-size').toggleAttribute('disabled', !epubReady);
    renderChapterSummary();
  }

  // 章节标题输入框：只摆出预计的章数，填过的标题都留在偏好里，章数变多时自动回来
  function renderChapterNames(chapters) {
    const list = $('chapter-name-list');
    const names = epubPrefs.chapterNames || [];
    const filled = names.slice(0, chapters).filter((name) => String(name || '').trim() !== '').length;
    $('chapter-names').setAttribute('summary', filled ? `已填 ${filled} 个` : '默认标题');

    while (list.childElementCount > chapters) list.lastElementChild.remove();
    for (let index = list.childElementCount; index < chapters; index += 1) {
      const input = document.createElement('yakit-input');
      input.setAttribute('size', 'sm');
      input.setAttribute('placeholder', defaultChapterTitle(index + 1));
      input.setAttribute('aria-label', `第 ${index + 1} 章的标题`);
      input.dataset.index = String(index);
      input.addEventListener('input', () => {
        const next = [...(epubPrefs.chapterNames || [])];
        while (next.length <= index) next.push('');
        next[index] = input.value;
        saveEpub({ chapterNames: next });
        renderChapterNames(list.childElementCount);
      });
      list.append(input);
    }
    for (const input of list.children) {
      const saved = names[Number(input.dataset.index)] ?? '';
      if (input.value !== saved) input.value = saved;
    }
  }

  // 分章摘要：按筛选、清洗后还有正文的消息算，最后不足一章的也单独成章
  let chapterToken = 0;
  async function renderChapterSummary() {
    // 这一段只在抽屉里看得到，抽屉关着就不跑整段清洗，打开时再算
    if (state.format !== 'epub' || !$('export-drawer').open) return;
    const summary = $('chapter-summary');
    if (!epubReady) {
      summary.textContent = '章节设置还没接入';
      renderChapterNames(0);
      return;
    }
    const info = chatInfo();
    if (info.status !== 'ok' || !anyType()) {
      summary.textContent = '当前没有可导出的消息';
      renderChapterNames(0);
      return;
    }
    const token = ++chapterToken;
    let messages;
    try {
      messages = await service().previewMessages(structuredClone(state), Math.max(info.floorCount || 0, 0));
    } catch (error) {
      if (token !== chapterToken) return;
      summary.textContent = '分章统计失败';
      YaKitErrorLog.warn('统计分章消息数失败', error);
      return;
    }
    if (token !== chapterToken) return;
    const count = (messages || []).filter((message) => String(message?.text ?? '').trim() !== '').length;
    const chapters = count ? Math.ceil(count / chapterSize()) : 0;
    summary.textContent = count ? `共 ${count} 条消息，预计 ${chapters} 章` : '当前没有可导出的消息';
    renderChapterNames(chapters);
  }

  // HTML 注释：去掉时不用管；关掉开关才出现「只去掉注释符号」，当前导出范围里有注释才提醒
  let commentToken = 0;
  async function syncComments() {
    const strip = state.stripComments !== false;
    $('opt-comments').checked = strip;
    $('opt-comment-text').checked = Boolean(state.commentText);
    $('comment-keep').hidden = strip;
    const warning = $('comment-warning');
    if (strip || chatInfo().status !== 'ok') {
      warning.hidden = true;
      return;
    }
    const token = ++commentToken;
    let count = null;
    if (typeof service()?.countComments === 'function') {
      try {
        count = await service().countComments(structuredClone(state));
      } catch (error) {
        YaKitErrorLog.warn('统计 HTML 注释失败', error);
      }
      if (token !== commentToken) return;
      if (!(count > 0)) {
        warning.hidden = true;
        return;
      }
    }
    const where = count === null ? '有注释（统计处数还没接入）' : `有 ${count} 处注释`;
    $('comment-warning-text').textContent = state.commentText
      ? `${where}，里面的文字会变成正文。`
      : `${where}，酒馆里看不见，导出后会显示成 <!-- … -->。`;
    warning.hidden = false;
  }

  // 把 state 写回各个控件（初始化、换成另一份设置时用）
  function syncControls() {
    $('opt-all-floors').checked = state.allFloors;
    $('floor-range').hidden = state.allFloors;
    $('opt-start').value = state.start;
    $('opt-end').value = state.end;
    Object.keys(TYPE_LABELS).forEach((key) => { $(`opt-type-${key}`).checked = state.types[key]; });
    $('opt-include-hidden').checked = state.includeHidden !== false;
    $('opt-format').value = state.format;
    $('opt-labels').checked = state.labels === 'with';
    syncIllustrated();
    syncComments();
    $('opt-file-name').value = state.fileName;
    $('type-warning').hidden = anyType();
  }

  function bindSettings() {
    const all = $('opt-all-floors');
    all.addEventListener('change', (event) => {
      state.allFloors = event.detail.checked;
      $('floor-range').hidden = state.allFloors;
      changed();
    });

    // 输完离开输入框时整理数字：超出范围收回到有效楼层，起止填反就对调，看到的就是实际导出的范围
    const tidyRange = () => {
      const { floorCount } = chatInfo();
      const last = Math.max((floorCount || 0) - 1, 0);
      const clamp = (value) => (value === '' || !Number.isFinite(Number(value))
        ? value
        : String(Math.min(Math.max(Math.trunc(Number(value)), 0), last)));
      let start = clamp(state.start.trim());
      let end = clamp(state.end.trim());
      if (start !== '' && end !== '' && Number(start) > Number(end)) [start, end] = [end, start];
      if (start === state.start && end === state.end) return;
      state.start = start;
      state.end = end;
      $('opt-start').value = start;
      $('opt-end').value = end;
      changed();
    };
    ['opt-start', 'opt-end'].forEach((id) => $(id).addEventListener('change', tidyRange));

    [['opt-start', 'start'], ['opt-end', 'end']].forEach(([id, key]) => {
      const input = $(id);
      input.addEventListener('input', () => {
        state[key] = input.value;
        changed();
      });
    });

    Object.keys(TYPE_LABELS).forEach((key) => {
      const toggle = $(`opt-type-${key}`);
      toggle.addEventListener('change', (event) => {
        state.types[key] = event.detail.checked;
        changed();
      });
    });

    $('opt-include-hidden').addEventListener('change', (event) => {
      state.includeHidden = event.detail.checked;
      changed();
    });

    $('opt-format').addEventListener('change', (event) => {
      state.format = event.detail.value;
      syncIllustrated();
      changed();
    });
    $('opt-labels').addEventListener('change', (event) => {
      state.labels = event.detail.checked ? 'with' : 'plain';
      changed();
    });

    $('opt-illustrated').addEventListener('change', (event) => {
      state.illustrated = event.detail.checked;
      changed();
    });

    // 每章消息数只收正整数：边输边存，输完离开时把空的、零和小数收回上一个有效值
    const chapterInput = $('opt-chapter-size');
    chapterInput.addEventListener('input', () => {
      const value = Math.trunc(Number(chapterInput.value));
      if (!chapterInput.value.trim() || !Number.isFinite(value) || value < 1) return;
      saveEpub({ floorsPerChapter: value });
      renderChapterSummary();
    });
    chapterInput.addEventListener('change', () => {
      const tidy = String(chapterSize());
      if (chapterInput.value !== tidy) chapterInput.value = tidy;
      renderChapterSummary();
    });

    $('opt-comments').addEventListener('change', (event) => {
      state.stripComments = event.detail.checked;
      changed();
    });
    $('opt-comment-text').addEventListener('change', (event) => {
      state.commentText = event.detail.checked;
      changed();
    });

    $('opt-file-name').addEventListener('input', (event) => {
      state.fileName = event.currentTarget.value;
      save();
    });

    $('export-settings').addEventListener('click', () => $('export-drawer').show());
    $('export-drawer').addEventListener('open', renderChapterSummary);
    $('preview-drawer-floor').addEventListener('change', (event) => {
      const text = event.currentTarget.value.trim();
      const value = text === '' ? null : Math.trunc(Number(text));
      previewFloor = value === null || !Number.isFinite(value) ? null : Math.max(0, value);
      event.currentTarget.value = previewFloor === null ? '' : String(previewFloor);
      renderFullPreview();
    });
    $('preview-expand').addEventListener('click', () => {
      renderFullPreview();
      $('preview-drawer').show();
    });
    $('export-drawer-done').addEventListener('click', () => $('export-drawer').close());
  }

  // 新建流程在预设页，这里只发通知
  $('export-preset-create').addEventListener('click', () => window.dispatchEvent(new CustomEvent('yakit-preset-create')));

  /* ---------- 导出 ---------- */

  $('export-go').addEventListener('click', async () => {
    const button = $('export-go');
    if (!ready() || chatInfo().status !== 'ok' || !anyType()) return;
    button.setAttribute('loading', '');
    try {
      const result = await service().exportFile(structuredClone(state));
      YaKitToast.show(Number.isFinite(result?.count) ? `已导出 ${result.count} 条消息` : '已导出', 'success');
    } catch (error) {
      if (error?.message === '无内容') YaKitToast.show('没有可导出的内容', 'warning');
      else YaKitToast.show(error?.message || '导出失败', 'danger');
    } finally {
      button.removeAttribute('loading');
    }
  });

  /* ---------- 酒馆里聊天有变化时刷新 ---------- */

  function watchChat() {
    if (!ready() || typeof service().onChatChanged !== 'function') return;
    let { chatId } = chatInfo();
    const unsubscribe = service().onChatChanged(() => {
      // 同一个聊天来了新消息也会走到这里，只有换了聊天才清空标签
      const current = chatInfo().chatId;
      if (current !== chatId) {
        chatId = current;
        resetTags();
      }
      renderSummary();
      schedulePreview();
      renderTagEntry();
      syncComments();
    });
    if (typeof unsubscribe === 'function') window.addEventListener('pagehide', unsubscribe);
  }

  window.YaKitExportPage = {
    getState: () => structuredClone(state),
    replaceState(next = {}) {
      Object.assign(state, structuredClone(defaults), next, { types: { ...defaults.types, ...next.types } });
      for (const key of ['rules', 'keepRules', 'replaceRules']) if (!Array.isArray(state[key])) state[key] = [];
      showFilledGroup();
      syncControls();
      renderRules();
      renderSummary();
      renderPreview();
      renderChapterSummary();
      notifyChange();
    },
    addRules(rules = [], group = viewGroup) {
      const list = groupRules(group === 'keep' ? 'keep' : 'delete');
      const fresh = [...new Set(rules)].filter((rule) => rule && !list.includes(rule));
      if (!fresh.length) return 0;
      list.push(...fresh);
      save();
      renderRules();
      renderPreview();
      return fresh.length;
    },
    setStacked(count = 0) {
      stackedCount = Number(count) || 0;
      $('export-preset-create').hidden = stackedCount > 0;
      applyStackedLock();
    },
    getChatStatus: () => chatInfo().status,
  };

  bindSettings();
  showFilledGroup();
  syncControls();
  renderRules();
  renderSummary();
  renderPreview();
  renderChapterSummary();
  renderTagEntry();
  watchChat();
})();
