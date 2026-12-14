import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitPhrases, phraseStats, phraseReport, weakPhrases, phraseAdvice, phraseExercise, progressText, passes, clock, PASS, HELPER_SPEED } from '../public/js/audio/phrases.js';
import { scoreTake } from '../public/js/audio/scoring.js';

const note = (midi, start, dur = 0.6, extra = {}) => ({ midi, start, dur, role: 'sing', ...extra });

// Three lines with breaths between them, and a lone pickup note before the last.
const SONG = [
  note(60, 0.0),
  note(62, 0.7),
  note(64, 1.4),
  note(65, 2.1), // line 1: 0.0–2.7
  note(67, 3.4),
  note(69, 4.1),
  note(67, 4.8),
  note(65, 5.5), // line 2: 3.4–6.1
  note(64, 6.9, 0.3), // pickup, 0.2 s before line 3
  note(62, 7.4),
  note(60, 8.1),
  note(59, 8.8),
  note(60, 9.5, 1.2), // line 3: 6.9–10.7
];

/** Frames at 60 per second: each note sung `off(i)` cents away from its target, or not at all (null). */
function sing(targets, off = () => 0) {
  const frames = [];
  const end = Math.max(...targets.map((t) => t.start + t.dur)) + 0.3;
  for (let t = 0; t < end; t += 1 / 60) {
    const i = targets.findIndex((x) => x.role !== 'listen' && t >= x.start && t < x.start + x.dur);
    const c = i >= 0 ? off(i, t - targets[i].start) : null;
    frames.push({ t, midi: i >= 0 && c != null ? targets[i].midi + c / 100 : null, rms: i >= 0 && c != null ? 0.1 : 0.002 });
  }
  return frames;
}

test('a song splits into lines at the breaths, and a lone pickup joins the line it leads into', () => {
  const lines = splitPhrases(SONG);
  assert.deepEqual(
    lines.map((l) => [l.n, l.start, l.end, l.indices]),
    [
      [1, 0, 2.7, [0, 1, 2, 3]],
      [2, 3.4, 6.1, [4, 5, 6, 7]],
      [3, 6.9, 10.7, [8, 9, 10, 11, 12]],
    ],
  );
  const withListen = [{ midi: 60, start: 0, dur: 2, role: 'listen' }, ...SONG.map((n) => ({ ...n, start: n.start + 3 }))];
  assert.deepEqual(splitPhrases(withListen)[0].indices, [1, 2, 3, 4], 'listen notes are not lines');
  const long = Array.from({ length: 30 }, (_, i) => note(60 + (i % 5), i * 0.5, 0.45));
  assert.ok(splitPhrases(long).every((l) => l.end - l.start <= 6.01), 'a line without breaths is cut to 6 s or less');
  // Without breaths, a long line breaks after its longest note.
  const legato = [note(60, 0, 0.9), note(62, 1, 0.9), note(64, 2, 0.9), note(65, 3, 1.75), note(67, 5, 0.9), note(65, 6, 0.9), note(64, 7, 0.9)];
  assert.deepEqual(splitPhrases(legato).map((l) => l.indices), [[0, 1, 2, 3], [4, 5, 6]]);
  assert.deepEqual(splitPhrases([note(60, 0, 3)]).map((l) => l.indices), [[0]], 'one long note is still a line');
  assert.deepEqual(splitPhrases([note(60, 0, 4), note(62, 4.1, 4)]).map((l) => l.indices), [[0], [1]], 'two long notes past the limit are cut too');
  assert.deepEqual(splitPhrases([]), []);
  assert.equal(clock(75.4), '1:15');
});

test('each line gets its own numbers, and the weak ones come back with what went wrong', () => {
  const lines = splitPhrases(SONG);
  // Line 1 in tune; line 2 flat (one note badly); line 3 mostly not sung.
  const off = (i) => (i <= 3 ? 5 : i <= 7 ? (i === 6 ? -90 : -35) : i === 8 || i === 12 ? 0 : null);
  const result = scoreTake(sing(SONG, off), SONG, { focus: 'song' });
  const report = phraseReport(result, lines);
  assert.equal(report.length, 3);
  assert.equal(report[0].passed, true);
  assert.equal(report[0].hits, 4);
  assert.equal(report[1].passed, false);
  assert.ok(report[1].meanCents <= -30, `${report[1].meanCents}`);
  assert.equal(report[1].worst.midi, 67);
  assert.equal(report[1].worst.start, 4.8);
  assert.ok(report[1].worst.cents <= -80);
  assert.equal(report[2].passed, false);
  assert.ok(report[2].voiced < 50);
  assert.deepEqual(
    weakPhrases(report).map((s) => s.n),
    [2, 3],
    'weak lines in song order',
  );
  assert.deepEqual(
    weakPhrases(report, { max: 1 }).map((s) => s.n),
    [3],
    'the worst first when there is room for only one',
  );
  assert.equal(phraseStats(result, { n: 9, start: 0, end: 1, indices: [99] }), null);
});

test('a line passes when most of it is in tune and few notes are missed', () => {
  assert.equal(passes({ accuracy: PASS.accuracy, notes: 5, hits: 4 }), true);
  assert.equal(passes({ accuracy: 90, notes: 5, hits: 3 }), false, 'two of five missed');
  assert.equal(passes({ accuracy: 60, notes: 5, hits: 5 }), false);
  assert.equal(passes({ accuracy: 80, notes: 3, hits: 2 }), false, 'a short line needs every note');
  assert.equal(passes(null), false);
});

