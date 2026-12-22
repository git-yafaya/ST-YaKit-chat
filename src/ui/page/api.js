/**
 * 设置页里的 AI 部分：API 配置 + 助手 + 提示词 + 请求参数（只管界面，数据、校验和连接都交给业务层）
 *
 * ───────── 界面需要的业务接口（YaKitChat，界面通过 parent.YaKitChat 调用）─────────
 *
 * 函数都可以返回 Promise；失败时 reject Error，message 是给用户看的中文原因，界面直接显示。
 *
 * profile 的形状：{ id, name, url, key, model, provider: 'auto' | 'openai' | 'local' }（新建时没有 id）
 *
 *  1. apiUI.listProfiles() → [{ id, name, url, model, provider, resolvedProvider: 'openai' | 'local' }]（不含密钥）
 *  2. apiUI.getProfile(id) → profile
 *  3. apiUI.getActiveProfileId() → id | null           默认的那个配置；null 表示用主 API（跟随ST）
 *  4. apiUI.activateProfile(id | null)
 *  5. apiUI.checkProfile(draft) → { errors: { name?, url?, model? }, warnings: { url?, key? } }   值是中文提示
 *  6. apiUI.saveProfile(draft) → 保存后的 profile      没有 id 新建，有 id 更新；有错误时 reject
 *  7. apiUI.duplicateProfile(id) → 新 profile          名字为「原名 副本」
 *  8. apiUI.removeProfile(id)                          删掉默认的配置时回到主 API
 *  9. apiUI.testConnection(draft) → { message }        用抽屉里填写的内容试连，失败 reject 中文原因
 * 10. apiUI.fetchModels(draft) → string[]
 *
 * 提示词：破限词（jailbreak）、润色（polish）、AI 辅助（regex）三类，每类是一个提示词库，
 *   各自可以存好几条、选一条在用；每类有一条内置的默认提示词，可以改、可以「恢复默认」，但不能删。
 *   prompt 的形状：{ id, name, target: 'system' | 'user', text, builtin: boolean }
 *
 * 11. apiUI.listPrompts(kind) → [prompt]，按加入顺序
 * 12. apiUI.getActivePromptId(kind) → id | null；apiUI.activatePrompt(kind, id) → id
 * 13. apiUI.checkPrompt(kind, draft) → { errors: { name?, text? } }   draft 为 { id?, name, text }
 * 14. apiUI.savePrompt(kind, draft) → 保存后的 prompt（不带 id 就是新建）
 * 15. apiUI.duplicatePrompt(kind, id) → 复制出来的 prompt；apiUI.removePrompt(kind, id) → true（内置那条 reject）
 * 16. apiUI.listCorePrompts() → [{ id: kind, defaultText, … }]    界面只用每一类的 defaultText
 *      这些函数没全提供时不显示「提示词」这一项
 *
 * 助手（kind 为 'polish' 润色 | 'regex' AI 辅助）
 *
 *   assistant 的形状：{ profile, jailbreak, rules, sampling }
 *     profile：'follow' 用默认的配置 / 'main' 主 API / 具体配置 id
 *     jailbreak：'follow' 用默认的破限词 / 'none' 不使用 / 具体 id
 *     rules：'follow' 用提示词列表里选的那条 / 具体 id（以前单独指定过的，界面不再提供入口，在提示词列表里换一条就回到 'follow'）
 *     sampling：{ temperature, topP, topK, frequencyPenalty, presencePenalty }，每项是数字或 null（null = 不设置，请求里不带）
 *
 * 17. apiUI.getAssistant(kind) → assistant
 * 18. apiUI.setAssistant(kind, patch) → 保存后的 assistant   patch 只写要改的项，sampling 可以只写某几个参数；
 *      数值不合法时 reject，界面把原因显示在对应输入框下方
 * 19. apiUI.resetAssistant(kind) → 全部恢复默认后的 assistant；界面只用它拿默认参数，其他选择会写回去
 *      前两个函数都提供时才显示「助手」
 *
 * 请求参数（所有 AI 请求共用）
 *
 * 20. apiUI.getRequestSettings() → { timeoutSeconds, retries, maxTokens }     retries 为 0–3
 * 21. apiUI.setRequestSettings(patch) → 保存后的完整对象；值不合法时 reject 中文原因
 *      两个函数都提供时才显示「请求参数」
 *
 * 没提供 apiUI 时，显示「API 配置还没接入」。
 * 监听 window 事件 yakit-restore（从备份恢复完成，preset.js 发出）重新读取。
 */
