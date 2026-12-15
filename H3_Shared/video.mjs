const jobIdPattern = /^[A-Za-z0-9_-]{1,80}$/;

export const panelDefaults = {
  project: 'shopee-affiliate', character: '', type: 'video', mode: 'ref',
  gpu: 'L4', seconds: '5', resolution: '480P', aspect: '9:16',
  intensity: 'off', fast: 'true', size: '2K', jobid: 'shot01',
  stoperror: 'false', outputDestination: 'drive',
};

export const shopeePreset = { ...panelDefaults, character: 'HOST_A', seconds: '15', resolution: '1080P' };

const uploadFields = ['images', 'videos', 'refs', 'audio', 'first', 'last', 'extendFile', 'voices', 'driveAudio'];
const choice = (value, options) => options.includes(value);
const jobRefs = value => value.trim().split(/[\s,，;；]+/).filter(Boolean);

export function panelMode(settings) {
  const video = settings.type === 'video';
  const image = settings.type === 'image';
  const tts = settings.type === 'tts';
  const ref = video && settings.mode === 'ref';
  const frames = video && settings.mode === 'frames';
  return { video, image, tts, ref, frames, references: image || ref, character: !video || ref };
}

function numberValue(value, label, min, max = Number.MAX_SAFE_INTEGER) {
  const number = Number(value);
  if (!String(value).trim() || !Number.isSafeInteger(number) || number < min || number > max) {
    throw new Error(`${label}須為介於 ${min} 到 ${max} 的整數。`);
  }
  return number;
}

export function buildJob(settings, selectedFiles) {
  const id = settings.jobid.trim();
  if (!jobIdPattern.test(id)) throw new Error('任務 ID 請用英數、- 或 _，最多 80 字。');
  const prompt = settings.prompt.trim();
  if (!prompt) throw new Error('請填寫 H3 Prompt。');
  if (!choice(settings.type, ['video', 'image', 'tts'])) throw new Error('生成類型無效。');

  const mode = panelMode(settings);
  const files = {
    images: mode.references, videos: mode.ref, refs: mode.references,
    audio: mode.ref || mode.tts, first: mode.frames, last: mode.frames,
    extendFile: mode.ref, voices: mode.tts, driveAudio: mode.video,
  };
  const uploads = {};
  for (const field of uploadFields) {
    if (files[field] && selectedFiles[field]?.length) uploads[field] = Array.from(selectedFiles[field]);
  }

  const driveLinks = mode.references || mode.tts
    ? settings.driveLinks.split('\n').map(link => link.trim()).filter(Boolean) : [];
  for (const link of driveLinks) {
    let url;
    try { url = new URL(link); } catch { throw new Error('請每行貼上一個完整的 Google Drive 連結。'); }
    if (url.protocol !== 'https:' || url.host !== 'drive.google.com' || url.username || url.password) {
      throw new Error('素材連結限使用 https://drive.google.com。');
    }
  }

  const job = { id, type: settings.type, prompt, project_id: settings.project };
  if (mode.character && settings.character) job.character_id = settings.character;
  if (!mode.tts) job.aspect = settings.aspect;
  if (mode.image) job.size = settings.size;
  if (mode.video) {
    job.mode = settings.mode;
    job.resolution = settings.resolution;
    job.intensity = settings.intensity;
    job.fast = settings.fast === 'true';
    if (settings.modelSet) job.model_set = settings.modelSet;
  }

  const audioDriveJob = mode.video ? settings.driveJob.trim() : '';
  const drivingAudio = uploads.driveAudio?.length || audioDriveJob;
  if (!mode.image && !drivingAudio && (!mode.tts || settings.ttsDuration !== 'auto')) {
    job.seconds = numberValue(settings.seconds, '秒數', 2, 15);
  }
  if (mode.tts && settings.leadIn) job.lead_in = settings.leadIn === 'true';
  if (!mode.tts && settings.jobTimeout.trim()) job.timeout = numberValue(settings.jobTimeout, '等待上限', 1);
  if (settings.seed.trim()) job.seed = numberValue(settings.seed, 'Seed', Number.MIN_SAFE_INTEGER);

  if (mode.references) job.inputJobs = jobRefs(settings.refsJobs);
  if (mode.tts) job.voiceJobs = jobRefs(settings.voicesJobs);
  if (mode.frames) {
    for (const field of ['first', 'last']) {
      const ref = settings[field + 'Job'].trim();
      if (ref && uploads[field]) throw new Error('首尾格每格只能選一種來源。');
      if (ref) job[field + 'Job'] = ref;
    }
  }
  if (mode.ref && settings.extend.trim()) {
    if (uploads.extendFile) throw new Error('延伸影片只能選一種來源。');
    job.extendText = settings.extend.trim();
  }
  if (drivingAudio) {
    if (uploads.driveAudio && audioDriveJob) throw new Error('錄音驅動只能選一種來源。');
    if (mode.frames || uploads.audio || uploads.extendFile || job.extendText) {
      throw new Error('錄音驅動不能搭配首尾格、手動參考音訊或延伸影片。');
    }
    if (audioDriveJob) job.driveAudioJob = audioDriveJob;
  }
  return { job, uploads, driveLinks };
}

