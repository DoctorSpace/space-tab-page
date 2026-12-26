function dayKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isScheduled(habit, date) {
  return habit.schedule.includes(date.getDay()) && dayKey(date) >= habit.scheduledSince;
}

export function parseTonixFile(file) {
  if (file?.version !== 1 || !Array.isArray(file.habits) || !Array.isArray(file.sets)) {
    throw new Error("tonix.json: неизвестный формат");
  }

  const lastCompleted = new Map(file.habits.map((habit) => [habit.id, habit.lastCompleted || ""]));
  // shortcut: Tonix хранит только последний завершённый день тренировки, брошенный раньше него день засчитается; нужна точность — хранить в Tonix все завершённые дни
  const days = file.sets
    .filter((set) => set.reps > 0)
    .map((set) => ({ day: dayKey(new Date(set.completedAt)), last: lastCompleted.get(set.habitId) || "" }))
    .filter(({ day, last }) => day <= last)
    .map(({ day }) => day);

  return {
    days: [...new Set(days)],
    habits: file.habits.map((habit) => ({
      schedule: Array.isArray(habit.schedule) ? habit.schedule : [],
      scheduledSince: habit.scheduledSince || "",
      streak: Number(habit.streak) || 0,
      lastCompleted: habit.lastCompleted || ""
    }))
  };
}

// Правило Tonix: серию рвёт пропущенный день по расписанию, но не день отдыха
export function getTonixStreak(habits, now = new Date()) {
  const last = habits.reduce(
    (best, habit) => (habit.lastCompleted > (best?.lastCompleted || "") ? habit : best),
    null
  );
  if (!last) return 0;

  const today = dayKey(now);
  const day = new Date(`${last.lastCompleted}T00:00:00`);
  day.setDate(day.getDate() + 1);
  while (dayKey(day) < today) {
    if (habits.some((habit) => isScheduled(habit, day))) return 0;
    day.setDate(day.getDate() + 1);
  }
  return last.streak;
}

export function isTonixPlanned(habits, now = new Date()) {
  return habits.some((habit) => isScheduled(habit, now));
}
