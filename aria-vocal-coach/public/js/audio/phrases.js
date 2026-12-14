// Line-by-line song coaching — pure, so it runs in the browser and in Node tests.
// A song's notes are split into lines (phrases) at the breaths between them. After a take each line
// gets its own numbers; the weakest get specific advice (which note, how far off, which way); and a
// line can be turned into a short "listen, then sing it back" exercise to repeat until it lands.

/** Helper mode plays a line at this fraction of its speed. */
export const HELPER_SPEED = 0.75;

/** A line passes when this much of it is in tune and at most this share of its notes are missed. */
export const PASS = { accuracy: 65, missedShare: 0.2 };

const round = (v) => Math.round(v);
const round2 = (v) => Math.round(v * 100) / 100;

/** m:ss for a time in seconds. */
export const clock = (sec) => `${Math.floor(Math.max(0, sec) / 60)}:${String(Math.floor(Math.max(0, sec) % 60)).padStart(2, '0')}`;

/**
 * Split the notes to sing into lines: a new line starts after a breath (a gap of `gap` seconds). A line
 * longer than `maxDur` is split again at its widest gap between notes (the end of a long note, usually),
 * the most central one when gaps tie. A line shorter than `minDur` or with a single note (a pickup)
 * joins its neighbour. Returns [{ n, start, end, indices }] with indices into `targets`.
 */
export function splitPhrases(targets, { gap = 0.4, maxDur = 6, minDur = 1.2 } = {}) {
  const sing = (targets || [])
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => t.role !== 'listen')
    .sort((a, b) => a.t.start - b.t.start);
  const breathLines = [];
  let cur = null;
  for (const item of sing) {
    if (!cur || item.t.start - cur.end >= gap) {
      cur = { end: -Infinity, items: [] };
      breathLines.push(cur);
    }
    cur.items.push(item);
    cur.end = Math.max(cur.end, item.t.start + item.t.dur);
  }
  const span = (items) => Math.max(...items.map((x) => x.t.start + x.t.dur)) - items[0].t.start;
  const cut = (items) => {
    if (items.length < 2 || span(items) <= maxDur) return [items];
    let best = 1;
    let bestScore = -Infinity;
    for (let k = 1; k < items.length; k++) {
      const g = items[k].t.start - (items[k - 1].t.start + items[k - 1].t.dur);
      const score = g * 1000 - Math.abs(k - items.length / 2); // widest gap; ties go to the middle
      if (score > bestScore) {
        bestScore = score;
        best = k;
      }
    }
    return [...cut(items.slice(0, best)), ...cut(items.slice(best))];
  };
  const lines = breathLines
    .flatMap((l) => cut(l.items))
    .map((items) => ({ start: items[0].t.start, end: items[0].t.start + span(items), indices: items.map((x) => x.i) }));
  // Fold tiny lines into the closer neighbour (by the breath between them), if the result stays sane.
  for (let k = 0; k < lines.length && lines.length > 1; ) {
    const l = lines[k];
    if (l.end - l.start >= minDur && l.indices.length >= 2) {
      k++;
      continue;
    }
    const prev = lines[k - 1];
    const next = lines[k + 1];
    const gapPrev = prev ? l.start - prev.end : Infinity;
    const gapNext = next ? next.start - l.end : Infinity;
    const into = gapPrev <= gapNext ? prev : next;
    if (!into || Math.max(into.end, l.end) - Math.min(into.start, l.start) > maxDur * 1.25) {
      k++;
      continue;
    }
    into.start = Math.min(into.start, l.start);
    into.end = Math.max(into.end, l.end);
    into.indices = into === prev ? [...prev.indices, ...l.indices] : [...l.indices, ...next.indices];
    lines.splice(k, 1);
    if (into === prev) k = Math.max(0, k - 1);
  }
  return lines.map((l, k) => ({ n: k + 1, start: round2(l.start), end: round2(l.end), indices: l.indices }));
}

/** Whether a line's numbers pass. */
export function passes(s) {
  return Boolean(s) && s.accuracy >= PASS.accuracy && s.notes - s.hits <= Math.floor(s.notes * PASS.missedShare);
}

/**
 * One line's numbers from a scored take (scoreTake's perNote carries each note's target index).
 * Returns { n, start, end, notes, hits, accuracy, voiced, meanCents, scoops, worst, passed } or null.
 */
export function phraseStats(result, phrase) {
  const set = new Set(phrase.indices);
  const notes = (result?.perNote || []).filter((x) => set.has(x.index));
  if (!notes.length) return null;
  const total = notes.reduce((s, x) => s + x.dur, 0) || 1;
  const w = (f) => notes.reduce((s, x) => s + f(x) * x.dur, 0) / total;
  const sung = notes.filter((x) => x.voicedFrac > 0.3);
  const sungDur = sung.reduce((s, x) => s + x.dur, 0);
  const meanCents = sungDur ? sung.reduce((s, x) => s + x.meanErr * x.dur, 0) / sungDur : 0;
  // The note that went worst: least time in tune; among equals, the one furthest off.
  const worst = notes.reduce((a, b) => (b.inTuneFrac < a.inTuneFrac - 0.05 || (Math.abs(b.inTuneFrac - a.inTuneFrac) <= 0.05 && Math.abs(b.meanErr) > Math.abs(a.meanErr)) ? b : a));
  const s = {
    n: phrase.n,
    start: phrase.start,
    end: phrase.end,
    notes: notes.length,
    hits: notes.filter((x) => x.hit).length,
    accuracy: round(w((x) => x.inTuneFrac) * 100),
    voiced: round(w((x) => x.voicedFrac) * 100),
    meanCents: round(meanCents),
    scoops: notes.filter((x) => x.scoop).length,
    worst: worst.hit ? null : { midi: worst.midi, start: worst.start, sung: worst.voicedFrac > 0.3, cents: worst.voicedFrac > 0.3 ? round(worst.meanErr) : null },
  };
  return { ...s, passed: passes(s) };
}

