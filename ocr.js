/* 사진에서 글자 읽기(OCR)
 * vendor/tesseract/ 에 넣어 둔 Tesseract.js를 쓴다. 외부 CDN은 쓰지 않고, 사진은 기기 밖으로 나가지 않는다.
 * 인식기(약 8MB)는 "사진에서 읽기"를 처음 누를 때만 내려받고, 그 뒤로는 저장된 것을 쓴다(오프라인 가능). */
(function (global) {
  'use strict';
  const BASE = 'vendor/tesseract/';
  const STATUS = { 'loading tesseract core': '인식기 불러오는 중', 'initializing tesseract': '인식기 준비 중', 'loading language traineddata': '한글 자료 불러오는 중', 'initializing api': '인식기 준비 중', 'recognizing text': '글자 읽는 중' };
  let workerP = null, onLog = null;

  function loadScript() {
    return new Promise((res, rej) => {
      if (global.Tesseract) return res();
      const s = document.createElement('script');
      s.src = BASE + 'tesseract.min.js';
      s.onload = () => res();
      s.onerror = () => { s.remove(); rej(new Error('글자 인식기를 불러오지 못했습니다. 처음 한 번은 인터넷 연결이 필요합니다.')); };
      document.head.appendChild(s);
    });
  }
  function worker() {
    if (!workerP) workerP = (async () => {
      await loadScript();
      const abs = p => new URL(BASE + p, location.href).href;
      const w = await global.Tesseract.createWorker(['kor', 'eng'], 1, {
        workerPath: abs('worker.min.js'), corePath: abs(''), langPath: abs('lang'), gzip: true, workerBlobURL: false,
        logger: m => onLog && onLog(m),
      });
      await w.setParameters({ preserve_interword_spaces: '1' });
      return w;
    })().catch(e => { workerP = null; throw e; });
    return workerP;
  }

  async function toBitmap(file) {
    if (global.createImageBitmap) { try { return await createImageBitmap(file); } catch (e) { /* 아래 방법으로 */ } }
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); res(img); };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('이미지 파일을 열지 못했습니다.')); };
      img.src = url;
    });
  }
  // 인식이 잘 되게 손본다: 알맞은 크기로 맞추고, 흑백으로 바꾸고, 어두운 화면(다크 모드)은 뒤집는다
  async function prepare(file) {
    const img = await toBitmap(file);
    const w0 = img.width, h0 = img.height;
    if (!w0 || !h0) throw new Error('이미지 파일을 열지 못했습니다.');
    let k = 1;
    if (w0 < 1000) k = Math.min(2.5, 1000 / w0);
    if (Math.max(w0, h0) * k > 2600) k = 2600 / Math.max(w0, h0);
    const c = document.createElement('canvas');
    c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
    const g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, c.height);
    const d = g.getImageData(0, 0, c.width, c.height), p = d.data;
    let sum = 0;
    for (let i = 0; i < p.length; i += 4) { const y = p[i] * 0.299 + p[i + 1] * 0.587 + p[i + 2] * 0.114; p[i] = p[i + 1] = p[i + 2] = y; sum += y; }
    if (sum / (p.length / 4) < 110) for (let i = 0; i < p.length; i += 4) p[i] = p[i + 1] = p[i + 2] = 255 - p[i];
    g.putImageData(d, 0, 0);
    return c;
  }

  // files: 이미지 파일들. onProgress(말, 0~1)
  async function read(files, onProgress) {
    const list = [...files].filter(f => !f.type || f.type.startsWith('image/'));
    if (!list.length) throw new Error('이미지 파일을 골라 주세요.');
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const head = list.length > 1 ? `(${i + 1}/${list.length}) ` : '';
      onLog = m => onProgress && onProgress(head + (STATUS[m.status] || '준비 중'), m.progress || 0);
      onProgress && onProgress(head + '준비 중', 0);
      const w = await worker();
      const { data } = await w.recognize(await prepare(list[i]));
      out.push((data.text || '').trim());
    }
    onLog = null;
    return out.filter(Boolean).join('\n\n');
  }

  global.Ocr = { read, supported: () => typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined' };
})(window);