test('advice names the problem, the hardest note and where it is', () => {
  const label = (m) => `N${m}`;
  const flat = phraseAdvice({ n: 2, notes: 4, hits: 1, accuracy: 30, voiced: 90, meanCents: -42, scoops: 0, worst: { midi: 67, start: 4.8, sung: true, cents: -88 }, passed: false }, { label, when: clock });
  assert.match(flat.tips[0], /42¢ flat/);
  assert.match(flat.tips[1], /hardest note is N67 at 0:04: about 88¢ flat, so aim higher/);
  assert.match(flat.headline, /1 of 4 notes in tune · 30%/);
  const sharp = phraseAdvice({ notes: 4, hits: 2, accuracy: 50, voiced: 90, meanCents: 30, scoops: 3, worst: null, passed: false }, { label });
  assert.match(sharp.tips[0], /30¢ sharp/);
  assert.match(sharp.tips[1], /slid up into 3 notes/);
  const quiet = phraseAdvice({ notes: 5, hits: 1, accuracy: 10, voiced: 20, meanCents: 0, scoops: 0, worst: { midi: 60, start: 9.5, sung: false, cents: null }, passed: false }, { label });
  assert.match(quiet.tips[0], /sang only part of this line/);
  assert.equal(quiet.tips.length, 1, 'no "skipped a note" on top of "sang only part"');
  const skipped = phraseAdvice({ notes: 5, hits: 4, accuracy: 70, voiced: 80, meanCents: 0, scoops: 0, worst: { midi: 64, start: 6.9, sung: false, cents: null }, passed: false }, { label, when: clock });
  assert.match(skipped.tips[0], /skipped N64 at 0:06/);
  assert.equal(phraseAdvice({ notes: 4, hits: 4, accuracy: 90, voiced: 95, meanCents: 3, scoops: 0, worst: null, passed: true }).tips.length, 0);
});

test('a line becomes "hear it, then sing it back", with the original singer when there is a track', () => {
  const p = { title: 'Song', songKey: 'song-1', targets: SONG, tolerance: 50, bpm: 120, sa: 60, backing: {} };
  const line2 = splitPhrases(SONG)[1];
  const ex = phraseExercise(p, line2, { original: true });
  const listen = ex.targets.filter((t) => t.role === 'listen');
  const singBack = ex.targets.filter((t) => t.role === 'sing');
  assert.equal(listen.length, 4);
  assert.equal(singBack.length, 4);
  assert.ok(listen.every((t) => t.silent), 'the singer is heard, not the guide');
  assert.equal(listen[0].start, 0.15);
  assert.deepEqual(ex.backingWindow, [3.25, 6.4]);
  assert.equal(singBack[0].start, 0.15 + 2.7 + 1, 'after the line and two beats of breath');
  assert.equal(ex.guideOnSing, false);
  assert.deepEqual(ex.line.indices, [4, 5, 6, 7]);
  assert.deepEqual(
    singBack.map((t) => t.midi),
    line2.indices.map((i) => SONG[i].midi),
    'the sung-back notes are the line’s own notes',
  );
  assert.deepEqual(
    listen.map((t) => t.midi),
    line2.indices.map((i) => SONG[i].midi),
  );
  assert.equal(ex.songKey, 'song-1 · line 2');
  assert.equal(phraseExercise(p, splitPhrases(SONG)[0], { original: true }).backingWindow[0], 0, 'never before the start of the track');

  const helper = phraseExercise(p, line2, { helper: true, original: true });
  assert.equal(helper.backingWindow, null);
  assert.equal(helper.guideOnSing, true);
  assert.ok(helper.targets.every((t) => !t.silent));
  const hs = helper.targets.filter((t) => t.role === 'sing');
  assert.equal(HELPER_SPEED, 0.75);
  assert.equal(Math.round((hs[1].start - hs[0].start) * 100) / 100, 0.93, '0.7 s apart at 75% speed');
  assert.equal(Math.round(hs[0].dur * 100) / 100, 0.8, 'notes held 1/0.75 as long');
  assert.equal(phraseExercise({ ...p, backing: null }, line2).backingWindow, null);

  // Sing the line back in tune: it scores and passes against the exercise's own line.
  const r = scoreTake(sing(ex.targets), ex.targets, { focus: 'song' });
  const s = phraseStats(r, ex.line);
  assert.equal(s.notes, 4);
  assert.equal(s.passed, true);
});

test('each try is compared with the last: notes in tune, else how much of the line was on pitch', () => {
  const s = (hits, accuracy) => ({ hits, notes: 6, accuracy });
  assert.equal(progressText(s(4, 60), s(2, 55)), '4 of 6 notes now, up from 2.');
  assert.equal(progressText(s(2, 40), s(3, 55)), '2 of 6 notes now, down from 3.');
  assert.equal(progressText(s(3, 58), s(3, 41)), '3 of 6 notes in tune, 58% of the line on pitch (up from 41%).');
  assert.equal(progressText(s(3, 40), s(3, 52)), '3 of 6 notes in tune, 40% of the line on pitch (down from 52%).');
  assert.equal(progressText(s(3, 42), s(3, 41)), '3 of 6 notes in tune, 42% of the line on pitch.', 'a point or two is noise');
  assert.equal(progressText(s(3, 42), null), '3 of 6 notes in tune, 42% of the line on pitch.');
});
