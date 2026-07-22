const API = "/api";

const COLORS = [
  "#e8a33d", "#3ea88f", "#d9634f", "#6f8fd9",
  "#c47fd9", "#d9c24f", "#7fd97f", "#d97fa8"
];

let state = {
  habits: [],
  categories: [],
  entriesByDate: {},
  currentYear: null,
  currentMonth: null,
  selectedDate: null,
  selectedColor: COLORS[0],
  selectedFolderColor: COLORS[1],
  editingHabitId: null,
  editingFolderId: null,
  collapsedFolders: new Set(JSON.parse(localStorage.getItem("collapsedFolders") || "[]")),
};

const $ = (sel) => document.querySelector(sel);
const pad2 = (n) => String(n).padStart(2, "0");
const fmtDate = (y, m, d) => `${y}-${pad2(m)}-${pad2(d)}`;

// -------------------------------------------------------------------------
// Auth guard
// -------------------------------------------------------------------------

async function checkAuth() {
  const res = await fetch(`${API}/me`);
  const data = await res.json();
  if (!data.authenticated) {
    window.location.href = "/login.html";
    return false;
  }
  return true;
}

async function logout() {
  await fetch(`${API}/logout`, { method: "POST" });
  window.location.href = "/login.html";
}

// -------------------------------------------------------------------------
// Init
// -------------------------------------------------------------------------

async function init() {
  const ok = await checkAuth();
  if (!ok) return;

  const now = new Date();
  state.currentYear = now.getFullYear();
  state.currentMonth = now.getMonth() + 1;

  buildColorPicker("#colorPicker", (c) => (state.selectedColor = c));
  buildColorPicker("#folderColorPicker", (c) => (state.selectedFolderColor = c));
  bindEvents();

  await loadCategories();
  await loadHabits();
  await loadMonth();
}

function bindEvents() {
  $("#prevMonth").addEventListener("click", () => shiftMonth(-1));
  $("#nextMonth").addEventListener("click", () => shiftMonth(1));
  $("#todayBtn").addEventListener("click", () => {
    const now = new Date();
    state.currentYear = now.getFullYear();
    state.currentMonth = now.getMonth() + 1;
    loadMonth();
  });

  $("#logoutBtn").addEventListener("click", logout);

  $("#addHabitBtn").addEventListener("click", () => openHabitModal());
  $("#closeHabitModal").addEventListener("click", closeHabitModal);
  $("#saveHabitBtn").addEventListener("click", saveHabit);
  $("#deleteHabitBtn").addEventListener("click", deleteHabit);

  $("#addFolderBtn").addEventListener("click", () => openFolderModal());
  $("#closeFolderModal").addEventListener("click", closeFolderModal);
  $("#saveFolderBtn").addEventListener("click", saveFolder);
  $("#deleteFolderBtn").addEventListener("click", deleteFolder);

  $("#closeModal").addEventListener("click", closeDayModal);
  $("#saveDayBtn").addEventListener("click", saveDay);

  document.querySelectorAll(".modal-overlay").forEach((overlay) => {
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) overlay.classList.add("hidden");
    });
  });
}

// -------------------------------------------------------------------------
// Categories ("folders")
// -------------------------------------------------------------------------

async function loadCategories() {
  const res = await fetch(`${API}/categories`);
  state.categories = await res.json();
}

function buildColorPicker(selector, onSelect) {
  const picker = $(selector);
  picker.innerHTML = "";
  COLORS.forEach((c) => {
    const sw = document.createElement("div");
    sw.className = "color-swatch";
    sw.style.background = c;
    sw.dataset.color = c;
    sw.addEventListener("click", () => {
      onSelect(c);
      picker.querySelectorAll(".color-swatch").forEach((s) => s.classList.remove("selected"));
      sw.classList.add("selected");
    });
    picker.appendChild(sw);
  });
}

