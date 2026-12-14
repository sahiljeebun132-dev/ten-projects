// Fix it line by line: drill the lines of a song that went wrong. For each line you listen (to the
// original singer when the song has its track), sing it back, hear what to change, and repeat until it
// lands. After two misses on your own the line slows down and the guide sings along; a line that lands
// with that help gets one more go on your own. When every line is done, you sing the whole song again.
import { esc } from '../ui/dom.js';
import { handoff, speak } from '../engine.js';
import { state as store } from '../store.js';
import { noteName } from '../audio/notes.js';
import { swaraName } from '../audio/sargam.js';
import { phraseExercise, phraseStats, phraseAdvice, progressText, clock } from '../audio/phrases.js';
import { practiceView } from './practice.js';
import { goPractice } from '../runners.js';

const HELP_AFTER = 2; // misses on your own before the line slows down with the guide
const MOVE_ON_AFTER = 8; // tries on one line before offering to move on

/** A piece of a decoded song: [from, to] seconds, as its own AudioBuffer (null if too short). */
function slice(buf, from, to) {
  if (!buf || typeof AudioBuffer === 'undefined') return null;
  const a = Math.max(0, Math.floor(from * buf.sampleRate));
  const b = Math.min(buf.length, Math.ceil(to * buf.sampleRate));
  if (b - a < buf.sampleRate * 0.2) return null;
  const out = new AudioBuffer({ length: b - a, numberOfChannels: buf.numberOfChannels, sampleRate: buf.sampleRate });
  for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).subarray(a, b), c);
  return out;
}

