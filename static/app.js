(() => {
  const TOKEN_KEY = suiteAuth.tokenKey;
  const WEEKDAY_NAMES = ["週一", "週二", "週三", "週四", "週五", "週六", "週日"];
  const STATUS_LABELS = {
    pending: "待審核",
    approved: "已通過",
    rejected: "已退件",
  };

  const state = {
    token: sessionStorage.getItem(TOKEN_KEY) || "",
    user: null,
    rooms: [],
    items: [],
    weekStart: getMondayISO(new Date()),
  };

  const el = {
    toast: document.getElementById("toast-banner"),
    authSection: document.getElementById("auth-section"),
    appSection: document.getElementById("app-section"),
    adminNavBtn: document.getElementById("admin-nav-btn"),
    weeklyRoomSelect: document.getElementById("weekly-room-select"),
    formRoomSelect: document.getElementById("form-room-select"),
    adminAllRoomFilter: document.getElementById("admin-all-room-filter"),
    prevWeekBtn: document.getElementById("prev-week-btn"),
    thisWeekBtn: document.getElementById("this-week-btn"),
    nextWeekBtn: document.getElementById("next-week-btn"),
    weekRangeLabel: document.getElementById("week-range-label"),
    weeklyCalendar: document.getElementById("weekly-calendar"),
    reservationForm: document.getElementById("reservation-form"),
    formDate: document.getElementById("form-date"),
    formPurpose: document.getElementById("form-purpose"),
    addItemRowBtn: document.getElementById("add-item-row-btn"),
    selectedItemsContainer: document.getElementById("selected-items-container"),
    availableItemsHint: document.getElementById("available-items-hint"),
    myStatusFilter: document.getElementById("my-status-filter"),
    refreshMyBtn: document.getElementById("refresh-my-btn"),
    myReservationsList: document.getElementById("my-reservations-list"),
    refreshPendingBtn: document.getElementById("refresh-pending-btn"),
    adminPendingList: document.getElementById("admin-pending-list"),
    refreshCheckoutBtn: document.getElementById("refresh-checkout-btn"),
    adminCheckoutList: document.getElementById("admin-checkout-list"),
    refreshReturnBtn: document.getElementById("refresh-return-btn"),
    adminReturnList: document.getElementById("admin-return-list"),
    adminAllStatusFilter: document.getElementById("admin-all-status-filter"),
    refreshAllBtn: document.getElementById("refresh-all-btn"),
    adminAllList: document.getElementById("admin-all-list"),
  };

  function toLocalISODate(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, "0");
    const d = String(dateObj.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function getMondayISO(dateObj) {
    const d = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
    const day = d.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    d.setDate(d.getDate() + diff);
    return toLocalISODate(d);
  }

  function addDaysISO(isoDate, days) {
    const [y, m, d] = isoDate.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    dt.setDate(dt.getDate() + days);
    return toLocalISODate(dt);
  }

  function formatTimeShort(timeStr) {
    return timeStr ? timeStr.slice(0, 5) : "";
  }

  function formatDateTime(dtStr) {
    if (!dtStr) return "—";
    const dt = new Date(dtStr);
    if (Number.isNaN(dt.getTime())) return dtStr;
    return dt.toLocaleString("zh-TW", { hour12: false });
  }

  function showToast(message, type = "info") {
    el.toast.textContent = message;
    el.toast.className = `toast ${type}`;
    el.toast.classList.remove("hidden");
  }

  function clearToast() {
    el.toast.classList.add("hidden");
  }

  function setToken(token) {
    state.token = token || "";
    if (state.token) {
      sessionStorage.setItem(TOKEN_KEY, state.token);
    } else {
      sessionStorage.removeItem(TOKEN_KEY);
    }
  }

  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (options.body !== undefined && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    if (state.token) {
      headers["Authorization"] = `Bearer ${state.token}`;
    }

    const res = await fetch(path, { ...options, headers });
    if (res.status === 204) {
      return null;
    }

    let data = null;
    const text = await res.text();
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { detail: text };
      }
    }

    if (!res.ok) {
      if (res.status === 401 && path !== "/auth/login") {
        handleSessionExpired();
      }
      let msg = "操作失敗";
      if (data && typeof data.detail === "string") {
        msg = data.detail;
      } else if (data && Array.isArray(data.detail)) {
        msg = data.detail.map((item) => item.msg || JSON.stringify(item)).join("；");
      }
      throw new Error(msg);
    }
    return data;
  }

  function handleSessionExpired() {
    setToken("");
    state.user = null;
    renderAuthState();
  }

  function renderAuthState() {
    suiteAuth.render(state.user);
    if (!state.user) {
      el.authSection.classList.remove("hidden");
      el.appSection.classList.add("hidden");
      return;
    }

    el.authSection.classList.add("hidden");
    el.appSection.classList.remove("hidden");

    const isAdmin = state.user.role === "admin";
    el.adminNavBtn.classList.toggle("hidden", !isAdmin);

    if (!isAdmin && !document.getElementById("panel-admin").classList.contains("hidden")) {
      switchMainPanel("panel-schedule");
    }
  }

  function switchMainPanel(panelId) {
    document.querySelectorAll(".nav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.panel === panelId);
    });
    document.querySelectorAll(".panel").forEach((panel) => {
      panel.classList.toggle("hidden", panel.id !== panelId);
    });

    if (panelId === "panel-my") {
      return loadMyReservations();
    } else if (panelId === "panel-admin") {
      return loadAdminPending();
    } else if (panelId === "panel-schedule") {
      return loadWeeklySchedule();
    }
  }

  function switchAdminSubpanel(subpanelId) {
    document.querySelectorAll(".subtab-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.adminTab === subpanelId);
    });
    document.querySelectorAll(".admin-subpanel").forEach((panel) => {
      panel.classList.toggle("hidden", panel.id !== subpanelId);
    });

    if (subpanelId === "admin-pending") loadAdminPending();
    if (subpanelId === "admin-checkout") loadAdminCheckout();
    if (subpanelId === "admin-return") loadAdminReturn();
    if (subpanelId === "admin-all") return loadAdminAll();
    if (subpanelId === "admin-inventory") inventory.loadAdmin();
  }

  async function loadInitialData() {
    el.formDate.value = toLocalISODate(new Date());
    const [rooms, items] = await Promise.all([
      api("/rooms"),
      api("/reservations/items"),
    ]);
    state.rooms = rooms;
    state.items = items;

    populateRoomSelects();
    const requestedRoom = new URLSearchParams(window.location.search).get("room_id");
    if (requestedRoom && rooms.some(room => String(room.id) === requestedRoom)) {
      el.weeklyRoomSelect.value = requestedRoom;
      el.formRoomSelect.value = requestedRoom;
    }
    refreshRoomPhotos();
    renderAvailableItemsHint();
    document.getElementById("inventory-period").elements.on_date.value = el.formDate.value;
    await Promise.all([loadWeeklySchedule(), loadMyReservations(), inventory.loadRoom(), inventory.loadBorrowAvailability()]);
    if (state.user && state.user.role === "admin") {
      await loadAdminPending();
    }
  }

  function populateRoomSelects() {
    [el.weeklyRoomSelect, el.formRoomSelect].forEach((selectEl) => {
      selectEl.innerHTML = "";
      if (state.rooms.length === 0) {
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = "目前無教室資料";
        selectEl.appendChild(opt);
        return;
      }
      state.rooms.forEach((room) => {
        const opt = document.createElement("option");
        opt.value = String(room.id);
        const capText = room.capacity ? ` (${room.capacity}人)` : "";
        suiteI18n.localized(opt, language => `${suiteI18n.name("room", room, language)}${language === "en" && room.capacity ? ` (${room.capacity} people)` : capText}`);
        selectEl.appendChild(opt);
      });
    });

    el.adminAllRoomFilter.innerHTML = "";
    const allOpt = document.createElement("option");
    allOpt.value = "";
    allOpt.textContent = "全部教室";
    el.adminAllRoomFilter.appendChild(allOpt);
    state.rooms.forEach((room) => {
      const opt = document.createElement("option");
      opt.value = String(room.id);
      suiteI18n.localized(opt, language => suiteI18n.name("room", room, language));
      el.adminAllRoomFilter.appendChild(opt);
    });
  }

  function renderAvailableItemsHint() {
    const noItems = state.items.length === 0;
    el.addItemRowBtn.disabled = noItems;
    el.availableItemsHint.hidden = !noItems;
    el.availableItemsHint.textContent = noItems ? "目前尚無開放借用的物品（可先匯入 reservations_seed.sql 或由管理員建立）。" : "";
  }

  function addItemRow() {
    if (state.items.length === 0) return;

    const row = document.createElement("div");
    row.className = "item-row";

    const select = document.createElement("select");
    select.className = "item-select";
    state.items.forEach((it) => {
      const opt = document.createElement("option");
      opt.value = String(it.id);
      suiteI18n.localized(opt, language => suiteI18n.name("item", it, language));
      select.appendChild(opt);
    });

    const qtyInput = document.createElement("input");
    qtyInput.type = "number";
    qtyInput.className = "item-qty";
    qtyInput.min = "1";
    qtyInput.value = "1";
    qtyInput.required = true;

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "suite-action suite-action--delete";
    removeBtn.textContent = "移除";
    removeBtn.addEventListener("click", () => row.remove());

    const availability = document.createElement("small");
    availability.dataset.itemAvailability = "";
    availability.className = "item-availability";
    row.append(select, qtyInput, removeBtn, availability);
    el.selectedItemsContainer.appendChild(row);
    inventory.paintBorrowCounts();
  }

  async function loadWeeklySchedule() {
    const roomId = el.weeklyRoomSelect.value;
    if (!roomId) {
      el.weeklyCalendar.innerHTML = '<div class="empty-state">尚未建立教室資料</div>';
      el.weekRangeLabel.textContent = "";
      return;
    }

    const data = await api(
      `/reservations/weekly?room_id=${encodeURIComponent(roomId)}&week_start=${encodeURIComponent(state.weekStart)}`
    );
    state.weekStart = data.week_start;
    el.weekRangeLabel.textContent = `${data.week_start} ～ ${data.week_end}`;
    renderWeeklyCalendar(data.days);
  }

  function renderWeeklyCalendar(days) {
    el.weeklyCalendar.innerHTML = "";
    days.forEach((day, idx) => {
      const col = document.createElement("div");
      col.className = "day-col";

      const header = document.createElement("div");
      header.className = "day-col-header";
      const dayName = document.createElement("div");
      dayName.className = "day-name";
      dayName.textContent = WEEKDAY_NAMES[idx] || `Day ${day.weekday}`;
      const dayDate = document.createElement("div");
      dayDate.className = "day-date";
      dayDate.textContent = day.date;
      header.append(dayName, dayDate);

      const slotsWrap = document.createElement("div");
      slotsWrap.className = "day-slots";

      if (!day.slots || day.slots.length === 0) {
        const empty = document.createElement("div");
        empty.className = "slot-empty";
        empty.textContent = "無已核准借用";
        slotsWrap.appendChild(empty);
      } else {
        day.slots.forEach((slot) => {
          const card = document.createElement("div");
          card.className = `slot-card${slot.is_mine ? " mine" : ""}`;

          const timeDiv = document.createElement("div");
          timeDiv.className = "slot-time";
          timeDiv.textContent = `${formatTimeShort(slot.start_time)} - ${formatTimeShort(slot.end_time)}`;

          const metaDiv = document.createElement("div");
          metaDiv.className = "slot-meta";
          let statusNote = slot.is_mine ? "我的預約（已核准）" : "已核准借用";
          if (slot.returned) {
            statusNote += "｜已歸還";
          } else if (slot.checked_out) {
            statusNote += "｜使用中";
          }
          metaDiv.textContent = statusNote;

          card.append(timeDiv, metaDiv);
          slotsWrap.appendChild(card);
        });
      }

      for (const preference of day.course_preferences) {
        const card = document.createElement("div");
        card.className = "slot-card";
        const timeDiv = document.createElement("div");
        timeDiv.className = "slot-time";
        timeDiv.textContent = `${formatTimeShort(preference.start_time)} - ${formatTimeShort(preference.end_time)}`;
        const meta = document.createElement("div");
        meta.className = "slot-meta";
        meta.textContent = preference.occupied ? "學期排課（教室已占用）" : preference.overlaps_approved_reservation
          ? "排課志願（未確定占用）｜與已核准借用重疊"
          : "排課志願（未確定占用）";
        card.append(timeDiv, meta);
        slotsWrap.appendChild(card);
      }
      col.append(header, slotsWrap);
      el.weeklyCalendar.appendChild(col);
    });
  }

  function createBadge(text, className) {
    const span = document.createElement("span");
    span.className = `badge ${className}`;
    span.textContent = text;
    return span;
  }

  function buildRecordCard(rec, mode = "user") {
    const card = document.createElement("div");
    card.className = "record-card";
    card.dataset.reservationId = rec.id;

    const top = document.createElement("div");
    top.className = "record-top";

    const summary = document.createElement("div");
    summary.className = "record-summary";
    const title = document.createElement("h3");
    title.className = "record-title";
    const room = {id: rec.room_id, code: rec.room_code, name: rec.room_name, official_name_en: rec.room_official_name_en, name_zh_hant: rec.room_name_zh_hant};
    suiteI18n.localized(title, language => {
      const name = suiteI18n.name("room", room, language);
      const code = room.code;
      if (!code || name === code || name.endsWith(`（${code}）`) || name.endsWith(`(${code})`) || name.split(/\s+/).includes(code)) return name;
      return language === "en" ? `${name} (${code})` : `${name}（${code}）`;
    });
    const time = document.createElement("div");
    time.className = "record-time";
    time.textContent = `${rec.reservation_date} ${formatTimeShort(rec.start_time)}–${formatTimeShort(rec.end_time)}`;
    summary.append(title, time);

    const badges = document.createElement("div");
    badges.className = "badges-row";
    badges.appendChild(
      createBadge(STATUS_LABELS[rec.status] || rec.status, `badge-${rec.status}`)
    );
    if (rec.returned_at) {
      badges.appendChild(createBadge("已歸還", "badge-info"));
    } else if (rec.checked_out_at) {
      badges.appendChild(createBadge("已領用", "badge-info"));
    }

    const lifecycle = returnCategory(rec);
    if (lifecycle === "out" || lifecycle === "returned") {
      const due = new Date(`${rec.reservation_date}T${rec.end_time}+08:00`);
      const line = document.createElement("strong");
      line.className = "record-return-time";
      suiteI18n.localized(line, lang => {
        const returned = lifecycle === "returned";
        const timestamp = returned ? new Date(rec.returned_at) : due;
        const formatted = new Intl.DateTimeFormat(lang, {
          dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Taipei",
        }).format(timestamp);
        return suiteI18n.text(returned ? "實際歸還時間" : "應還時間") + " · " + formatted;
      });
      summary.append(line);
      if (lifecycle === "out" && due.getTime() < Date.now()) {
        badges.appendChild(createBadge("逾期", "badge-rejected"));
      }
    }
    top.append(summary, badges);
    card.appendChild(top);

    const purpose = document.createElement("div");
    purpose.className = "record-purpose";
    const purposeLabel = document.createElement("strong");
    purposeLabel.textContent = "借用事由";
    const note = (element, field, fallback) => suiteI18n.localized(element, language => {
      const value = suiteI18n.demoNote(rec.id, field, rec[field], language);
      return value?.trim() ? value : suiteI18n.text(fallback);
    });
    const purposeText = note(document.createElement("p"), "purpose", "未填寫");
    purpose.append(purposeLabel, purposeText);


    const itemsBox = document.createElement("div");
    itemsBox.className = "record-items";
    suiteI18n.localized(itemsBox, language => rec.items?.length
      ? suiteI18n.text("借用物品：") + rec.items.map(it => `${suiteI18n.name("item", {id: it.item_id, name: it.item_name, name_en: it.item_name_en, name_zh_hant: it.item_name_zh_hant}, language)} × ${it.quantity}`).join(language === "en" ? ", " : "、")
      : suiteI18n.text("借用物品：無（僅借用空間）"));
    card.append(itemsBox, purpose);

    const meta = document.createElement("dl");
    meta.className = "record-meta";
    function addField(label, value, wide = false) {
      const field = document.createElement("div");
      if (wide) field.className = "record-meta-wide";
      const term = document.createElement("dt");
      term.textContent = label;
      const description = document.createElement("dd");
      if (value instanceof Node) description.appendChild(value);
      else description.textContent = value;
      field.append(term, description);
      meta.appendChild(field);
    }
    addField("申請人", rec.username);
    addField("申請時間", formatDateTime(rec.created_at));
    addField("審核紀錄", rec.reviewed_at
      ? `${rec.reviewed_by_username || rec.reviewed_by}（${formatDateTime(rec.reviewed_at)}）`
      : "尚未審核");
    addField("審核意見", note(document.createElement("div"), "review_comment", "—"), true);
    addField("領用紀錄", rec.checked_out_at
      ? `${rec.checked_out_by_username || rec.checked_out_by}（${formatDateTime(rec.checked_out_at)}）`
      : "尚未領用");
    addField("歸還紀錄", rec.returned_at
      ? `${rec.returned_by_username || rec.returned_by}（${formatDateTime(rec.returned_at)}）`
      : "尚未歸還");
    const reference = document.createElement("div");
    reference.className = "record-reference";
    reference.textContent = `#${rec.id}`;
    card.append(meta, reference);

    if (mode === "review") {
      const actions = document.createElement("div");
      actions.className = "admin-actions suite-action-row";

      const commentInput = document.createElement("input");
      commentInput.type = "text";
      commentInput.maxLength = 500;
      commentInput.placeholder = "輸入審核意見（選填，退件建議說明原因）";

      const approveBtn = document.createElement("button");
      approveBtn.type = "button";
      approveBtn.className = "suite-action suite-action--primary";
      approveBtn.textContent = "審核通過";
      approveBtn.addEventListener("click", () =>
        handleReview(rec.id, "approved", commentInput.value)
      );

      const rejectBtn = document.createElement("button");
      rejectBtn.type = "button";
      rejectBtn.className = "suite-action suite-action--delete";
      rejectBtn.textContent = "退件";
      rejectBtn.addEventListener("click", () =>
        handleReview(rec.id, "rejected", commentInput.value)
      );

      actions.append(commentInput, approveBtn, rejectBtn);
      card.appendChild(actions);
    } else if (mode === "checkout") {
      const actions = document.createElement("div");
      actions.className = "admin-actions suite-action-row";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "suite-action suite-action--primary";
      btn.textContent = "登記領用（鑰匙與物品已借出）";
      btn.addEventListener("click", () => handleCheckout(rec.id));
      actions.appendChild(btn);
      card.appendChild(actions);
    } else if (mode === "return") {
      const actions = document.createElement("div");
      actions.className = "admin-actions suite-action-row";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "suite-action suite-action--primary";
      btn.textContent = "登記歸還（鑰匙與物品已歸還）";
      btn.addEventListener("click", () => handleReturn(rec.id));
      actions.appendChild(btn);
      card.appendChild(actions);
    }

    return card;
  }

  function renderRecordList(container, records, emptyText, mode = "user") {
    container.innerHTML = "";
    if (!records || records.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = emptyText;
      container.appendChild(empty);
      return;
    }
    records.forEach((rec) => container.appendChild(buildRecordCard(rec, mode)));
  }

  function returnCategory(record) {
    if (record.status !== "approved" || !record.items?.length) return null;
    if (record.returned_at) return "returned";
    return record.checked_out_at ? "out" : "waiting";
  }

  function createRecordFilters(container, emptyText) {
    const section = document.createElement("section");
    section.className = "record-lifecycle-filters";
    const title = document.createElement("h3");
    title.textContent = "物品領用與歸還";
    title.id = container.id + "-filter-heading";
    const toolbar = document.createElement("div");
    toolbar.className = "record-quick-filters";
    toolbar.setAttribute("role", "group");
    toolbar.setAttribute("aria-labelledby", title.id);
    section.append(title, toolbar);
    container.before(section);
    let selected = "all";
    let rows = [];
    let version = 0;
    let signature = "";
    const choices = [
      ["all", "全部紀錄"],
      ["waiting", "尚未領用"],
      ["out", "尚未歸還"],
      ["returned", "已歸還"],
    ];
    const buttons = choices.map(([key, label]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "suite-action";
      button.dataset.returnFilter = key;
      const caption = document.createElement("span");
      caption.textContent = label;
      const count = document.createElement("span");
      count.className = "record-filter-count";
      button.append(caption, count);
      button.onclick = () => {
        selected = key;
        draw();
      };
      toolbar.append(button);
      return {key, button, count};
    });

    function draw() {
      const groups = {all: rows, out: [], returned: [], waiting: []};
      for (const row of rows) {
        const key = returnCategory(row);
        if (key) groups[key].push(row);
      }
      for (const {key, button, count} of buttons) {
        count.textContent = String(groups[key].length);
        button.setAttribute("aria-pressed", String(selected === key));
      }
      renderRecordList(container, groups[selected], emptyText);
    }

    draw();
    return async path => {
      const request = ++version;
      const updated = await api(path);
      if (request !== version || !state.user) return;
      const overdue = updated.filter(row => returnCategory(row) === "out" &&
        new Date(`${row.reservation_date}T${row.end_time}+08:00`).getTime() < Date.now()).map(row => row.id);
      const nextSignature = JSON.stringify([updated, overdue]);
      if (signature === nextSignature) return;
      signature = nextSignature;
      rows = updated;
      draw();
    };
  }

  const loadPersonalRecords = createRecordFilters(el.myReservationsList, "目前沒有符合條件的個人借用紀錄。");
  const loadAllRecords = createRecordFilters(el.adminAllList, "查無任何借用紀錄。");

  async function loadMyReservations() {
    const status = el.myStatusFilter.value;
    const query = status ? `?status=${encodeURIComponent(status)}` : "";
    await loadPersonalRecords(`/reservations/my${query}`);
  }

  async function loadAdminPending() {
    const rows = await api("/reservations/admin/pending");
    renderRecordList(el.adminPendingList, rows, "目前沒有待審核的預約申請。", "review");
  }

  async function loadAdminCheckout() {
    const rows = await api("/reservations/admin/checkout-pending");
    renderRecordList(el.adminCheckoutList, rows, "目前沒有已核准但尚未領用的申請。", "checkout");
  }

  async function loadAdminReturn() {
    const rows = await api("/reservations/admin/return-pending");
    renderRecordList(el.adminReturnList, rows, "目前沒有已領用但尚未歸還的申請。", "return");
  }

  async function loadAdminAll() {
    const params = new URLSearchParams();
    if (el.adminAllStatusFilter.value) {
      params.set("status", el.adminAllStatusFilter.value);
    }
    if (el.adminAllRoomFilter.value) {
      params.set("room_id", el.adminAllRoomFilter.value);
    }
    const qs = params.toString() ? `?${params.toString()}` : "";
    await loadAllRecords(`/reservations/admin/all${qs}`);
  }

  async function handleReview(reservationId, status, reviewComment) {
    try {
      clearToast();
      await api(`/reservations/${reservationId}/review`, {
        method: "PATCH",
        body: JSON.stringify({ status, review_comment: reviewComment }),
      });
      showToast(
        status === "approved" ? `預約 #${reservationId} 已核准通過` : `預約 #${reservationId} 已退件`,
        "success"
      );
      await Promise.all([loadAdminPending(), loadWeeklySchedule(), loadMyReservations()]);
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function handleCheckout(reservationId) {
    try {
      clearToast();
      await api(`/reservations/${reservationId}/checkout`, { method: "PATCH" });
      showToast(`預約 #${reservationId} 已完成領用登記`, "success");
      await Promise.all([loadAdminCheckout(), loadWeeklySchedule(), loadMyReservations()]);
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  async function handleReturn(reservationId) {
    try {
      clearToast();
      await api(`/reservations/${reservationId}/return`, { method: "PATCH" });
      showToast(`預約 #${reservationId} 已完成歸還登記`, "success");
      await Promise.all([loadAdminReturn(), loadWeeklySchedule(), loadMyReservations()]);
    } catch (err) {
      showToast(err.message, "error");
    }
  }

  const borrowPeriods = createPeriodPicker(el.reservationForm);
  const inventory = createBorrowingInventory(api, () => state.rooms, borrowPeriods.values, async () => {
    state.items = await api("/reservations/items");
    const supported = new Set(state.items.map(item => String(item.id)));
    for (const row of el.selectedItemsContainer.querySelectorAll(".item-row")) {
      const select = row.querySelector(".item-select");
      if (!supported.has(select.value)) row.remove();
      else for (const option of [...select.options]) {
        if (!supported.has(option.value)) option.remove();
      }
    }
    renderAvailableItemsHint();
    await inventory.loadBorrowAvailability();
  });

  const loadRoomPhotos = createRoomPhotoPreview();
  function refreshRoomPhotos() {
    loadRoomPhotos(state.rooms.find(room => String(room.id) === el.formRoomSelect.value));
  }
  el.formRoomSelect.addEventListener("change", refreshRoomPhotos);

  // Event bindings
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchMainPanel(btn.dataset.panel));
  });

  document.querySelectorAll(".subtab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchAdminSubpanel(btn.dataset.adminTab));
  });

  el.weeklyRoomSelect.addEventListener("change", () => {
    el.formRoomSelect.value = el.weeklyRoomSelect.value;
    refreshRoomPhotos();
    inventory.loadRoom();
    loadWeeklySchedule().catch((err) => showToast(err.message, "error"));
  });

  el.prevWeekBtn.addEventListener("click", () => {
    state.weekStart = addDaysISO(state.weekStart, -7);
    loadWeeklySchedule().catch((err) => showToast(err.message, "error"));
  });

  el.thisWeekBtn.addEventListener("click", () => {
    state.weekStart = getMondayISO(new Date());
    loadWeeklySchedule().catch((err) => showToast(err.message, "error"));
  });

  el.nextWeekBtn.addEventListener("click", () => {
    state.weekStart = addDaysISO(state.weekStart, 7);
    loadWeeklySchedule().catch((err) => showToast(err.message, "error"));
  });

  el.addItemRowBtn.addEventListener("click", addItemRow);

  let bookingRequest;
  let submittingReservation = false;
  el.reservationForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (submittingReservation) return;
    clearToast();

    const roomId = Number(el.formRoomSelect.value);
    const reservationDate = el.formDate.value;
    const times = borrowPeriods.values();
    if (!times) return;
    const purpose = el.formPurpose.value.trim();

    if (!roomId) {
      showToast("請選擇借用教室", "error");
      return;
    }

    const items = [];
    const seenIds = new Set();
    for (const row of el.selectedItemsContainer.querySelectorAll(".item-row")) {
      const itemId = Number(row.querySelector(".item-select").value);
      const quantity = Number(row.querySelector(".item-qty").value);
      if (seenIds.has(itemId)) {
        showToast("借用物品不可重複選擇同一品項，請直接調整數量", "error");
        return;
      }
      seenIds.add(itemId);
      items.push({ item_id: itemId, quantity });
    }

    const body = JSON.stringify({
      room_id: roomId,
      reservation_date: reservationDate,
      ...times,
      purpose,
      items,
    });
    if (bookingRequest?.body !== body) bookingRequest = {body, key: crypto.randomUUID()};
    const submit = el.reservationForm.querySelector('[type="submit"]');
    submittingReservation = true;
    submit.disabled = true;
    try {
      const created = await api("/reservations", {
        method: "POST",
        headers: {"Idempotency-Key": bookingRequest.key},
        body,
      });
      bookingRequest = null;
      el.formPurpose.value = "";
      el.selectedItemsContainer.innerHTML = "";
      showToast(`已送出預約申請 #${created.id}（狀態：待審核）`, "success");
      await loadMyReservations();
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      submittingReservation = false;
      submit.disabled = false;
    }
  });

  el.myStatusFilter.addEventListener("change", () =>
    loadMyReservations().catch((err) => showToast(err.message, "error"))
  );
  el.refreshMyBtn.addEventListener("click", () =>
    loadMyReservations().catch((err) => showToast(err.message, "error"))
  );
  el.refreshPendingBtn.addEventListener("click", () =>
    loadAdminPending().catch((err) => showToast(err.message, "error"))
  );
  el.refreshCheckoutBtn.addEventListener("click", () =>
    loadAdminCheckout().catch((err) => showToast(err.message, "error"))
  );
  el.refreshReturnBtn.addEventListener("click", () =>
    loadAdminReturn().catch((err) => showToast(err.message, "error"))
  );
  for (const filter of [el.adminAllStatusFilter, el.adminAllRoomFilter]) {
    filter.addEventListener("change", () => loadAdminAll().catch(err => showToast(err.message, "error")));
  }
  function refreshVisibleHistory() {
    if (document.hidden || !state.user) return;
    if (!document.getElementById("panel-my").classList.contains("hidden")) {
      loadMyReservations().catch(() => {});
    } else if (state.user.role === "admin" &&
               !document.getElementById("panel-admin").classList.contains("hidden") &&
               !document.getElementById("admin-all").classList.contains("hidden")) {
      loadAdminAll().catch(() => {});
    }
  }
  window.addEventListener("focus", refreshVisibleHistory);
  setInterval(refreshVisibleHistory, 15000);

  el.refreshAllBtn.addEventListener("click", () =>
    loadAdminAll().catch((err) => showToast(err.message, "error"))
  );

  async function followReservationNotice() {
    const query = new URLSearchParams(location.search);
    const id = query.get("reservation");
    if (!id || !/^\d+$/.test(id)) return;
    const reservation = await api(`/reservations/${id}`);
    let list = el.myReservationsList;
    if (query.has("pending") && state.user.role === "admin") {
      await switchMainPanel("panel-admin");
      if (reservation.status === "pending") list = el.adminPendingList;
      else {
        await switchAdminSubpanel("admin-all");
        list = el.adminAllList;
      }
    } else {
      await switchMainPanel("panel-my");
    }
    let card = list.querySelector(`[data-reservation-id="${id}"]`);
    if (!card) {
      card = buildRecordCard(reservation, list === el.adminPendingList ? "review" : "user");
      list.querySelector(".empty-state")?.remove();
      list.prepend(card);
    }
    card.classList.add("notification-target");
    card.tabIndex = -1;
    card.focus();
    card.scrollIntoView({block: "center"});
  }

  async function bootstrap() {
    if (!state.token) {
      renderAuthState();
      return;
    }
    try {
      state.user = await api("/auth/me");
      renderAuthState();
      await loadInitialData();
      await followReservationNotice();
    } catch (error) {
      renderAuthState();
      showToast(error.message, "error");
    }
  }

  bootstrap();
})();
