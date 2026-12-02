'use strict';

(() => {
  const section = document.querySelector('#retargeting-videos');
  if (!section) return;

  const task = section.querySelector('#retargeting-task');
  const rollouts = section.querySelector('[data-rollouts]');
  const baseline = section.querySelector('.retargeting-baseline');
  const baselines = section.querySelector('[data-baselines]');
  const robots = [
    ['2F140', 'Robotiq'],
    ['allegro', 'Allegro'],
    ['sharpa', 'Sharpa'],
  ];

  function makeClip(key, label, method = '') {
    const figure = document.createElement('figure');
    const caption = document.createElement('figcaption');
    caption.textContent = label;

    const video = document.createElement('video');
    const episode = task.value;
    const stem = `static/videos/retargeting/${episode}/${episode}_${key}_gray`;
    video.controls = true;
    video.playsInline = true;
    video.preload = 'none';
    video.poster = `${stem}.jpg?v=trimmed`;
    video.src = `${stem}.mp4?v=trimmed`;
    video.setAttribute('aria-label', `${task.selectedOptions[0].text} — ${label}${method}`);
    figure.append(caption, video);
    return figure;
  }

  function clearClips(grid) {
    grid.querySelectorAll('video').forEach(video => {
      video.removeAttribute('src');
      video.load();
    });
    grid.replaceChildren();
  }

  function showTask() {
    clearClips(rollouts);
    clearClips(baselines);
    baseline.open = false;
    baseline.hidden = !task.selectedOptions[0].hasAttribute('data-baseline');
    rollouts.append(makeClip('human', 'Human demonstration'));
    rollouts.append(...robots.map(([key, label]) => makeClip(key, label)));
  }

  baseline.addEventListener('toggle', () => {
    if (baseline.open && !baselines.hasChildNodes()) {
      baselines.append(...robots.map(([key, label]) => makeClip(`kin_${key}`, label, ' kinematic baseline')));
    }
  });
  task.addEventListener('change', showTask);
  showTask();
})();