/** Every line's numbers for a take. */
export function phraseReport(result, phrases) {
  return phrases.map((p) => phraseStats(result, p)).filter(Boolean);
}

/** The lines to fix: those that didn't pass, the worst `max` of them, back in song order. */
export function weakPhrases(report, { max = 3 } = {}) {
  return report
    .filter((s) => !s.passed)
    .sort((a, b) => a.accuracy - b.accuracy || b.notes - b.hits - (a.notes - a.hits))
    .slice(0, max)
    .sort((a, b) => a.n - b.n);
}

/**
 * What to say about a line: { headline, tips } in plain spoken sentences. `label(midi)` names a note
 * (sargam when the song has a Sa); `when(sec)` says where it is (omit inside a drill).
 */
export function phraseAdvice(s, { label = (m) => String(m), when = null } = {}) {
  const tips = [];
  const where = (sec) => (when ? ` at ${when(sec)}` : '');
  if (s.voiced < 50) {
    tips.push('You sang only part of this line. Listen to it twice, hum it along, then sing it back.');
  } else if (s.meanCents <= -20) {
    tips.push(`You sit about ${Math.abs(s.meanCents)}¢ flat in this line. Think each note a little higher and keep the air flowing right to the end of the line.`);
  } else if (s.meanCents >= 20) {
    tips.push(`You sit about ${s.meanCents}¢ sharp in this line. Relax your throat and sing a touch softer; pushing drives the pitch up.`);
  } else if (s.accuracy < PASS.accuracy) {
    tips.push('The notes land on both sides of the pitch. Slow the line down in your head and aim for the centre of each note.');
  }
  const wn = s.worst;
  if (wn && wn.sung && Math.abs(wn.cents) >= 35) {
    tips.push(`The hardest note is ${label(wn.midi)}${where(wn.start)}: about ${Math.abs(wn.cents)}¢ ${wn.cents < 0 ? 'flat, so aim higher' : 'sharp, so aim lower'}.`);
  } else if (wn && !wn.sung && s.voiced >= 50) {
    tips.push(`You skipped ${label(wn.midi)}${where(wn.start)}. Give it its full length before you move on.`);
  }
  if (s.scoops >= 2) tips.push(`You slid up into ${s.scoops} notes. Hear each note first, then start right on it.`);
  if (!tips.length && !s.passed) tips.push('Close. Sing it once more, landing in the middle of every note.');
  const headline = `${s.hits} of ${s.notes} notes in tune · ${s.accuracy}% of the line on pitch`;
  return { headline, tips: tips.slice(0, 3) };
}

/** How this try compares with the last: notes in tune, or failing that, how much of the line was on pitch. */
export function progressText(s, prev) {
  if (prev && s.hits !== prev.hits) return `${s.hits} of ${s.notes} notes now, ${s.hits > prev.hits ? 'up' : 'down'} from ${prev.hits}.`;
  if (prev && Math.abs(s.accuracy - prev.accuracy) >= 3) return `${s.hits} of ${s.notes} notes in tune, ${s.accuracy}% of the line on pitch (${s.accuracy > prev.accuracy ? 'up' : 'down'} from ${prev.accuracy}%).`;
  return `${s.hits} of ${s.notes} notes in tune, ${s.accuracy}% of the line on pitch.`;
}

/**
 * A line as an exercise: hear it (the original recording when `original`, else the guide), then a
 * short breath, then sing it back. In helper mode it plays at 75% speed and the guide sings along.
 * Returns the practice handoff plus `line` (the sung copy's target indices, for phraseStats) and
 * `backingWindow` ([from, to] seconds of the original to play, or null).
 */
export function phraseExercise(p, phrase, { helper = false, original = false } = {}) {
  const k = helper ? 1 / HELPER_SPEED : 1;
  const useOriginal = original && !helper;
  const from = useOriginal ? Math.max(0, phrase.start - 0.15) : null;
  const lead = useOriginal ? phrase.start - from : 0.15;
  const len = (phrase.end - phrase.start) * k;
  const breath = Math.min(2, Math.max(1, (60 / (p.bpm || 100)) * 2)); // about two beats
  const notes = phrase.indices.map((i) => p.targets[i]);
  const at = (n, offset) => ({
    midi: n.midi,
    start: round2(offset + (n.start - phrase.start) * k),
    dur: round2(n.dur * k),
    ...(n.glideTo != null ? { glideTo: n.glideTo } : {}),
    ...(n.lyric ? { lyric: n.lyric } : {}),
  });
  const listen = notes.map((n) => ({ ...at(n, lead), role: 'listen', ...(useOriginal ? { silent: true } : {}) }));
  const sing = notes.map((n) => ({ ...at(n, lead + len + breath), role: 'sing' }));
  return {
    title: `${p.title} — line ${phrase.n}`,
    subtitle: helper ? 'Slower, with the guide singing along. Listen, then sing with it.' : useOriginal ? 'Listen to the singer, then sing the line back on your own.' : 'Listen to the guide, then sing the line back on your own.',
    targets: [...listen, ...sing],
    tolerance: p.tolerance ?? 50,
    bpm: p.bpm || 100,
    focus: 'song',
    guideOnSing: helper,
    sa: p.sa ?? null,
    tanpura: false,
    songKey: `${p.songKey || p.title} · line ${phrase.n}`,
    line: { n: phrase.n, start: phrase.start, end: phrase.end, indices: sing.map((_, j) => listen.length + j) },
    backingWindow: useOriginal ? [from, round2(phrase.end + 0.3)] : null,
  };
}