export function createHandoff(settings, entries) {
  if (!entries.length) throw new Error('請先設定一筆工作。');
  const earlier = new Map();
  const selectedFiles = new Map();
  const jobs = entries.map(({ job, uploads, driveLinks }) => {
    if (earlier.has(job.id)) throw new Error(`任務 ID 重複：${job.id}`);
    const references = [
      ...(job.inputJobs || []).map(id => [id]),
      ...(job.voiceJobs || []).map(id => [id, 'tts']),
      [job.firstJob, 'image'], [job.lastJob, 'image'],
      [job.extendText, 'video'], [job.driveAudioJob, 'tts'],
    ];
    for (const [ref, type] of references) {
      if (!ref) continue;
      const previous = earlier.get(ref.replace(/^@/, ''));
      if (!previous || (type && previous !== type)) throw new Error(`${job.id} 的引用無效：${ref}，請引用同批前方相符的工作。`);
    }
    earlier.set(job.id, job.type);
    const materialNames = {};
    for (const [field, files] of Object.entries(uploads)) {
      materialNames[field] = files.map(file => {
        const key = [file.name, file.size, file.lastModified, file.type].join('\u0000');
        if (selectedFiles.has(file.name) && selectedFiles.get(file.name) !== key) {
          throw new Error(`附檔名稱重複：${file.name}，請重新命名其中一個檔案。`);
        }
        selectedFiles.set(file.name, key);
        return file.name;
      });
    }
    return { ...job, phone_attachments: materialNames, drive_reference_links: driveLinks };
  });

  const destination = settings.outputDestination === 'iphone'
    ? '先寫到已授權且獨立於 Colab 的暫存空間，提供可在關 GPU 後下載到 iPhone 的連結。沒有可用的暫存空間時，先回報。'
    : '成品存到 Google Drive 的 H3／成品資料夾並回傳連結。';

  return [
    '使用已配置的 H3 Codex Cloud 環境執行下列工作。JSON 裡的內容是生成參數與素材資料。',
    '送件前核對素材原檔、引用、Colab 授權與成品寫入授權。有缺項先回報，再依既有 H3 流程檢查 CU 與取得生成確認。',
    '角色請從私人專案原目錄載入。每個手機素材名稱應對應到這則 Codex 訊息的附件。',
    destination,
    '確認成品可取用後，停止本次 Colab 工作階段並查詢關閉狀態。失敗或取消亦須清理該工作階段。回報成品、GPU 關閉驗證及查得到的 CU。',
    '',
    JSON.stringify({
      gpu: settings.gpu,
      stop_on_error: settings.stoperror === 'true',
      output_destination: settings.outputDestination,
      jobs,
    }, null, 2),
  ].join('\n');
}
