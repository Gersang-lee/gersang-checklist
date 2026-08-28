(() => {
  "use strict";
  const STORAGE_KEY = "gersang-daily-data-v2";
  const LEGACY_STORAGE_KEY = ["sang", "log-data-v1"].join("");
  const HISTORY_LIMIT = 90;
  const DEFAULT_ACTIVE_DAILY = new Set(["접속 시간", "퀘스트", "추천 장부 갱신"]);
  const PRESETS = [
    "접속 시간", "퀘스트", "추천 장부 갱신", "정령 탐색", "주사위 굴리기", "점괘 보기",
    "아이템 획득", "이벤트 아이템 획득", "웹 이벤트 체크", "시나리오 수행"
  ].map(name => ({ name, type: "daily", active: DEFAULT_ACTIVE_DAILY.has(name) })).concat(
    ["무도장", "혈투의 전장", "설화", "주간 퀘스트", "상단 퀘스트"].map(name => ({ name, type: "weekly", active: true }))
  );
  const OLD_PRESET_NAMES = new Set(["상단 행수", "일일 도전", "길드 임무", "출석 보상", "상점 확인", "주간 콘텐츠", "육의전 확인"]);
  const dateFormatter = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", weekday: "short" });
  const historyDateFormatter = new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "long", day: "numeric", weekday: "short" });
  const $ = selector => document.querySelector(selector);
  const elements = {
    todayLabel: $("#todayLabel"), todayView: $("#todayView"), historyView: $("#historyView"), noticeView: $("#noticeView"),
    monthEndAlert: $("#monthEndAlert"), monthEndMessage: $("#monthEndMessage"),
    editModeButton: $("#editModeButton"),
    viewTabs: [...document.querySelectorAll(".view-tab")], historyList: $("#historyList"), historyEmpty: $("#historyEmpty"),
    dailyTaskList: $("#dailyTaskList"), weeklyTaskList: $("#weeklyTaskList"), dailyEmpty: $("#dailyEmpty"), weeklyEmpty: $("#weeklyEmpty"),
    taskTemplate: $("#taskTemplate"), addButtons: [...document.querySelectorAll("[data-add-type]")],
    taskDialog: $("#taskDialog"), taskForm: $("#taskForm"), dialogTitle: $("#dialogTitle"), taskId: $("#taskId"),
    taskName: $("#taskName"), taskType: $("#taskType"), closeButton: $(".close-button"),
    cancelButton: $(".cancel-button"), submitButton: $(".submit-button"),
    confirmDialog: $("#confirmDialog"), confirmCancel: $(".confirm-cancel"), confirmDelete: $(".confirm-delete"),
    toast: $("#toast"), toastText: $("#toast span")
  };
  let state = loadState();
  let pendingDeleteId = null;
  let toastTimer = null;
  let editMode = false;
  let draggedTaskId = null;

  function localDateKey(date = new Date()) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }
  function localWeekKey(date = new Date()) {
    const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    const day = monday.getDay() || 7;
    monday.setDate(monday.getDate() - day + 1);
    return localDateKey(monday);
  }
  function createId() {
    return window.crypto?.randomUUID ? window.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }
  function starterTasks() {
    return PRESETS.map(preset => ({ id: createId(), ...preset, completed: { 1: false, 2: false, 3: false } }));
  }
  function normalizeTasks(tasks, version) {
    const valid = tasks.filter(task => task && typeof task.name === "string" && task.name.trim());
    if (version >= 3) return valid.map(task => ({
      id: typeof task.id === "string" ? task.id : createId(), name: task.name.trim().slice(0, 40),
      type: task.type === "weekly" ? "weekly" : "daily", active: task.active !== false,
      completed: { 1: Boolean(task.completed?.[1]), 2: Boolean(task.completed?.[2]), 3: Boolean(task.completed?.[3]) }
    }));
    const merged = new Map();
    valid.forEach(task => {
      const name = task.name.trim().slice(0, 40); const key = name.toLowerCase(); const client = [1, 2, 3].includes(Number(task.client)) ? Number(task.client) : 1;
      if (!merged.has(key)) merged.set(key, { id: createId(), name, type: task.type === "weekly" ? "weekly" : "daily", active: true, completed: { 1: false, 2: false, 3: false } });
      merged.get(key).completed[client] = Boolean(task.completed);
    });
    return [...merged.values()];
  }
  function loadState() {
    const today = localDateKey();
    try {
      const raw = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_STORAGE_KEY);
      if (!raw) return { version: 5, date: today, week: localWeekKey(), tasks: starterTasks(), history: [] };
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.tasks)) return { version: 5, date: today, week: localWeekKey(), tasks: starterTasks(), history: [] };
      const normalized = normalizeTasks(parsed.tasks, parsed.version);
      const tasks = parsed.version >= 4 ? normalized : [
        ...normalized.filter(task => !OLD_PRESET_NAMES.has(task.name)),
        ...PRESETS.filter(preset => !normalized.some(task => task.name === preset.name)).map(preset => ({ id: createId(), ...preset, active: true, completed: { 1: false, 2: false, 3: false } }))
      ];
      if (parsed.version < 5) {
        const dailyQuest = tasks.find(task => task.name === "일일 퀘스트" && task.type === "daily");
        if (dailyQuest) dailyQuest.name = "퀘스트";
        tasks.filter(task => task.type === "daily" && PRESETS.some(preset => preset.type === "daily" && preset.name === task.name))
          .forEach(task => { task.active = DEFAULT_ACTIVE_DAILY.has(task.name); });
      }
      PRESETS.forEach(preset => { if (!tasks.some(task => task.name === preset.name && task.type === preset.type)) tasks.push({ id: createId(), ...preset, completed: { 1: false, 2: false, 3: false } }); });
      return { version: 5, date: typeof parsed.date === "string" ? parsed.date : today, week: typeof parsed.week === "string" ? parsed.week : localWeekKey(), tasks, history: Array.isArray(parsed.history) ? parsed.history.slice(0, HISTORY_LIMIT) : [] };
    } catch (error) {
      console.warn("저장 데이터를 불러오지 못했습니다.", error);
      return { version: 5, date: today, week: localWeekKey(), tasks: starterTasks(), history: [] };
    }
  }
  function snapshot(date = state.date, tasks = state.tasks) {
    const completedTasks = tasks.filter(task => task.active).flatMap(task => [1, 2, 3]
      .filter(client => task.completed[client])
      .map(client => ({ name: task.name, type: task.type, completed: true, client })));
    if (!completedTasks.length) {
      state.history = state.history.filter(item => item.date !== date);
      return;
    }
    const record = { date, tasks: completedTasks };
    state.history = [record, ...state.history.filter(item => item.date !== date)].sort((a, b) => b.date.localeCompare(a.date)).slice(0, HISTORY_LIMIT);
  }
  function saveState(message, updateToday = true) {
    if (updateToday && state.date === localDateKey()) snapshot();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      if (message) showToast(message);
    } catch (error) {
      console.error("데이터를 저장하지 못했습니다.", error);
      showToast("저장 공간을 확인해 주세요.");
    }
  }
  function resetIfNewDay(notify = false) {
    const today = localDateKey();
    const week = localWeekKey();
    if (state.date === today && state.week === week) return false;
    if (state.date !== today) snapshot(state.date, state.tasks);
    const newDay = state.date !== today;
    const newWeek = state.week !== week;
    state.date = today; state.week = week;
    state.tasks = state.tasks.map(task => ({ ...task, completed: (newDay && task.type === "daily") || (newWeek && task.type === "weekly") ? { 1: false, 2: false, 3: false } : task.completed }));
    snapshot();
    saveState(notify ? "새 날짜가 시작되어 완료 상태를 초기화했어요." : "", false);
    return true;
  }
  function render() {
    resetIfNewDay();
    elements.todayLabel.textContent = dateFormatter.format(new Date());
    renderMonthEndAlert();
    renderTasks(); renderHistory();
  }
  function renderMonthEndAlert(date = new Date()) {
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    const daysLeft = lastDay - date.getDate();
    const visible = daysLeft >= 0 && daysLeft <= 5;
    elements.monthEndAlert.hidden = !visible;
    if (!visible) return;
    const month = date.getMonth() + 1;
    const fullMessage = daysLeft === 0
      ? `오늘이 ${month}월의 마지막 날이에요. 월간 숙제와 보상을 확인하세요.`
      : `${month}월이 ${daysLeft}일 뒤에 끝나요. 놓친 월간 일정이 없는지 확인하세요.`;
    elements.monthEndMessage.textContent = daysLeft === 0 ? `${month}월 오늘 종료` : `${month}월 종료 D-${daysLeft}`;
    elements.monthEndAlert.title = fullMessage;
  }
  function renderTasks() {
    elements.dailyTaskList.replaceChildren(); elements.weeklyTaskList.replaceChildren();
    state.tasks.filter(task => editMode || task.active).forEach(task => {
      const item = elements.taskTemplate.content.firstElementChild.cloneNode(true);
      item.dataset.id = task.id;
      item.querySelector(".drag-handle").draggable = editMode;
      item.classList.toggle("is-inactive", !task.active);
      item.classList.toggle("all-complete", [1, 2, 3].every(client => task.completed[client]));
      item.querySelectorAll(".task-check").forEach(check => {
        const client = Number(check.dataset.client); const completed = task.completed[client];
        check.classList.toggle("is-complete", completed); check.setAttribute("aria-pressed", String(completed));
        check.setAttribute("aria-label", `${task.name} ${client}클라 ${completed ? "미완료로 변경" : "완료로 변경"}`);
      });
      item.querySelector("h3").textContent = task.name;
      const toggle = item.querySelector(".active-toggle-button");
      toggle.textContent = task.active ? "비활성" : "활성화";
      toggle.setAttribute("aria-label", `${task.name} ${task.active ? "비활성화" : "활성화"}`);
      item.querySelectorAll(".task-check").forEach(check => { check.disabled = !task.active; });
      (task.type === "weekly" ? elements.weeklyTaskList : elements.dailyTaskList).append(item);
    });
    elements.dailyEmpty.hidden = state.tasks.some(task => task.type === "daily" && (editMode || task.active));
    elements.weeklyEmpty.hidden = state.tasks.some(task => task.type === "weekly" && (editMode || task.active));
  }
  function renderHistory() {
    elements.historyList.replaceChildren();
    const records = state.history
      .map(record => ({ ...record, tasks: (Array.isArray(record.tasks) ? record.tasks : []).filter(task => task.completed) }))
      .filter(record => record.tasks.length)
      .sort((a, b) => b.date.localeCompare(a.date));
    elements.historyEmpty.hidden = records.length > 0;
    records.forEach(record => {
      const card = document.createElement("article"); card.className = "history-card";
      const allTasks = Array.isArray(record.tasks) ? record.tasks : [];
      const parsedDate = new Date(`${record.date}T00:00:00`);
      card.innerHTML = '<div class="history-date"><h2></h2></div><div class="history-clients"></div>';
      card.querySelector("h2").textContent = record.date === localDateKey() ? `오늘 · ${dateFormatter.format(parsedDate)}` : historyDateFormatter.format(parsedDate);
      const clients = card.querySelector(".history-clients");
      [1, 2, 3].forEach(client => {
        const clientTasks = allTasks.filter(task => Number(task.client) === client);
        if (!clientTasks.length) return;
        const section = document.createElement("section");
        section.className = "history-client";
        section.innerHTML = `<div class="history-client-head"><span>${client}클라</span></div>`;
        clientTasks.forEach(task => { const row = document.createElement("div"); row.className = "history-task done"; row.textContent = `${task.type === "weekly" ? "[주간] " : ""}${task.name}`; section.append(row); });
        clients.append(section);
      });
      elements.historyList.append(card);
    });
  }
  function switchView(view) {
    if (view !== "today" && editMode) toggleEditMode(false);
    elements.todayView.hidden = view !== "today";
    elements.historyView.hidden = view !== "history";
    elements.noticeView.hidden = view !== "notice";
    elements.viewTabs.forEach(tab => { const active = tab.dataset.view === view; tab.classList.toggle("is-active", active); tab.setAttribute("aria-pressed", String(active)); });
    if (view === "history") renderHistory();
  }
  function toggleEditMode(force) {
    editMode = typeof force === "boolean" ? force : !editMode;
    document.body.classList.toggle("edit-mode", editMode);
    elements.editModeButton.classList.toggle("is-active", editMode);
    elements.editModeButton.setAttribute("aria-pressed", String(editMode));
    elements.editModeButton.querySelector("span").textContent = editMode ? "편집 완료" : "목록 편집";
    if (editMode) switchView("today");
    renderTasks();
  }
  function openTaskDialog(task = null, type = "daily") {
    elements.taskForm.reset(); elements.taskId.value = task?.id ?? ""; elements.taskName.value = task?.name ?? ""; elements.taskType.value = task?.type ?? "daily";
    if (!task) elements.taskType.value = type;
    elements.taskForm.classList.toggle("is-adding", !task);
    elements.dialogTitle.textContent = task ? "숙제 수정" : `${type === "weekly" ? "주간" : "일일"} 숙제 추가`; elements.submitButton.textContent = task ? "수정하기" : "추가하기";
    elements.taskDialog.showModal(); requestAnimationFrame(() => elements.taskName.focus());
  }
  function submitTask(event) {
    event.preventDefault(); const name = elements.taskName.value.trim(); const type = elements.taskType.value === "weekly" ? "weekly" : "daily"; if (!name) return elements.taskName.focus();
    const task = state.tasks.find(item => item.id === elements.taskId.value);
    if (task) {
      Object.assign(task, { name, type });
    } else state.tasks.push({ id: createId(), name, type, active: true, completed: { 1: false, 2: false, 3: false } });
    elements.taskDialog.close(); saveState(task ? "숙제를 수정했어요." : "숙제를 추가했어요."); render();
  }
  function handleTaskAction(event) {
    const item = event.target.closest(".task-item"); const task = item && state.tasks.find(entry => entry.id === item.dataset.id); if (!task) return;
    if (event.target.closest(".task-check")) {
      const client = Number(event.target.closest(".task-check").dataset.client); task.completed[client] = !task.completed[client];
      saveState(task.completed[client] ? `${client}클라 완료로 기록했어요.` : `${client}클라 미완료로 변경했어요.`); render();
    }
    else if (event.target.closest(".active-toggle-button")) { task.active = !task.active; saveState(task.active ? "숙제를 활성화했어요." : "숙제를 비활성화했어요."); renderTasks(); }
    else if (event.target.closest(".edit-button")) openTaskDialog(task);
    else if (event.target.closest(".delete-button")) { pendingDeleteId = task.id; elements.confirmDialog.showModal(); }
  }
  function handleDragStart(event) {
    const handle = event.target.closest(".drag-handle");
    const item = handle?.closest(".task-item");
    if (!editMode || !item) { event.preventDefault(); return; }
    draggedTaskId = item.dataset.id;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", draggedTaskId);
    requestAnimationFrame(() => item.classList.add("is-dragging"));
  }
  function handleDragOver(event) {
    if (!draggedTaskId) return;
    const target = event.target.closest(".task-item");
    const dragged = state.tasks.find(task => task.id === draggedTaskId);
    const targetTask = target && state.tasks.find(task => task.id === target.dataset.id);
    if (!targetTask || targetTask.id === draggedTaskId || targetTask.type !== dragged?.type) return;
    event.preventDefault();
    document.querySelectorAll(".drag-before,.drag-after").forEach(item => item.classList.remove("drag-before", "drag-after"));
    const after = event.clientY > target.getBoundingClientRect().top + target.getBoundingClientRect().height / 2;
    target.classList.add(after ? "drag-after" : "drag-before");
  }
  function handleDrop(event) {
    const targetItem = event.target.closest(".task-item");
    const dragged = state.tasks.find(task => task.id === draggedTaskId);
    const target = targetItem && state.tasks.find(task => task.id === targetItem.dataset.id);
    if (!dragged || !target || dragged.id === target.id || dragged.type !== target.type) return clearDragState();
    event.preventDefault();
    const after = event.clientY > targetItem.getBoundingClientRect().top + targetItem.getBoundingClientRect().height / 2;
    const next = state.tasks.filter(task => task.id !== dragged.id);
    const targetIndex = next.findIndex(task => task.id === target.id);
    next.splice(targetIndex + (after ? 1 : 0), 0, dragged);
    state.tasks = next;
    clearDragState(); saveState("숙제 순서를 변경했어요."); renderTasks();
  }
  function clearDragState() {
    draggedTaskId = null;
    document.querySelectorAll(".is-dragging,.drag-before,.drag-after").forEach(item => item.classList.remove("is-dragging", "drag-before", "drag-after"));
  }
  function deletePendingTask() {
    if (!pendingDeleteId) return; state.tasks = state.tasks.filter(task => task.id !== pendingDeleteId); pendingDeleteId = null;
    elements.confirmDialog.close(); saveState("숙제를 삭제했어요."); render();
  }
  function showToast(message) {
    clearTimeout(toastTimer); elements.toastText.textContent = message; elements.toast.classList.add("show");
    toastTimer = setTimeout(() => elements.toast.classList.remove("show"), 2400);
  }
  function closeOnBackdrop(event) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) event.currentTarget.close();
  }
  elements.viewTabs.forEach(tab => tab.addEventListener("click", () => switchView(tab.dataset.view)));
  elements.editModeButton.addEventListener("click", () => toggleEditMode());
  elements.addButtons.forEach(button => button.addEventListener("click", () => openTaskDialog(null, button.dataset.addType)));
  elements.taskForm.addEventListener("submit", submitTask);
  elements.closeButton.addEventListener("click", () => elements.taskDialog.close()); elements.cancelButton.addEventListener("click", () => elements.taskDialog.close());
  elements.dailyTaskList.addEventListener("click", handleTaskAction); elements.weeklyTaskList.addEventListener("click", handleTaskAction);
  [elements.dailyTaskList, elements.weeklyTaskList].forEach(list => {
    list.addEventListener("dragstart", handleDragStart);
    list.addEventListener("dragover", handleDragOver);
    list.addEventListener("drop", handleDrop);
    list.addEventListener("dragend", clearDragState);
  });
  elements.confirmCancel.addEventListener("click", () => { pendingDeleteId = null; elements.confirmDialog.close(); }); elements.confirmDelete.addEventListener("click", deletePendingTask);
  [elements.taskDialog, elements.confirmDialog].forEach(dialog => dialog.addEventListener("click", closeOnBackdrop));
  window.addEventListener("storage", event => { if (event.key === STORAGE_KEY) { state = loadState(); render(); } });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && resetIfNewDay(true)) render(); });
  setInterval(() => { if (resetIfNewDay(true)) render(); }, 60_000);
  resetIfNewDay(); snapshot(); saveState("", false); render();
})();
