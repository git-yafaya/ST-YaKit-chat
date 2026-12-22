/**
 * 选择列表的一行（预设页、设置页的 API 部分共用）
 *
 * 用法：
 *   const row = YaKitChoice.row({
 *     name: '和泉纱雾',
 *     summary: '1 条规则 · TXT 带标注',     名字下面的小字，可省略
 *     active: true,                         选中：标记变点睛色、浅底、名字加粗
 *     onPick: () => {},                     点这一行（单选时，选中的行点了不触发）
 *     toggle: true,                         可以多选：标记是方形勾选框，选中的行点了也触发，用来取消；不写是圆点单选
 *     actions: [                            行尾只有图标的按钮，可省略
 *       { action: 'edit', icon: '../icons/edit.svg', label: '编辑' },
 *     ],
 *     onAction: (action) => {},
 *   });
 *   row.tools   行尾文字按钮区（在图标按钮左边），页面自己往里放「使用中」「保存」这类内容
 *
 * 样式在 page/style.css 的「选择列表」一节，方形勾选框在 preset.css；
 * 外层容器加 class="choice-list"，单选写 role="radiogroup"，多选写 role="group"，并写 aria-label。
 */
(() => {
  if (globalThis.YaKitChoice) return;

  function row({ name, summary = '', active = false, onPick, actions = [], onAction, toggle = false }) {
    const item = document.createElement('div');
    item.className = 'choice-item';
    item.classList.toggle('is-active', active);
    item.classList.toggle('is-toggle', toggle);
    item.innerHTML = `
      <button type="button" class="choice-main">
        <span class="choice-dot" aria-hidden="true"></span>
        <span class="choice-text">
          <span class="choice-name"></span>
          <span class="choice-summary"></span>
        </span>
      </button>
      <div class="choice-tools"></div>
      <div class="choice-ops"></div>
    `;
    const main = item.querySelector('.choice-main');
    item.querySelector('.choice-name').textContent = name;
    const summaryEl = item.querySelector('.choice-summary');
    summaryEl.textContent = summary;
    summaryEl.hidden = !summary;
    main.setAttribute('role', toggle ? 'checkbox' : 'radio');
    main.setAttribute('aria-checked', String(active));
    main.addEventListener('click', () => {
      if (toggle || !active) onPick?.();
    });

    const ops = item.querySelector('.choice-ops');
    actions.forEach(({ action, icon, label }) => {
      const button = document.createElement('yakit-button');
      button.setAttribute('size', 'sm');
      button.setAttribute('variant', 'ghost');
      button.setAttribute('icon', icon);
      button.setAttribute('aria-label', `${label}「${name}」`);
      // 鼠标或手指点击时不抢焦点，避免出现焦点框；键盘操作不受影响
      button.addEventListener('mousedown', (event) => event.preventDefault());
      button.addEventListener('click', () => onAction?.(action));
      ops.append(button);
    });
    ops.hidden = actions.length === 0;

    item.tools = item.querySelector('.choice-tools');
    return item;
  }

  globalThis.YaKitChoice = { row };
})();
