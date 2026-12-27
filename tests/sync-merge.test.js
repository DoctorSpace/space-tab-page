import assert from "node:assert/strict";
import { test } from "node:test";
import { findBase, isSame, mergeState } from "../script/sync-merge.js";
import { ensureLinkIds } from "../script/links-data.js";

const local = { prefer: "local" };
const merge = (base, own, other, options = local) => mergeState(base, own, other, options);
const note = (id, text, updatedAt, extra = {}) => ({ id, title: id, text, createdAt: 1, updatedAt, ...extra });

test("разные правки с двух устройств складываются", () => {
  const base = { notes: [note("a", "1", 1)], habits: { habits: [{ id: 1, name: "Спорт" }], checked: {} } };
  const own = { notes: [note("b", "новая", 5), note("a", "1", 1)], habits: base.habits };
  const other = { notes: base.notes, habits: { ...base.habits, checked: { "1_2026-12-28": true } } };
  const merged = merge(base, own, other);
  assert.deepEqual(merged.notes.map(({ id }) => id), ["b", "a"]);
  assert.equal(merged.habits.checked["1_2026-12-28"], true);
});

test("удаление доходит до второго устройства, но правка важнее удаления", () => {
  const base = { notes: [note("a", "1", 1), note("b", "1", 1)] };
  assert.deepEqual(merge(base, base, { notes: [base.notes[1]] }).notes, [base.notes[1]]);
  assert.deepEqual(merge(base, { notes: [base.notes[1]] }, base).notes, [base.notes[1]]);
  const edited = { notes: [note("a", "2", 3), base.notes[1]] };
  assert.deepEqual(merge(base, { notes: [base.notes[1]] }, edited).notes, edited.notes);
});

test("заметка, изменённая в двух местах, остаётся в обоих вариантах", () => {
  const base = { notes: [note("a", "1", 1)] };
  const own = { notes: [note("a", "мой", 5)] };
  const other = { notes: [note("a", "чужой", 9)] };
  const merged = merge(base, own, other);
  assert.deepEqual(merged.notes.map(({ text }) => text), ["чужой", "мой"]);
  assert.deepEqual(merge(base, own, merged), merged);
  assert.equal(merge(base, { notes: [note("a", "1", 1, { done: true })] }, other).notes.length, 1);
});

test("разные поля одной записи не мешают друг другу", () => {
  const entry = { date: "2026-12-28", weight: null, waist: null, fat: null };
  const metrics = (extra) => ({ bodyMetrics: { goals: {}, entries: [{ ...entry, ...extra }] } });
  const merged = merge({ bodyMetrics: { goals: {}, entries: [] } }, metrics({ waist: 85 }), metrics({ weight: 80 }));
  assert.deepEqual(merged.bodyMetrics.entries, [{ ...entry, weight: 80, waist: 85 }]);
});

test("порядок берётся там, где его меняли", () => {
  const list = (...ids) => ({ noteGroupOrder: ids });
  assert.deepEqual(merge(list("a", "b", "c"), list("c", "a", "b"), list("a", "b", "x", "c")).noteGroupOrder, ["c", "a", "b", "x"]);
  assert.deepEqual(merge(list("a", "b"), list("a", "b", "y"), list("b", "a")).noteGroupOrder, ["b", "y", "a"]);
});

test("пустое новое устройство ничего не затирает", () => {
  const other = { notes: [note("a", "1", 1)], finance: { accounts: [{ id: "x" }] } };
  assert.deepEqual(merge(undefined, {}, other), other);
});

test("без общей истории ничего не удаляется", () => {
  const base = { notes: [note("a", "1", 1)] };
  assert.equal(merge(base, base, { notes: [] }, { prefer: "local", keep: true }).notes.length, 1);
});

test("затёртая запись находится по истории версий", () => {
  const meta = { rev: "2a", data: "2a", parent: { rev: "1", data: "1" } };
  assert.deepEqual(findBase(meta, { rev: "3", history: ["1", "2a"] }), { base: "2a" });
  assert.deepEqual(findBase(meta, { rev: "2b", history: ["1"] }), { base: "1" });
  assert.deepEqual(findBase(meta, { rev: undefined, history: [] }), { base: "2a", keep: true });
  assert.deepEqual(findBase(null, { rev: "1", history: [] }), {});
});

test("у старых ссылок на всех устройствах получаются одинаковые id", () => {
  const legacy = () => ({ default: [{ title: "A", items: [{ link: "x" }, { link: "x" }] }], work: [{ title: "A", items: [] }] });
  const first = ensureLinkIds(legacy());
  assert.deepEqual(first, ensureLinkIds(legacy()));
  const ids = [first.default[0].id, first.work[0].id, ...first.default[0].items.map(({ id }) => id)];
  assert.equal(new Set(ids).size, 4);
  first.default[0].title = "B";
  assert.equal(ensureLinkIds(first).default[0].id, ids[0]);
});

test("порядок ключей не считается изменением", () => {
  assert.equal(isSame({ a: 1, b: [{ c: 1, d: 2 }] }, { b: [{ d: 2, c: 1 }], a: 1 }), true);
});