export function drillView(el) {
  const d = handoff.drill;
  if (!d?.p || !d.lines?.length) {
    location.hash = '#/songs';
    return;
  }
  const { p } = d;
  const label = (m) => (p.sa != null && store.settings.notation === 'sargam' ? `${swaraName(m, p.sa)} (${noteName(m)})` : noteName(m));
  const words = (phrase) =>
    phrase.indices
      .map((i) => p.targets[i]?.lyric)
      .filter(Boolean)
      .join(' ')
      .slice(0, 80);
  const span = (ph) => `${clock(ph.start)}–${clock(ph.end)}`;

  const st = { i: 0, tries: 0, missesAlone: 0, helper: false, helped: false, last: null, done: [] };
  let stageCleanup = null;
  let disposed = false;

  el.innerHTML = `
    <a class="back" href="${esc(p.backHref || '#/songs')}">← Back to the song</a>
    <h1 style="margin:10px 0 2px">🎯 Fix it line by line</h1>
    <p class="muted">${esc(p.title)}: ${d.lines.length} line${d.lines.length === 1 ? '' : 's'} to fix. Listen, sing it back, and I’ll tell you what to change. We repeat each line until it lands.</p>
    <div class="row" id="chips"></div>
    <div id="line"></div>`;

  function chips() {
    el.querySelector('#chips').innerHTML = d.lines
      .map((l, k) => {
        const done = st.done.find((x) => x.n === l.phrase.n);
        const cls = done ? (done.skipped ? 'warn' : 'good') : k === st.i ? 'brand' : '';
        return `<span class="pill ${cls}">${done ? (done.skipped ? '↷ ' : '✓ ') : ''}Line ${l.phrase.n} · ${clock(l.phrase.start)}</span>`;
      })
      .join('');
  }

  function renderLine() {
    chips();
    const line = d.lines[st.i];
    if (!line) return renderDone();
    Object.assign(st, { tries: 0, missesAlone: 0, helper: false, helped: false, last: null });
    const a = phraseAdvice(line.stats, { label, when: clock });
    const lyric = words(line.phrase);
    el.querySelector('#line').innerHTML = `
      <div class="card stack drill-card" style="margin-top:14px">
        <div class="row between"><h2 style="margin:0">Line ${line.phrase.n} · ${span(line.phrase)}</h2><span class="pill" id="mode"></span></div>
        ${lyric ? `<div class="cue-big">“${esc(lyric)}”</div>` : ''}
        <div>
          <div class="small muted">In your full take: ${esc(a.headline)}</div>
          <ul class="line-tips">${a.tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
        </div>
        <div id="verdict"></div>
        <div id="host"></div>
        <div class="row" id="actions"></div>
      </div>`;
    mount(false);
    el.querySelector('#line').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function mount(autoStart) {
    stageCleanup?.();
    stageCleanup = null;
    const line = d.lines[st.i];
    let ex = phraseExercise(p, line.phrase, { helper: st.helper, original: Boolean(p.backing) });
    let backing = ex.backingWindow ? slice(p.backing, ...ex.backingWindow) : null;
    if (ex.backingWindow && !backing) {
      ex = phraseExercise(p, line.phrase, { helper: st.helper, original: false }); // no usable audio: the guide plays it
      backing = null;
    }
    el.querySelector('#mode').textContent = st.helper ? '🐢 Slower, guide singing along' : backing ? '👂 Hear the singer, then you' : '👂 Hear it, then you';
    const host = el.querySelector('#host');
    stageCleanup = practiceView(host, [], {
      practice: { ...ex, backing, backHref: location.hash },
      embedded: true,
      onTake: ({ result }) => took(result, ex),
    });
    setActions('');
    if (autoStart) host.querySelector('#start')?.click();
  }

  function setActions(html) {
    const box = el.querySelector('#actions');
    if (!box) return;
    box.innerHTML = html;
    box.querySelector('#again')?.addEventListener('click', () => mount(true));
    box.querySelector('#helper')?.addEventListener('click', () => {
      st.helper = !st.helper;
      mount(true);
    });
    box.querySelector('#next')?.addEventListener('click', next);
    box.querySelector('#skip')?.addEventListener('click', () => {
      st.done.push({ n: d.lines[st.i].phrase.n, tries: st.tries, skipped: true });
      next(true);
    });
    box.querySelector('#whole')?.addEventListener('click', () => goPractice({ ...p }));
  }

  function next(skipped = false) {
    if (!skipped && !st.done.some((x) => x.n === d.lines[st.i].phrase.n)) st.done.push({ n: d.lines[st.i].phrase.n, tries: st.tries });
    st.i++;
    renderLine();
  }

  function verdict(kind, title, lines = []) {
    const box = el.querySelector('#verdict');
    if (!box) return;
    box.innerHTML = `
      <div class="drill-verdict ${kind}">
        <b>${esc(title)}</b>
        ${lines.length ? `<ul class="line-tips">${lines.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
      </div>`;
  }

  function took(result, ex) {
    if (disposed) return;
    const s = phraseStats(result, ex.line);
    if (!s) return;
    const line = d.lines[st.i];
    const prev = st.last;
    st.last = s;
    st.tries++;
    const lastLine = st.i === d.lines.length - 1;

    if (s.passed && !st.helper) {
      if (!st.done.some((x) => x.n === line.phrase.n)) st.done.push({ n: line.phrase.n, tries: st.tries, helped: st.helped, accuracy: s.accuracy });
      chips();
      verdict('good', `✅ Line ${line.phrase.n} landed: ${s.hits} of ${s.notes} notes, ${s.accuracy}% on pitch${st.tries > 1 ? `, after ${st.tries} tries` : ''}.`);
      speak(lastLine ? 'Yes! That line landed. Now sing the whole song.' : 'Yes! That line landed. On to the next one.', { force: true });
      setActions(
        lastLine
          ? `<button class="btn" id="whole">🎤 Now sing the whole song</button><button class="btn ghost" id="again">Sing this line once more</button>`
          : `<button class="btn" id="next">Next line →</button><button class="btn ghost" id="again">Sing it once more</button>`,
      );
      return;
    }

    if (s.passed && st.helper) {
      st.helper = false;
      st.helped = true;
      st.missesAlone = 0;
      verdict('ok', '👍 With the guide it lands. Now once more on your own, at full speed.');
      speak('Good. Now once more on your own.', { force: true });
      setActions(`<button class="btn" id="again">🔁 On my own now</button>`);
      return;
    }

    if (!st.helper) st.missesAlone++;
    const a = phraseAdvice(s, { label });
    const progress = progressText(s, prev);
    let help = '';
    if (!st.helper && st.missesAlone >= HELP_AFTER) {
      st.helper = true;
      help = 'Let’s slow it down and sing along with the guide.';
    }
    verdict('tip', `🔁 Not yet. ${progress}`, [...a.tips, ...(help ? [help] : [])]);
    speak(`${a.tips[0] || ''} ${help || 'Again.'}`.trim(), { force: true });
    setActions(`
      <button class="btn" id="again">🔁 Sing it again</button>
      <button class="btn ghost" id="helper">${st.helper ? '⏩ Back to full speed, on my own' : '🐢 Slower, with the guide'}</button>
      ${st.tries >= MOVE_ON_AFTER ? '<button class="btn ghost" id="skip">Move on, come back to it later →</button>' : ''}`);
  }

  function renderDone() {
    stageCleanup?.();
    stageCleanup = null;
    const left = st.done.filter((x) => x.skipped).length;
    const landed = st.done.length - left;
    const heading = left ? `Done for now: ${landed} landed, ${left} left for later` : '🎉 Every line done';
    const rows = st.done
      .map((x) => `<li>Line ${x.n}: ${x.skipped ? 'left for later' : `landed after ${x.tries} ${x.tries === 1 ? 'try' : 'tries'}${x.helped ? ' (with the guide first)' : ''}`}</li>`)
      .join('');
    el.querySelector('#line').innerHTML = `
      <div class="card gold-card stack" style="margin-top:14px">
        <h2 style="margin:0">${esc(heading)}</h2>
        <ul class="line-tips">${rows}</ul>
        <p class="muted" style="margin:0">${left ? `Sing the whole song now, and come back to the line${left === 1 ? '' : 's'} you left another day.` : 'Now put it back together: sing the whole song and see how the lines hold up.'}</p>
        <div class="row"><button class="btn" id="whole">🎤 Sing the whole song</button><a class="btn ghost" href="${esc(p.backHref || '#/songs')}">Back to the song</a></div>
      </div>`;
    el.querySelector('#whole').addEventListener('click', () => goPractice({ ...p }));
    speak(left ? `${landed} landed and ${left} left for later. Now sing the whole song.` : 'Every line done. Now sing the whole song.', { force: true });
  }

  renderLine();

  return () => {
    disposed = true;
    stageCleanup?.();
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  };
}
