// Aria — app shell: hash router + settings.
import { homeView } from './views/home.js';
import { learnView } from './views/learn.js';
import { lessonView } from './views/lesson.js';
import { practiceView } from './views/practice.js';
import { rangeView } from './views/range.js';
import { coachView } from './views/coach.js';
import { songsView } from './views/songs.js';
import { songView } from './views/song.js';
import { riyaazView } from './views/riyaaz.js';
import { teacherView } from './views/teacher.js';
import { liveView } from './views/live.js';
import { progressView } from './views/progress.js';
import { drillView } from './views/drill.js';
import { clearTakes } from './takes.js';
import { engine, handoff, updateInputPill } from './engine.js';
import { state as store, setSetting, resetProgress } from './store.js';
import { modal, toast } from './ui/dom.js';

const ROUTES = {
  home: homeView,
  learn: learnView,
  lesson: lessonView,
  practice: practiceView,
  range: rangeView,
  coach: coachView,
  songs: songsView,
  song: songView,
  riyaaz: riyaazView,
  teacher: teacherView,
  live: liveView,
  progress: progressView,
  drill: drillView,
};
const TAB_FOR = { lesson: 'learn', range: 'home', song: 'songs', coach: 'home', live: 'teacher', progress: 'home', drill: 'songs' };

/** The practice screen belongs to whichever tab opened it. */
function practiceTab() {
  const back = handoff.practice?.backHref || '';
  const m = /^#\/(\w+)/.exec(back);
  const from = m ? m[1] : 'learn';
  return TAB_FOR[from] || (ROUTES[from] ? from : 'learn');
}

let cleanup = null;

function route() {
  try {
    cleanup?.();
  } catch (err) {
    console.error(err);
  }
  cleanup = null;
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  const name = ROUTES[parts[0]] ? parts[0] : 'home';
  const params = parts.slice(1).map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
  const tab = name === 'practice' ? practiceTab() : TAB_FOR[name] || name;
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
  const el = document.getElementById('view');
  el.innerHTML = '';
  window.scrollTo(0, 0);
  try {
    cleanup = ROUTES[name](el, params) || null;
  } catch (err) {
    console.error(err);
    el.innerHTML = '<div class="card"><h2>Something went wrong</h2><p class="muted">Try going back home.</p><a class="btn" href="#/home">Home</a></div>';
  }
}

function openSettings() {
  const s = store.settings;
  const m = modal(`
    <h2>⚙️ Settings</h2>
    <div class="stack">
      <div>
        <div class="small muted" style="margin-bottom:6px">Voice input</div>
        <div class="seg" id="input-seg">
          <button data-v="mic" class="${s.input === 'mic' ? 'on' : ''}">🎤 Microphone</button>
          <button data-v="demo" class="${s.input === 'demo' ? 'on' : ''}">🤖 Demo voice</button>
        </div>
        <p class="small dim" style="margin:6px 0 0">The demo voice is a simulated singer — handy to try Aria without a mic.</p>
      </div>
      <label class="toggle"><span>🗣️ Spoken coaching<br><span class="small dim">Says “higher”, “lower”, “perfect” — and the teacher’s feedback — out loud. Best with headphones.</span></span><input type="checkbox" id="speak" ${s.speak ? 'checked' : ''}></label>
      <div>
        <div class="small muted" style="margin-bottom:6px">Note names (riyaaz &amp; songs with a Sa)</div>
        <div class="seg" id="nota-seg">
          <button data-v="sargam" class="${s.notation === 'sargam' ? 'on' : ''}">Sa Re Ga (sargam)</button>
          <button data-v="western" class="${s.notation !== 'sargam' ? 'on' : ''}">C D E (Western)</button>
        </div>
      </div>
      <label class="field">Guide volume <input type="range" id="gv" min="0" max="1" step="0.05" value="${s.guideVolume}"></label>
      <label class="field">Song volume <input type="range" id="bv" min="0" max="1" step="0.05" value="${s.backingVolume}"></label>
      <hr style="border:0;border-top:1px solid var(--line);margin:4px 0">
      <p class="small dim" style="margin:0">Progress and your recordings are saved in this browser only. Audio never leaves your device — song search just asks Apple’s public catalogue for previews, and the AI teacher sees your scores and pitch pictures, not your recordings.</p>
      <div class="row between"><button class="btn danger small" id="reset">Reset all progress</button><button class="btn small" id="done">Done</button></div>
    </div>`);
  m.el.querySelector('#input-seg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    setSetting('input', b.dataset.v);
    m.el.querySelectorAll('#input-seg button').forEach((x) => x.classList.toggle('on', x === b));
    engine.input?.detach(); // reconnects with the new source on next start
    updateInputPill();
  });
  m.el.querySelector('#speak').addEventListener('change', (e) => setSetting('speak', e.target.checked));
  m.el.querySelector('#nota-seg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    setSetting('notation', b.dataset.v);
    m.el.querySelectorAll('#nota-seg button').forEach((x) => x.classList.toggle('on', x === b));
  });
  m.el.querySelector('#gv').addEventListener('input', (e) => {
    setSetting('guideVolume', Number(e.target.value));
    engine.guide?.setVolume(Number(e.target.value));
  });
  m.el.querySelector('#bv').addEventListener('input', (e) => setSetting('backingVolume', Number(e.target.value)));
  m.el.querySelector('#done').addEventListener('click', () => {
    m.close();
    route();
  });
  m.el.querySelector('#reset').addEventListener('click', () => {
    if (!confirm('Reset all lessons, XP, streak, your saved voice range and your recordings? This cannot be undone.')) return;
    resetProgress();
    clearTakes().catch(() => {});
    m.close();
    toast('Progress reset', 'good');
    location.hash = '#/home';
    route();
  });
}

document.getElementById('settings-btn').addEventListener('click', openSettings);
document.getElementById('input-pill').addEventListener('click', openSettings);
window.addEventListener('hashchange', route);
updateInputPill();
route();
