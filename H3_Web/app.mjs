import { buildJob, createHandoff, panelDefaults, panelMode, shopeePreset } from '../H3_Shared/video.mjs';

const get = id => document.getElementById(id);
const inputs = [...document.querySelectorAll('input, select, textarea')].filter(input => input.id !== 'output');
const queue = [];
const values = () => Object.fromEntries(inputs.map(input => [input.id, input.value]));
const selectedFiles = () => Object.fromEntries(inputs.filter(input => input.type === 'file').map(input => [input.id, input.files]));

function clearPreview() {
  get('handoff').hidden = true;
  get('status').textContent = '';
}

function refresh() {
  const settings = values();
  const { video, image, tts, ref, frames, references, character } = panelMode(settings);
  const groups = {
    modeWrap: video, modelSetWrap: video, driveWrap: video, ttsAdvanced: tts,
    timeoutWrap: !tts, sizeWrap: image, aspectWrap: !tts, refsWrap: references,
    videosWrap: ref, audioWrap: ref || tts, framesWrap: frames, extendWrap: ref,
    voicesWrap: tts, driveLinksWrap: references || tts,
  };
  for (const [id, visible] of Object.entries(groups)) get(id).classList.toggle('hidden', !visible);
  for (const id of ['resolution', 'intensity', 'fast']) get(id).parentElement.hidden = !video;
  get('seconds').parentElement.hidden = image;
  get('seconds').disabled = video && Boolean(get('driveAudio').files.length || settings.driveJob.trim())
    || tts && settings.ttsDuration === 'auto';
  get('character').disabled = !character;
  get('characterStatus').textContent = character && settings.character
    ? '送件時從私人專案載入 HOST_A；手動素材的引用順序照原面板。'
    : character ? '未選擇角色。' : '此影片模式使用手動素材。';
  get('outputHint').textContent = settings.outputDestination === 'iphone'
    ? '需要先存到雲端暫存，GPU 關閉後再用手機下載。'
    : '成品寫入 Google Drive 的 H3／成品。';
}

function drawQueue() {
  const list = get('jobsList');
  list.replaceChildren();
  const references = { video: get('videoJobIds'), image: get('imageJobIds'), tts: get('ttsJobIds') };
  for (const reference of Object.values(references)) reference.replaceChildren();
  if (!queue.length) {
    list.textContent = '尚未加入工作。整理送件指令時會採用目前這筆設定。';
    return;
  }
  queue.forEach(({ job }, index) => {
    references[job.type].append(new Option('@' + job.id));
    const row = document.createElement('div');
    row.className = 'item';
    row.append(`${index + 1}. ${job.id} ｜ ${job.type} ｜ ${job.character_id || '無角色'} `);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '移除';
    remove.setAttribute('aria-label', `移除 ${job.id}`);
    remove.addEventListener('click', () => {
      queue.splice(index, 1);
      drawQueue();
      clearPreview();
    });
    row.append(remove);
    list.append(row);
  });
}

function applyPreset(defaults, clearDraft) {
  for (const input of inputs) {
    if (Object.hasOwn(defaults, input.id)) input.value = defaults[input.id];
    else if (clearDraft) input.value = '';
  }
  if (clearDraft) {
    queue.length = 0;
    drawQueue();
  }
  clearPreview();
  refresh();
}

function report(action) {
  clearPreview();
  try { action(); } catch (error) { get('status').textContent = error.message; }
}

for (const input of inputs) {
  input.addEventListener('input', () => { clearPreview(); refresh(); });
  if (input.type === 'file') input.addEventListener('change', () => { clearPreview(); refresh(); });
}

for (const button of document.querySelectorAll('[data-clear-file]')) {
  button.addEventListener('click', () => {
    get(button.dataset.clearFile).value = '';
    clearPreview();
    refresh();
  });
}

get('resetDraft').addEventListener('click', () => applyPreset(panelDefaults, true));
get('shopeePreset').addEventListener('click', () => applyPreset(shopeePreset, false));
get('clear').addEventListener('click', () => {
  queue.length = 0;
  drawQueue();
  clearPreview();
});
get('add').addEventListener('click', () => report(() => {
  const settings = values();
  const entry = buildJob(settings, selectedFiles());
  createHandoff(settings, [...queue, entry]);
  queue.push(entry);
  let next = queue.length + 1;
  while (queue.some(({ job }) => job.id === `shot${String(next).padStart(2, '0')}`)) next++;
  get('jobid').value = `shot${String(next).padStart(2, '0')}`;
  drawQueue();
  get('status').textContent = `已加入 ${entry.job.id}。`;
}));
get('prepare').addEventListener('click', () => report(() => {
  const settings = values();
  const entries = queue.length ? queue : [buildJob(settings, selectedFiles())];
  get('output').value = createHandoff(settings, entries);
  get('handoff').hidden = false;
  get('output').focus();
  get('status').textContent = '已整理送件指令，可複製到 Codex。';
}));
get('copy').addEventListener('click', async () => {
  const output = get('output');
  try {
    await navigator.clipboard.writeText(output.value);
    get('status').textContent = '已複製送件指令。';
  } catch {
    output.focus();
    output.select();
    get('status').textContent = '已選取指令，請使用手機的「複製」。';
  }
});

applyPreset(panelDefaults, true);
