(() => {
  const browser = document.querySelector('[data-task-catalog]');
  if (!browser || location.protocol === 'file:') return;

  const tabs = browser.querySelector('.task-tabs');
  const categoryPanel = browser.querySelector('#task-category-panel');
  const results = browser.querySelector('.task-results');
  const video = browser.querySelector('#task-video');
  const title = browser.querySelector('#render-title');
  const replay = browser.querySelector('#task-replay');
  const demoPanel = document.querySelector('[data-demo-catalog]');
  const catalog = new URL(browser.dataset.taskCatalog, document.baseURI);
  // Category order and names follow the paper's task table (Tasks in the ImPress dataset).
  const categoryNames = Object.fromEntries([
    'Insertion & Fitting', 'Articulated Objects', 'Screwing & Assembly', 'Pick & Place',
    'Tool Use', 'In-Hand Reorientation', 'Non-Prehensile',
  ].map((name) => [name, name]));
  let activeTask;

  function revealButton(row, button) {
    const bounds = row.getBoundingClientRect();
    const item = button.getBoundingClientRect();
    if (item.left < bounds.left + 8) row.scrollLeft += item.left - bounds.left - 8;
    else if (item.right > bounds.right - 8) row.scrollLeft += item.right - bounds.right + 8;
  }

  // Lets a mouse or pen drag the row sideways; touch already scrolls natively.
  // A drag past a few pixels swallows the click so no tab gets selected by it.
  function enableDragScroll(row) {
    let startX = 0;
    let startScroll = 0;
    let pointer = null;
    let dragged = false;
    row.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'touch' || event.button !== 0) return;
      pointer = event.pointerId;
      startX = event.clientX;
      startScroll = row.scrollLeft;
      dragged = false;
    });
    row.addEventListener('pointermove', (event) => {
      if (event.pointerId !== pointer) return;
      const dx = event.clientX - startX;
      if (!dragged && Math.abs(dx) < 5) return;
      if (!dragged) {
        dragged = true;
        row.setPointerCapture(pointer);
        row.classList.add('is-dragging');
      }
      row.scrollLeft = startScroll - dx;
    });
    const end = (event) => {
      if (event.pointerId !== pointer) return;
      pointer = null;
      row.classList.remove('is-dragging');
    };
    row.addEventListener('pointerup', end);
    row.addEventListener('pointercancel', end);
    row.addEventListener('click', (event) => {
      if (!dragged) return;
      dragged = false;
      event.preventDefault();
      event.stopPropagation();
    }, true);
    row.addEventListener('dragstart', (event) => event.preventDefault());
  }

  function addScrollControls(row, label, caption) {
    const strip = document.createElement('div');
    strip.className = `task-strip task-strip-${label}`;
    const tag = document.createElement('span');
    tag.className = 'task-strip-label';
    tag.textContent = caption;
    tag.setAttribute('aria-hidden', 'true');
    const previous = document.createElement('button');
    const next = document.createElement('button');
    for (const [button, direction] of [[previous, -1], [next, 1]]) {
      button.type = 'button';
      button.className = 'task-scroll';
      button.setAttribute('aria-label', `Scroll ${label} ${direction < 0 ? 'left' : 'right'}`);
      button.addEventListener('click', () => {
        row.scrollBy({ left: direction * row.clientWidth * 0.75 });
      });
    }
    row.before(strip);
    strip.append(tag, previous, row, next);
    function update() {
      previous.disabled = row.scrollLeft <= 1;
      next.disabled = row.scrollLeft + row.clientWidth >= row.scrollWidth - 1;
    }
    enableDragScroll(row);
    row.addEventListener('scroll', update, { passive: true });
    new ResizeObserver(update).observe(row);
    new MutationObserver(update).observe(row, { childList: true });
    update();
  }

  addScrollControls(tabs, 'categories', 'Category');
  addScrollControls(results, 'tasks', 'Task');

  replay.addEventListener('click', () => {
    if (!activeTask?.demo || !demoPanel) return;
    demoPanel.dataset.selectedDemo = activeTask.demo;
    demoPanel.dispatchEvent(new CustomEvent('demo-select', { detail: activeTask.demo }));
  });

  function selectVideo(task, play) {
    if (activeTask !== task) {
      activeTask = task;
      title.textContent = `${categoryNames[task.category] ?? task.category}: ${task.title}`;
      video.src = new URL(task.video, catalog).href;
      replay.hidden = !task.demo || !demoPanel;
      for (const button of results.querySelectorAll('button')) {
        button.setAttribute('aria-pressed', String(button.dataset.task === task.id));
        if (button.dataset.task === task.id) revealButton(results, button);
      }
    }
    if (play) video.play().catch(() => {});
  }

  function taskRow(task) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.task = task.id;
    button.textContent = task.title;
    button.setAttribute('aria-pressed', String(task === activeTask));
    button.addEventListener('click', () => selectVideo(task, true));
    row.append(button);
    return row;
  }

  function start(tasks) {
    const categories = new Map();
    for (const task of tasks) {
      if (!categories.has(task.category)) categories.set(task.category, []);
      categories.get(task.category).push(task);
    }
    const categoryOrder = [...Object.keys(categoryNames), ...categories.keys()];
    const buttons = [...new Set(categoryOrder)].filter((id) => categories.has(id)).map((id, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.id = `task-category-tab-${index}`;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-controls', categoryPanel.id);
      button.textContent = `${categoryNames[id] ?? id} (${categories.get(id).length})`;
      button.addEventListener('click', () => showCategory(index));
      tabs.append(button);
      return { id, button };
    });

    function showCategory(index) {
      const { id, button } = buttons[index];
      const visible = categories.get(id);
      buttons.forEach((tab, i) => {
        tab.button.setAttribute('aria-selected', String(i === index));
        tab.button.tabIndex = i === index ? 0 : -1;
      });
      revealButton(tabs, button);
      categoryPanel.setAttribute('aria-labelledby', button.id);
      results.setAttribute("aria-label", `${categoryNames[id] ?? id} tasks`);
      results.replaceChildren(...visible.map(taskRow));
      if (!visible.includes(activeTask)) selectVideo(visible[0], false);
      results.scrollLeft = 0;
    }

    tabs.addEventListener('keydown', (event) => {
      const index = buttons.findIndex(({ button }) => button === event.target);
      if (index < 0) return;
      let next;
      switch (event.key) {
        case 'ArrowRight': next = (index + 1) % buttons.length; break;
        case 'ArrowLeft': next = (index - 1 + buttons.length) % buttons.length; break;
        case 'Home': next = 0; break;
        case 'End': next = buttons.length - 1; break;
        default: return;
      }
      event.preventDefault();
      showCategory(next);
      buttons[next].button.focus();
    });

    if (buttons.length) {
      browser.hidden = false;
      showCategory(0);
    }
  }

  const observer = new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) return;
    observer.disconnect();
    fetch(catalog).then((response) => {
      if (!response.ok) throw new Error(`Task catalog request failed (${response.status})`);
      return response.json();
    }).then(({ tasks }) => start(tasks)).catch(console.error);
  }, { rootMargin: '300px' });
  observer.observe(browser.closest('.research-card, section'));
})();
