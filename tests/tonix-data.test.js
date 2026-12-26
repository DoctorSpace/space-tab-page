import assert from "node:assert/strict";
import { test } from "node:test";
import { getTonixStreak, isTonixPlanned, parseTonixFile } from "../script/tonix-data.js";

// 2026-12-21 — понедельник
const habit = (id, weekday, streak = 0, lastCompleted) => ({ id, schedule: [weekday], streak, lastCompleted });
const set = (habitId, day, reps = 10) => ({ habitId, reps, completedAt: `${day}T12:00:00` });
const parse = (habits, sets = []) => parseTonixFile({ version: 1, habits, sets });

test("засчитываются только завершённые тренировки, один раз за день", () => {
  const { days } = parse(
    [habit("a", 1, 2, "2026-12-21"), habit("b", 3)],
    [
      set("a", "2026-12-14"),
      set("a", "2026-12-21"),
      set("a", "2026-12-21"),
      set("a", "2026-12-18", 0),
      set("a", "2026-12-22"),
      set("b", "2026-12-16")
    ]
  );
  assert.deepEqual(days, ["2026-12-14", "2026-12-21"]);
});

test("серию рвёт пропуск по расписанию, но не отдых и не новый план", () => {
  const { habits } = parse([habit("a", 1, 4, "2026-12-21"), habit("b", 3)]);
  assert.equal(getTonixStreak(habits, new Date(2026, 11, 23)), 4);
  assert.equal(getTonixStreak(habits, new Date(2026, 11, 24)), 0);
  habits[1].scheduledSince = "2026-12-24";
  assert.equal(getTonixStreak(habits, new Date(2026, 11, 24)), 4);
  assert.equal(getTonixStreak(parse([habit("a", 1)]).habits), 0);
});

test("тренировка ждёт только в день по расписанию", () => {
  const { habits } = parse([habit("a", 1)]);
  assert.equal(isTonixPlanned(habits, new Date(2026, 11, 21)), true);
  assert.equal(isTonixPlanned(habits, new Date(2026, 11, 22)), false);
});

test("чужой формат не принимается", () => {
  assert.throws(() => parseTonixFile({ version: 2, habits: [], sets: [] }));
  assert.throws(() => parseTonixFile(null));
});
