'use strict';

const robot = document.querySelector('#peg-robot');
const impress = document.querySelector('#peg-impress');
const baseline = document.querySelector('#peg-baseline');
const episode = 'Precision_Peg_Insertion_demo95';

function updateComparison() {
  const key = robot.value;
  for (const [video, variant] of [[impress, key], [baseline, `kin_${key}`]]) {
    const stem = `static/videos/retargeting/${episode}/${episode}_${variant}_gray`;
    video.poster = `${stem}.jpg`;
    video.src = `${stem}.mp4`;
  }
}

robot.addEventListener('change', updateComparison);
updateComparison();
