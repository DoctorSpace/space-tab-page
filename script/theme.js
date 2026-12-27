const STORAGE_KEY = "space_tab_theme_colors";
const COLOR_LABELS = {
  background: "Фон страницы",
  surface: "Панели и окна",
  text: "Основной текст",
  muted: "Вторичный текст",
  border: "Рамки и разделители",
  shadow: "Тени и затемнение",
  accent: "Акцент и ссылки",
  success: "Успех",
  warning: "Внимание",
  danger: "Ошибки",
  violet: "Фиолетовый",
  teal: "Бирюзовый",
  pink: "Розовый"
};
const roles = Object.keys(COLOR_LABELS);
const root = document.documentElement;
const hexColor = /^#[\da-f]{6}$/i;

export function getThemeColor(role) {
  return getComputedStyle(root).getPropertyValue(`--theme-${role}`).trim();
}

const defaults = Object.fromEntries(roles.map((role) => [role, getThemeColor(role)]));
const palettes = [
  { name: "По умолчанию", colors: defaults },
  { name: "Графит", colors: { ...defaults, background: "#15181e", surface: "#252a32", accent: "#a1b3c9" } },
  { name: "Индиго", colors: { ...defaults, background: "#121628", surface: "#202942", accent: "#99abe0" } },
  { name: "Лес", colors: {
    ...defaults, background: "#101b1e", surface: "#1d2e31",
    accent: "#59c59a", success: "#8aca80", teal: "#50bfc1"
  } }
];

function readColors() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return Object.fromEntries(roles.map((role) => {
      const color = stored?.[role];
      return [role, typeof color === "string" && hexColor.test(color) ? color : defaults[role]];
    }));
  } catch {
    return defaults;
  }
}

function applyColors(colors) {
  roles.forEach((role) => root.style.setProperty(`--theme-${role}`, colors[role]));
}

const dialog = document.getElementById("theme-settings");
const form = dialog.querySelector("form");
const error = dialog.querySelector("#theme-settings-error");
const paletteList = form.querySelector(".theme-settings__presets");
paletteList.innerHTML = palettes.map(({ name, colors }) => `
  <button class="theme-settings__preset" type="button" aria-pressed="false">
    <span class="theme-settings__swatches" aria-hidden="true">
      ${[colors.background, colors.surface, colors.accent].map((color) => `<i style="background-color:${color}"></i>`).join("")}
    </span>
    ${name}
  </button>
`).join("");
const paletteButtons = paletteList.querySelectorAll("button");
paletteButtons.forEach((button, index) => {
  button.addEventListener("click", () => previewColors(palettes[index].colors));
});

dialog.querySelector(".theme-settings__colors").innerHTML = roles.map((role) => `
  <label class="theme-settings__color">
    <input type="color" name="${role}">
    <span>${COLOR_LABELS[role]}</span>
    <code aria-hidden="true"></code>
  </label>
`).join("");

function updateSwatch(input) {
  input.parentElement.querySelector("code").textContent = input.value.toUpperCase();
}

function updatePaletteSelection() {
  paletteButtons.forEach((button, index) => {
    const { colors } = palettes[index];
    const selected = roles.every((role) => form.elements.namedItem(role).value === colors[role]);
    button.setAttribute("aria-pressed", String(selected));
  });
}

function previewColors(colors) {
  roles.forEach((role) => {
    const input = form.elements.namedItem(role);
    input.value = colors[role];
    updateSwatch(input);
  });
  applyColors(colors);
  updatePaletteSelection();
}

export function openThemeSettings() {
  error.textContent = "";
  previewColors(readColors());
  dialog.showModal();
}

form.addEventListener("input", (event) => {
  const { name, value } = event.target;
  if (Object.hasOwn(COLOR_LABELS, name) && hexColor.test(value)) {
    root.style.setProperty(`--theme-${name}`, value);
    updateSwatch(event.target);
    updatePaletteSelection();
  }
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  try {
    const colors = Object.fromEntries(
      [...new FormData(form)].filter(([role, color]) => color !== defaults[role])
    );
    localStorage.setItem(STORAGE_KEY, JSON.stringify(colors));
  } catch {
    error.textContent = "Не удалось сохранить цвета. Попробуйте ещё раз.";
    return;
  }
  dialog.close();
});

form.querySelector("[data-close-colors]").addEventListener("click", () => dialog.close());
dialog.addEventListener("close", () => applyColors(readColors()));
window.addEventListener("storage", (event) => {
  if (!dialog.open && event.storageArea === localStorage && (event.key === STORAGE_KEY || event.key === null)) {
    applyColors(readColors());
  }
});

applyColors(readColors());