(() => {
  const $ = (id) => document.getElementById(id);
  const service = () => parent.YaKitChat?.apiUI;

  const ROW_ACTIONS = [
    { action: 'edit', label: '编辑', icon: '../icons/edit.svg' },
    { action: 'duplicate', label: '复制', icon: '../icons/copy.svg' },
    { action: 'delete', label: '删除', icon: '../icons/trash.svg' },
  ];
  const ASSISTANT_NAMES = { regex: 'AI 辅助', polish: '润色' };
  let profiles = [];
  let activeProfileId = null;
  let busy = false;

  const showError = (error, fallback) => YaKitToast.show(error?.message || fallback, 'danger');

  // 同一时间只做一件事；按钮显示加载中
  async function run(button, task) {
    if (busy) return;
    busy = true;
    button?.setAttribute('loading', '');
    try {
      await task();
    } finally {
      busy = false;
      button?.removeAttribute('loading');
    }
  }

  /* ---------- API 配置列表 ---------- */

  const providerText = (profile) => (profile.provider === 'auto'
    ? `自动判断为 ${profile.resolvedProvider || 'openai'}`
    : profile.provider);

  async function loadProfiles() {
    const api = service();
    if (!api) return renderProfiles();
    try {
      const [list, id] = await Promise.all([api.listProfiles(), api.getActiveProfileId()]);
      profiles = Array.isArray(list) ? list : [];
      activeProfileId = profiles.some((profile) => profile.id === id) ? id : null;
    } catch (error) {
      YaKitErrorLog.warn('读取 API 配置失败', error);
      profiles = [];
      activeProfileId = null;
    }
    renderProfiles();
  }

  // 改过配置或提示词后全部重读：助手里的「默认（…）」要跟着变
  async function refresh() {
    await Promise.all([loadProfiles(), loadPrompts()]);
    await loadAssistants();
  }

  function renderProfiles() {
    const available = Boolean(service());
    $('api-actions').hidden = !available;
    $('api-unavailable').hidden = available;
    const active = profiles.find((profile) => profile.id === activeProfileId);
    $('api-entry-profiles').setAttribute('summary', available ? (active?.name || '主 API（跟随ST）') : '还没接入');
    if (!available) {
      $('api-list').replaceChildren();
      return;
    }

    const mainRow = YaKitChoice.row({
      name: '主 API（跟随ST）',
      summary: '使用酒馆当前选好的连接',
      active: activeProfileId === null,
      onPick: () => activateProfile(null),
    });
    const rows = profiles.map((profile) => YaKitChoice.row({
      name: profile.name,
      summary: [profile.model, providerText(profile)].filter(Boolean).join(' · '),
      active: profile.id === activeProfileId,
      onPick: () => activateProfile(profile.id),
      actions: ROW_ACTIONS,
      onAction: (action) => onProfileAction(profile, action),
    }));
    [mainRow, ...rows].forEach((row) => {
      if (row.classList.contains('is-active')) row.tools.innerHTML = '<span class="choice-state">默认</span>';
    });
    $('api-list').replaceChildren(mainRow, ...rows);
  }

  async function activateProfile(id) {
    await run(null, async () => {
      try {
        await service().activateProfile(id);
        const profile = profiles.find((item) => item.id === id);
        YaKitToast.show(`已把「${profile ? profile.name : '主 API'}」设为默认`, 'success');
      } catch (error) {
        showError(error, '设置默认配置失败');
      }
    });
    await refresh();
  }

  async function onProfileAction(profile, action) {
    if (busy) return;
    if (action === 'edit') {
      try {
        openProfileDrawer(await service().getProfile(profile.id));
      } catch (error) {
        showError(error, '读取 API 配置失败');
      }
      return;
    }
    if (action === 'duplicate') {
      await run(null, async () => {
        try {
          const copy = await service().duplicateProfile(profile.id);
          YaKitToast.show(`已复制为「${copy?.name || `${profile.name} 副本`}」`, 'success');
        } catch (error) {
          showError(error, '复制 API 配置失败');
        }
      });
    }
    if (action === 'delete') {
      const ok = await YaKitModal.confirm({
        title: '删除 API 配置？',
        message: profile.id === activeProfileId
          ? `「${profile.name}」是默认配置，删除后改用主 API。删除后不能找回。`
          : `删除「${profile.name}」后不能找回。`,
        confirmText: '删除',
      });
      if (!ok) return;
      await run(null, async () => {
        try {
          await service().removeProfile(profile.id);
          YaKitToast.show(`已删除「${profile.name}」`, 'success');
        } catch (error) {
          showError(error, '删除 API 配置失败');
        }
      });
    }
    await refresh();
  }

  /* ---------- API 配置抽屉 ---------- */

  const PROFILE_FIELDS = { name: 'api-name', url: 'api-url', key: 'api-key', model: 'api-model' };
  let editingId = null;
  let touched = new Set();
  let submitted = false;

  function profileDraft() {
    const draft = {
      name: $('api-name').value,
      url: $('api-url').value,
      key: $('api-key').value,
      model: $('api-model').value,
      provider: $('api-provider').value,
    };
    if (editingId) draft.id = editingId;
    return draft;
  }

  function hideTestResult() {
    $('api-test-error').hidden = true;
    $('api-test-ok').hidden = true;
  }

  // 获取模型、测试连接要等酒馆去查，可能要几秒到半分钟：
  // 等待期间不锁住抽屉里其他操作；改了地址、密钥、类型或关掉抽屉后，旧结果作废，按钮立刻恢复
  let connectionToken = 0;
  function resetConnection() {
    connectionToken += 1;
    $('api-fetch-models').removeAttribute('loading');
    $('api-test').removeAttribute('loading');
    hideTestResult();
  }
  $('api-drawer').addEventListener('close', resetConnection);

  function openProfileDrawer(profile = null) {
    editingId = profile?.id ?? null;
    touched = new Set();
    submitted = false;
    $('api-drawer').setAttribute('title', profile ? '编辑配置' : '新建配置');
    Object.entries(PROFILE_FIELDS).forEach(([key, id]) => {
      $(id).value = profile?.[key] ?? '';
      $(id).removeAttribute('error');
      $(id).removeAttribute('warning');
    });
    $('api-provider').value = profile?.provider || 'auto';
    $('api-model-select').hidden = true;
    $('api-model-select').replaceChildren();
    resetConnection();
    $('api-drawer').show();
  }

  // 校验：出错阻止保存、提醒不阻止；只给动过的输入框（或点过保存后全部）显示
  let checkToken = 0;
  async function checkProfileDraft() {
    const token = ++checkToken;
    let result;
    try {
      result = await service().checkProfile(profileDraft());
    } catch (error) {
      YaKitErrorLog.warn('校验 API 配置失败', error);
      return { errors: {}, warnings: {} };
    }
    if (token !== checkToken) return null;
    const errors = result?.errors || {};
    const warnings = result?.warnings || {};
    Object.entries(PROFILE_FIELDS).forEach(([key, id]) => {
      const show = submitted || touched.has(key);
      const input = $(id);
      if (show && errors[key]) input.setAttribute('error', errors[key]);
      else input.removeAttribute('error');
      if (show && warnings[key]) input.setAttribute('warning', warnings[key]);
      else input.removeAttribute('warning');
    });
    return { errors, warnings };
  }

  let checkTimer = null;
  const scheduleCheck = () => {
    clearTimeout(checkTimer);
    checkTimer = setTimeout(checkProfileDraft, 200);
  };

  const CONNECTION_FIELDS = ['url', 'key'];
  Object.entries(PROFILE_FIELDS).forEach(([key, id]) => {
    $(id).addEventListener('input', () => {
      touched.add(key);
      if (CONNECTION_FIELDS.includes(key)) resetConnection();
      scheduleCheck();
    });
  });
  $('api-provider').addEventListener('change', () => {
    touched.add('key');
    resetConnection();
    scheduleCheck();
  });

  $('api-fetch-models').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    if (button.hasAttribute('loading')) return;
    const token = connectionToken;
    button.setAttribute('loading', '');
    try {
      const models = await service().fetchModels(profileDraft());
      if (token !== connectionToken) return;
      const list = Array.isArray(models) ? models : [];
      const select = $('api-model-select');
      select.replaceChildren(...list.map((model) => new Option(model, model)));
      select.value = list.includes($('api-model').value) ? $('api-model').value : '';
      select.hidden = list.length === 0;
      if (list.length) YaKitToast.show(`获取到 ${list.length} 个模型`, 'success');
      else YaKitToast.show('没有获取到模型', 'warning');
    } catch (error) {
      if (token === connectionToken) showError(error, '获取模型失败');
    } finally {
      if (token === connectionToken) button.removeAttribute('loading');
    }
  });

  $('api-model-select').addEventListener('change', (event) => {
    $('api-model').value = event.detail.value;
    touched.add('model');
    scheduleCheck();
  });

  $('api-test').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    if (button.hasAttribute('loading')) return;
    hideTestResult();
    const token = connectionToken;
    button.setAttribute('loading', '');
    try {
      const result = await service().testConnection(profileDraft());
      if (token !== connectionToken) return;
      $('api-test-ok').querySelector('span').textContent = result?.message || '连接成功';
      $('api-test-ok').hidden = false;
    } catch (error) {
      if (token !== connectionToken) return;
      $('api-test-error').querySelector('span').textContent = error?.message || '连接失败';
      YaKitErrorLog.add({ message: error?.message || '连接失败', detail: error });
      $('api-test-error').hidden = false;
    } finally {
      if (token === connectionToken) button.removeAttribute('loading');
    }
  });

  $('api-drawer-cancel').addEventListener('click', () => $('api-drawer').close());
  $('api-drawer-save').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    submitted = true;
    const result = await checkProfileDraft();
    const firstError = Object.keys(PROFILE_FIELDS).find((key) => result?.errors?.[key]);
    if (firstError) {
      $(PROFILE_FIELDS[firstError]).focus();
      return;
    }
    await run(button, async () => {
      try {
        const isNew = !editingId;
        const saved = await service().saveProfile(profileDraft());
        $('api-drawer').close();
        if (isNew) await service().activateProfile(saved.id);
        YaKitToast.show(isNew ? '已保存并设为默认' : `已保存「${saved.name}」`, 'success');
      } catch (error) {
        showError(error, '保存 API 配置失败');
      }
    });
    await refresh();
  });

  $('api-create').addEventListener('click', () => openProfileDrawer());

  /* ---------- 提示词：破限词 / 润色 / AI 辅助，每类一个库 ---------- */

  const PROMPT_NAMES = { jailbreak: '破限词', polish: '润色提示词', regex: 'AI 辅助提示词' };
  const PROMPT_API = ['listPrompts', 'getActivePromptId', 'activatePrompt', 'savePrompt', 'removePrompt', 'listCorePrompts'];
  const hasPrompts = () => PROMPT_API.every((name) => typeof service()?.[name] === 'function') && hasAssistants();

  let promptKind = 'jailbreak';
  let promptLibs = {};       // 每一类：{ items, libraryId 库里选中的, activeId 实际生效的 }
  let promptDefaults = {};   // 每一类的默认正文，用于「恢复默认」

  const promptSummary = (prompt) => {
    const text = String(prompt.text || '').replace(/\s+/g, ' ').trim();
    return text || (prompt.target === 'system' ? '空着，不发送' : '还没写正文');
  };

  async function readPromptLib(kind) {
    const api = service();
    const [items, libraryId, assistant] = await Promise.all([
      api.listPrompts(kind),
      api.getActivePromptId(kind),
      kind === 'jailbreak' ? null : api.getAssistant(kind),
    ]);
    // 以前给助手单独指定过一条的，生效的是指定的那条
    const wanted = assistant && assistant.rules !== 'follow' ? assistant.rules : libraryId;
    const active = items.find((item) => item.id === wanted)
      ?? (assistant ? items.find((item) => item.builtin) : null);
    return { items, libraryId, activeId: active?.id ?? null };
  }

  async function loadPrompts() {
    $('api-entry-prompts').hidden = !hasPrompts();
    if (!hasPrompts()) return;
    try {
      const kinds = Object.keys(PROMPT_NAMES);
      const [core, ...libs] = await Promise.all([service().listCorePrompts(), ...kinds.map(readPromptLib)]);
      promptLibs = Object.fromEntries(kinds.map((kind, index) => [kind, libs[index]]));
      promptDefaults = Object.fromEntries(core.map((item) => [item.id, item.defaultText]));
    } catch (error) {
      YaKitErrorLog.warn('读取提示词失败', error);
      promptLibs = {};
    }
    renderPrompts();
  }

  function renderPrompts() {
    const { items = [], activeId } = promptLibs[promptKind] || {};
    $('prompt-list').replaceChildren(...items.map((prompt) => {
      const row = YaKitChoice.row({
        name: prompt.name,
        summary: promptSummary(prompt),
        active: prompt.id === activeId,
        onPick: () => usePrompt(prompt),
        // 内置那条是每一类的底子，不能删
        actions: prompt.builtin ? ROW_ACTIONS.filter(({ action }) => action !== 'delete') : ROW_ACTIONS,
        onAction: (action) => onPromptAction(prompt, action),
      });
      if (prompt.id === activeId) {
        row.tools.innerHTML = `<span class="choice-state">${promptKind === 'jailbreak' ? '默认' : '使用中'}</span>`;
      }
      return row;
    }));
    // 行尾写三类里有几类用的不是自带的那条原文
    const custom = Object.entries(promptLibs).filter(([kind, lib]) => {
      const active = lib.items.find((item) => item.id === lib.activeId);
      return active && (!active.builtin || active.text !== promptDefaults[kind]);
    }).length;
    $('api-entry-prompts').setAttribute('summary', custom ? `自定义 ${custom} 类` : '默认');
  }

  // 选中一条并保证立刻生效：助手以前单独指定过别的提示词时，改回跟着列表走
  async function applyPrompt(kind, id) {
    await service().activatePrompt(kind, id);
    if (kind !== 'jailbreak') await service().setAssistant(kind, { rules: 'follow' });
  }

  async function usePrompt(prompt) {
    if (busy) return;
    await run(null, async () => {
      try {
        await applyPrompt(promptKind, prompt.id);
        YaKitToast.show(promptKind === 'jailbreak' ? `已把「${prompt.name}」设为默认` : `已换成「${prompt.name}」`, 'success');
      } catch (error) {
        showError(error, '切换提示词失败');
      }
    });
    await refresh();
  }

  // 删掉生效的那条之后会用哪条：单独指定的退回库里选中的，库里选中的退回内置那条；破限词没有退路，就是不使用
  function nextPromptText(prompt) {
    const { items, libraryId } = promptLibs[promptKind];
    const next = items.find((item) => item.id === libraryId && item.id !== prompt.id)
      ?? (promptKind === 'jailbreak' ? null : items.find((item) => item.builtin));
    return next ? `删除后换成「${next.name}」` : '删除后默认不使用破限词';
  }

  async function onPromptAction(prompt, action) {
    if (action === 'edit') return openPromptDrawer(prompt);
    if (action === 'duplicate') {
      await run(null, async () => {
        try {
          await service().duplicatePrompt(promptKind, prompt.id);
        } catch (error) {
          showError(error, '复制提示词失败');
        }
      });
      return refresh();
    }
    const ok = await YaKitModal.confirm({
      title: '删除提示词？',
      message: prompt.id === promptLibs[promptKind].activeId
        ? `「${prompt.name}」正在使用，${nextPromptText(prompt)}。删除后不能找回。`
        : `删除「${prompt.name}」后不能找回。`,
      confirmText: '删除',
    });
    if (!ok) return;
    await run(null, async () => {
      try {
        await service().removePrompt(promptKind, prompt.id);
        YaKitToast.show('已删除', 'success');
      } catch (error) {
        showError(error, '删除提示词失败');
      }
    });
    return refresh();
  }

  $('prompt-kind').addEventListener('change', (event) => {
    promptKind = event.detail.value;
    renderPrompts();
  });
  $('prompt-create').addEventListener('click', () => openPromptDrawer(null));

  /* ---------- 提示词抽屉：新建和编辑同一个 ---------- */

  let editingPrompt = null;

  function openPromptDrawer(prompt) {
    if (busy) return;
    editingPrompt = prompt;
    $('prompt-drawer').setAttribute('title', `${prompt ? '编辑' : '新建'}${PROMPT_NAMES[promptKind]}`);
    $('prompt-target-note').textContent = promptKind === 'jailbreak'
      ? '放在最前面发给 AI，正文空着就不发。'
      : '只写要求就行，原文和回复格式会自动加在后面。';
    $('prompt-name').value = prompt?.name ?? '';
    $('prompt-name').removeAttribute('error');
    $('prompt-text').value = prompt?.text ?? '';
    $('prompt-text').removeAttribute('error');
    // 只有每类内置的那条才谈得上「恢复默认」
    $('prompt-drawer-reset').hidden = !prompt?.builtin;
    syncResetButton();
    $('prompt-drawer').show();
    // 新建时光标落在名称上；编辑时不自动聚焦，免得一打开就滚到正文中间
    if (!prompt) $('prompt-name').focus();
  }

  // 「恢复默认」：输入框里的内容和默认正文一样时不能点，边输入边判断
  function syncResetButton() {
    if (!editingPrompt?.builtin) return;
    const fallback = promptDefaults[promptKind];
    $('prompt-drawer-reset').toggleAttribute('disabled', typeof fallback !== 'string' || $('prompt-text').value === fallback);
  }

  $('prompt-text').addEventListener('input', () => {
    $('prompt-text').removeAttribute('error');
    syncResetButton();
  });
  $('prompt-name').addEventListener('input', () => $('prompt-name').removeAttribute('error'));
  $('prompt-drawer-cancel').addEventListener('click', () => $('prompt-drawer').close());

  $('prompt-drawer-save').addEventListener('click', async (event) => {
    const draft = { id: editingPrompt?.id, name: $('prompt-name').value, text: $('prompt-text').value };
    await run(event.currentTarget, async () => {
      try {
        const { errors } = await service().checkPrompt(promptKind, draft);
        if (errors?.name) $('prompt-name').setAttribute('error', errors.name);
        if (errors?.text) $('prompt-text').setAttribute('error', errors.text);
        if (errors?.name || errors?.text) return;
        const saved = await service().savePrompt(promptKind, draft);
        // 新建的直接用起来，省一步
        if (!editingPrompt) await applyPrompt(promptKind, saved.id);
        $('prompt-drawer').close();
        YaKitToast.show(editingPrompt ? '已保存' : (promptKind === 'jailbreak' ? '已保存并设为默认' : '已保存并启用'), 'success');
      } catch (error) {
        $('prompt-text').setAttribute('error', error?.message || '保存提示词失败');
      }
    });
    await refresh();
  });

  $('prompt-drawer-reset').addEventListener('click', async () => {
    const fallback = promptDefaults[promptKind];
    if (typeof fallback !== 'string') return;
    const ok = await YaKitModal.confirm({
      title: '恢复默认正文？',
      message: '正文会换回纪实自带的内容，保存后不能找回。',
      confirmText: '恢复默认',
    });
    if (!ok) return;
    $('prompt-text').value = fallback;
    $('prompt-text').removeAttribute('error');
    syncResetButton();
  });

  /* ---------- 助手：润色和 AI 辅助共用一份控件，看哪个就填哪个的值 ---------- */

  const hasAssistants = () => ['getAssistant', 'setAssistant'].every((name) => typeof service()?.[name] === 'function');
  const samplingInputs = [...document.querySelectorAll('#assistant-sampling yakit-input')];
  let assistantKind = 'polish';
  let assistantToken = 0;

  function fillSelect(select, options, value) {
    select.replaceChildren(...options.map(([optionValue, label]) => new Option(label, optionValue)));
    // 找不到的 id（比如刚被删掉）按默认显示
    select.value = options.some(([optionValue]) => optionValue === value) ? value : 'follow';
  }

  // 用到配置和提示词的名字，要在 loadProfiles、loadPrompts 之后调用
  async function loadAssistants() {
    $('api-entry-assistants').hidden = !hasAssistants();
    if (!hasAssistants()) return;
    const token = ++assistantToken;
    let assistants;
    try {
      const [polish, regex] = await Promise.all([service().getAssistant('polish'), service().getAssistant('regex')]);
      assistants = { polish, regex };
    } catch (error) {
      YaKitErrorLog.warn('读取助手配置失败', error);
      return;
    }
    if (token !== assistantToken) return;
    const untouched = Object.values(assistants).every((item) => item.profile === 'follow' && item.jailbreak === 'follow');
    $('api-entry-assistants').setAttribute('summary', untouched ? '默认' : '已单独设置');

    const { profile, jailbreak, sampling } = assistants[assistantKind];
    const defaultProfile = profiles.find((item) => item.id === activeProfileId)?.name || '主 API';
    fillSelect($('assistant-profile'), [
      ['follow', `默认（${defaultProfile}）`],
      ['main', '主 API（跟随ST）'],
      ...profiles.map((item) => [item.id, item.name]),
    ], profile);

    const { items = [], libraryId } = promptLibs.jailbreak || {};
    const defaultJailbreak = items.find((item) => item.id === libraryId)?.name || '不使用';
    fillSelect($('assistant-jailbreak'), [
      ['follow', `默认（${defaultJailbreak}）`],
      ['none', '不使用'],
      ...items.map((item) => [item.id, item.name]),
    ], jailbreak);

    // 空着就是不设置；正在输入的框不覆盖
    samplingInputs.forEach((input) => {
      if (input.matches(':focus-within')) return;
      input.value = String(sampling?.[input.dataset.param] ?? '');
    });
  }

  $('assistant-kind').addEventListener('change', (event) => {
    assistantKind = event.detail.value;
    samplingInputs.forEach((input) => input.removeAttribute('error'));
    loadAssistants();
  });

  // 采样参数：输完离开输入框保存，清空就是不设置
  samplingInputs.forEach((input) => {
    input.addEventListener('input', () => input.removeAttribute('error'));
    input.addEventListener('change', async () => {
      const kind = assistantKind;
      const text = input.value.trim();
      const value = text === '' ? null : Number(text);
      if (value !== null && !Number.isFinite(value)) {
        input.setAttribute('error', '请填写数字');
        return;
      }
      try {
        await service().setAssistant(kind, { sampling: { [input.dataset.param]: value } });
        input.removeAttribute('error');
        YaKitToast.show(`已保存「${ASSISTANT_NAMES[kind]}」的设置`, 'success');
      } catch (error) {
        // 保存途中切到了另一个助手，输入框里已经是别人的值，改用提示消息
        if (kind === assistantKind) input.setAttribute('error', error?.message || '保存失败');
        else showError(error, '保存失败');
      }
    });
  });

  [$('assistant-profile'), $('assistant-jailbreak')].forEach((select) => {
    select.addEventListener('change', async (event) => {
      const kind = assistantKind;
      try {
        await service().setAssistant(kind, { [select.dataset.field]: event.detail.value });
        YaKitToast.show(`已保存「${ASSISTANT_NAMES[kind]}」的设置`, 'success');
      } catch (error) {
        showError(error, '保存助手失败');
      }
      loadAssistants();
    });
  });

  // 只重置「高级」里的参数：接口、破限词和提示词的选择原样写回，免得用户没察觉就被换掉
  $('assistant-reset').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    const kind = assistantKind;
    button.setAttribute('loading', '');
    try {
      const { profile, jailbreak, rules } = await service().getAssistant(kind);
      await service().resetAssistant(kind);
      await service().setAssistant(kind, { profile, jailbreak, rules });
      samplingInputs.forEach((input) => input.removeAttribute('error'));
      YaKitToast.show(`「${ASSISTANT_NAMES[kind]}」的参数已恢复默认`, 'success');
    } catch (error) {
      showError(error, '重置参数失败');
    } finally {
      button.removeAttribute('loading');
    }
    loadAssistants();
  });

  /* ---------- 请求参数：超时时间、自动重试次数、最大输出 ---------- */

  const hasRequestSettings = () => ['getRequestSettings', 'setRequestSettings'].every((name) => typeof service()?.[name] === 'function');
  // 数字输入框：字段 → 输入框 id；saved 记着已保存的值，没改动就不保存
  const numberFields = { timeoutSeconds: 'request-timeout', maxTokens: 'request-max-tokens' };
  const saved = {};

  function renderRequestSummary() {
    const retries = Number($('request-retries').value);
    $('api-entry-request').setAttribute('summary',
      `${$('request-timeout').value || 360} 秒 · ${retries ? `重试 ${retries} 次` : '不重试'}`);
  }

  async function loadRequestSettings() {
    $('api-entry-request').hidden = !hasRequestSettings();
    if (!hasRequestSettings()) return;
    try {
      const settings = await service().getRequestSettings();
      for (const [field, id] of Object.entries(numberFields)) {
        saved[field] = String(settings?.[field] ?? '');
        $(id).value = saved[field];
        $(id).removeAttribute('error');
      }
      $('request-retries').value = String(settings?.retries ?? 1);
    } catch (error) {
      YaKitErrorLog.warn('读取请求参数失败', error);
    }
    renderRequestSummary();
  }

  async function saveRequestSettings(patch, { input } = {}) {
    try {
      const result = await service().setRequestSettings(patch);
      input?.removeAttribute('error');
      YaKitToast.show('已保存请求参数', 'success');
      for (const [field, id] of Object.entries(numberFields)) {
        if (result?.[field] === undefined) continue;
        saved[field] = String(result[field]);
        $(id).value = saved[field];
      }
      renderRequestSummary();
    } catch (error) {
      // 数字填错时在输入框下面提示，不弹提示消息
      if (input) input.setAttribute('error', error?.message || '保存请求参数失败');
      else showError(error, '保存请求参数失败');
    }
  }

  // 数字项：输完离开输入框（或按回车）时保存；没改动不保存
  for (const [field, id] of Object.entries(numberFields)) {
    $(id).addEventListener('change', () => {
      const input = $(id);
      const value = input.value.trim();
      if (value === saved[field]) return input.removeAttribute('error');
      if (!/^\d+$/.test(value)) {
        input.setAttribute('error', '请填写整数');
        return;
      }
      saveRequestSettings({ [field]: Number(value) }, { input });
    });
  }
  $('request-retries').addEventListener('change', (event) => {
    saveRequestSettings({ retries: Number(event.detail.value) });
  });

  /* ---------- 切到本页时刷新 ---------- */

  window.addEventListener('yakit-tab', (event) => {
    if (event.detail.tab !== 'settings') return;
    refresh();
    loadRequestSettings();
  });
  window.addEventListener('yakit-restore', refresh);

  refresh();
  loadRequestSettings();
})();