function openFolderModal(folder) {
  state.editingFolderId = folder ? folder.id : null;
  $("#folderModalTitle").textContent = folder ? "Edit folder" : "New folder";
  $("#folderNameInput").value = folder ? folder.name : "";
  state.selectedFolderColor = folder ? folder.color : COLORS[1];
  document.querySelectorAll("#folderColorPicker .color-swatch").forEach((s) => {
    s.classList.toggle("selected", s.dataset.color === state.selectedFolderColor);
  });
  $("#deleteFolderBtn").classList.toggle("hidden", !folder);
  $("#folderModal").classList.remove("hidden");
  $("#folderNameInput").focus();
}

function closeFolderModal() {
  $("#folderModal").classList.add("hidden");
}

async function saveFolder() {
  const name = $("#folderNameInput").value.trim();
  if (!name) return showToast("Folder name can't be empty");

  const payload = { name, color: state.selectedFolderColor };

  if (state.editingFolderId) {
    await fetch(`${API}/categories/${state.editingFolderId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } else {
    await fetch(`${API}/categories`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  }

  closeFolderModal();
  await loadCategories();
  await loadHabits();
  showToast("Folder saved");
}

async function deleteFolder() {
  if (!state.editingFolderId) return;
  if (!confirm("Delete this folder? Habits inside will move to Uncategorized.")) return;

  await fetch(`${API}/categories/${state.editingFolderId}`, { method: "DELETE" });
  closeFolderModal();
  await loadCategories();
  await loadHabits();
  showToast("Folder deleted");
}

function toggleFolderCollapsed(folderKey) {
  if (state.collapsedFolders.has(folderKey)) {
    state.collapsedFolders.delete(folderKey);
  } else {
    state.collapsedFolders.add(folderKey);
  }
  localStorage.setItem("collapsedFolders", JSON.stringify([...state.collapsedFolders]));
}

// -------------------------------------------------------------------------
// Habits
// -------------------------------------------------------------------------

async function loadHabits() {
  const res = await fetch(`${API}/habits`);
  state.habits = await res.json();
  renderHabitTree();
  populateFolderSelect();
}

function populateFolderSelect() {
  const select = $("#habitFolderSelect");
  select.innerHTML = `<option value="">No folder</option>`;
  state.categories.forEach((c) => {
    const opt = document.createElement("option");
    opt.value = c.id;
    opt.textContent = c.name;
    select.appendChild(opt);
  });
}

function renderHabitTree() {
  const tree = $("#habitTree");
  tree.innerHTML = "";

  if (state.habits.length === 0 && state.categories.length === 0) {
    tree.innerHTML = `<div class="empty-msg">No habits yet — add one above.</div>`;
    return;
  }

  const groups = state.categories.map((c) => ({
    key: `cat-${c.id}`,
    name: c.name,
    color: c.color,
    habits: state.habits.filter((h) => h.category_id === c.id),
  }));

  const uncategorized = state.habits.filter((h) => !h.category_id);
  if (uncategorized.length > 0 || groups.length === 0) {
    groups.push({
      key: "uncategorized",
      name: "Uncategorized",
      color: "#5c6270",
      habits: uncategorized,
    });
  }

  groups.forEach((group) => {
    const collapsed = state.collapsedFolders.has(group.key);

    const wrap = document.createElement("div");
    wrap.className = "folder-group";

    const header = document.createElement("div");
    header.className = "folder-header" + (collapsed ? " collapsed" : "");
    header.innerHTML = `
      <span class="folder-caret">▾</span>
      <span class="folder-dot" style="background:${group.color}"></span>
      <span class="folder-name">${escapeHtml(group.name)}</span>
      <span class="folder-count">${group.habits.length}</span>
    `;
    header.addEventListener("click", () => {
      toggleFolderCollapsed(group.key);
      renderHabitTree();
    });

    if (group.key !== "uncategorized") {
      const cat = state.categories.find((c) => `cat-${c.id}` === group.key);
      header.querySelector(".folder-name").addEventListener("click", (e) => {
        e.stopPropagation();
        openFolderModal(cat);
      });
    }

    const itemsWrap = document.createElement("div");
    itemsWrap.className = "folder-items" + (collapsed ? " collapsed" : "");

    if (group.habits.length === 0) {
      itemsWrap.innerHTML = `<div class="empty-msg" style="font-size:12px;">Empty</div>`;
    } else {
      group.habits.forEach((h) => {
        const item = document.createElement("div");
        item.className = "habit-item";
        item.innerHTML = `<span class="habit-dot" style="background:${h.color}"></span><span class="habit-name">${escapeHtml(h.name)}</span>`;
        item.addEventListener("click", () => openHabitModal(h));
        itemsWrap.appendChild(item);
      });
    }

    wrap.appendChild(header);
    wrap.appendChild(itemsWrap);
    tree.appendChild(wrap);
  });
}

function openHabitModal(habit) {
  state.editingHabitId = habit ? habit.id : null;
  $("#habitModalTitle").textContent = habit ? "Edit habit" : "New habit";
  $("#habitNameInput").value = habit ? habit.name : "";
  state.selectedColor = habit ? habit.color : COLORS[0];
  document.querySelectorAll("#colorPicker .color-swatch").forEach((s) => {
    s.classList.toggle("selected", s.dataset.color === state.selectedColor);
  });
  $("#habitFolderSelect").value = habit && habit.category_id ? habit.category_id : "";
  $("#deleteHabitBtn").classList.toggle("hidden", !habit);
  $("#habitModal").classList.remove("hidden");
  $("#habitNameInput").focus();
}

function closeHabitModal() {
  $("#habitModal").classList.add("hidden");
}

async function saveHabit() {
  const name = $("#habitNameInput").value.trim();
  if (!name) return showToast("Habit name can't be empty");

  const folderVal = $("#habitFolderSelect").value;
  const payload = {
    name,
    color: state.selectedColor,
    category_id: folderVal ? Number(folderVal) : null,
  };

  if (state.editingHabitId) {
    await fetch(`${API}/habits/${state.editingHabitId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } else {
    await fetch(`${API}/habits`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  }

  closeHabitModal();
  await loadHabits();
  await loadMonth();
  showToast("Habit saved");
}

async function deleteHabit() {
  if (!state.editingHabitId) return;
  if (!confirm("Delete this habit? All its logged days will be removed too.")) return;

  await fetch(`${API}/habits/${state.editingHabitId}`, { method: "DELETE" });
  closeHabitModal();
  await loadHabits();
  await loadMonth();
  showToast("Habit deleted");
}

// -------------------------------------------------------------------------
// Calendar / month data
// -------------------------------------------------------------------------

function shiftMonth(delta) {
  let m = state.currentMonth + delta;
  let y = state.currentYear;
  if (m > 12) { m = 1; y += 1; }
  if (m < 1) { m = 12; y -= 1; }
  state.currentMonth = m;
  state.currentYear = y;
  loadMonth();
}

async function loadMonth() {
  const { currentYear: y, currentMonth: m } = state;

  const monthNames = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  $("#monthLabel").textContent = `${monthNames[m - 1]} ${y}`;

  const res = await fetch(`${API}/entries?year=${y}&month=${m}`);
  const entries = await res.json();

  state.entriesByDate = {};
  entries.forEach((e) => {
    if (!state.entriesByDate[e.date]) state.entriesByDate[e.date] = [];
    state.entriesByDate[e.date].push(e);
  });

  await loadStats();
  renderCalendar();
}

async function loadStats() {
  const { currentYear: y, currentMonth: m } = state;
  const res = await fetch(`${API}/stats?year=${y}&month=${m}`);
  const stats = await res.json();

  const list = $("#statsList");
  list.innerHTML = "";
  if (stats.length === 0) {
    list.innerHTML = `<li class="empty-msg">Add habits to see progress.</li>`;
    return;
  }
  stats.forEach((s) => {
    const li = document.createElement("li");
    li.innerHTML = `
      <span style="display:flex;align-items:center;gap:8px;">
        <span class="habit-dot" style="background:${s.color}"></span>${escapeHtml(s.name)}
      </span>
      <span class="stat-count">${s.count}</span>`;
    list.appendChild(li);
  });
}

function renderCalendar() {
  const { currentYear: y, currentMonth: m } = state;
  const grid = $("#calendarGrid");
  grid.innerHTML = "";

  const firstDay = new Date(y, m - 1, 1).getDay();
  const daysInMonth = new Date(y, m, 0).getDate();

  const today = new Date();
  const isCurrentMonth = today.getFullYear() === y && today.getMonth() + 1 === m;

  for (let i = 0; i < firstDay; i++) {
    const empty = document.createElement("div");
    empty.className = "day-cell empty";
    grid.appendChild(empty);
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = fmtDate(y, m, d);
    const cell = document.createElement("div");
    cell.className = "day-cell";
    if (isCurrentMonth && today.getDate() === d) cell.classList.add("today");

    const logs = state.entriesByDate[dateStr] || [];
    const dots = logs
      .filter((l) => l.completed)
      .map((l) => {
        const habit = state.habits.find((h) => h.id === l.habit_id);
        return habit ? `<span class="day-dot" style="background:${habit.color}"></span>` : "";
      })
      .join("");

    cell.innerHTML = `
      <span class="day-number">${d}</span>
      <div class="day-dots">${dots}</div>
    `;

    cell.addEventListener("click", () => openDayModal(dateStr));
    grid.appendChild(cell);
  }
}

// -------------------------------------------------------------------------
// Day modal
// -------------------------------------------------------------------------

async function openDayModal(dateStr) {
  state.selectedDate = dateStr;

  const res = await fetch(`${API}/day/${dateStr}`);
  const data = await res.json();

  const [y, m, d] = dateStr.split("-").map(Number);
  const label = new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: "long", month: "long", day: "numeric", year: "numeric"
  });
  $("#modalDateLabel").textContent = label;
  $("#dayNote").value = data.note || "";

  const checklist = $("#modalHabitChecklist");
  checklist.innerHTML = "";

  if (data.habits.length === 0) {
    checklist.innerHTML = `<div class="empty-msg">No habits yet. Add one from the sidebar first.</div>`;
  } else {
    data.habits.forEach((h) => {
      const log = data.logs.find((l) => l.habit_id === h.id);
      const checked = !!(log && log.completed);

      const row = document.createElement("div");
      row.className = "habit-check-row" + (checked ? " checked" : "");
      row.dataset.habitId = h.id;
      row.innerHTML = `
        <span class="check-circle">✓</span>
        <span class="habit-name">${escapeHtml(h.name)}</span>
        <span class="habit-dot" style="background:${h.color}"></span>
      `;
      row.addEventListener("click", () => {
        row.classList.toggle("checked");
      });
      checklist.appendChild(row);
    });
  }

  $("#dayModal").classList.remove("hidden");
}

function closeDayModal() {
  $("#dayModal").classList.add("hidden");
}

async function saveDay() {
  const dateStr = state.selectedDate;
  const note = $("#dayNote").value;

  const rows = document.querySelectorAll("#modalHabitChecklist .habit-check-row");
  const requests = [];
  rows.forEach((row) => {
    const habitId = Number(row.dataset.habitId);
    const completed = row.classList.contains("checked");
    requests.push(
      fetch(`${API}/entries`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ habit_id: habitId, date: dateStr, completed, note: "" }),
      })
    );
  });

  requests.push(
    fetch(`${API}/day-note`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date: dateStr, note }),
    })
  );

  await Promise.all(requests);
  closeDayModal();
  await loadMonth();
  showToast("Day saved");
}

// -------------------------------------------------------------------------
// Utilities
// -------------------------------------------------------------------------

function showToast(msg) {
  const toast = $("#toast");
  toast.textContent = msg;
  toast.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toast.classList.add("hidden"), 2200);
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

init();
