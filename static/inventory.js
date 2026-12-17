function createBorrowingInventory(api, getRooms, getBorrowTimes, refreshBorrowItems) {
  const $ = id => document.getElementById(id);
  const borrower = $("reservation-form");
  const period = $("inventory-period");
  const create = $("inventory-create");
  const adjust = $("inventory-adjust");
  const required = $("inventory-required");
  const status = $("inventory-status");
  const borrowDate = $("form-date");
  const borrowStatus = $("borrow-availability-status");
  const adminAvailabilityStatus = $("inventory-availability-status");
  const roomItems = $("room-required-items");
  let borrowCounts = new Map(), inventoryCounts = new Map(), stock = [];
  let borrowVersion = 0, inventoryVersion = 0, roomVersion = 0, historyVersion = 0, rulesVersion = 0;
  const requiredStockStatus = document.createElement("p");
  requiredStockStatus.setAttribute("role", "status");
  roomItems.after(requiredStockStatus);

  function add(parent, tag, value = "") {
    const node = document.createElement(tag);
    node.textContent = value;
    parent.append(node);
    return node;
  }

  function itemName(node, item, suffix = "") {
    return suiteI18n.localized(node, lang => suiteI18n.name("item", item, lang) + suffix);
  }

  function interval(on_date, start_time, end_time) {
    return on_date && start_time && end_time && start_time < end_time
      ? new URLSearchParams({on_date, start_time, end_time}) : null;
  }

  async function availability(query) {
    const data = await api("/reservations/items/availability?" + query);
    return new Map(data.map(row => [row.item_id, row.available_quantity]));
  }

  function paintBorrowCounts() {
    for (const node of borrower.querySelectorAll("[data-item-availability]")) {
      const id = Number(node.closest(".item-row")?.querySelector(".item-select").value || node.dataset.itemAvailability);
      const count = borrowCounts.get(id);
      suiteI18n.clearLocalized(node);
      node.textContent = "";
      if (count != null) suiteI18n.localized(node, () => suiteI18n.text("所選時段可借量") + " " + count);
    }
  }

  async function loadBorrowAvailability() {
    const version = ++borrowVersion;
    const times = getBorrowTimes();
    const query = times && interval(borrowDate.value, times.start_time, times.end_time);
    borrowCounts = new Map();
    paintBorrowCounts();
    borrowStatus.textContent = query ? "正在查詢時段可借量…" : "請選擇有效日期與時段，以查詢可借量。";
    if (!query) return;
    try {
      const data = await availability(query);
      if (version !== borrowVersion) return;
      borrowCounts = data;
      borrowStatus.textContent = data.size ? "可借量依目前已核准的借用計算，核准時會再次檢查。" : "目前沒有可查詢的物品。";
      paintBorrowCounts();
    } catch {
      if (version === borrowVersion) borrowStatus.textContent = "無法查詢可借量，仍可輸入數量。";
    }
  }

  async function loadRoom() {
    const version = ++roomVersion;
    const room = $("form-room-select").value;
    const builtIn = $("room-equipment-text");
    roomItems.replaceChildren();
    requiredStockStatus.textContent = "";
    builtIn.removeAttribute("data-original-text");
    builtIn.textContent = room ? "正在載入教室設備…" : "請選擇借用教室";
    if (!room) return;
    try {
      const data = await api(`/reservations/rooms/${room}/equipment`);
      if (version !== roomVersion) return;
      builtIn.textContent = data.equipment || "未登錄內建設備。";
      if (data.equipment) suiteI18n.original(builtIn);
      for (const item of data.required) {
        const row = add(roomItems, "li");
        itemName(add(row, "span"), item, " × " + item.quantity);
        if (item.is_active) add(row, "small").dataset.itemAvailability = item.item_id;
        else add(row, "small", "暫停借用");
      }
      if (data.required.some(item => !item.is_active || item.total_quantity < item.quantity)) {
        requiredStockStatus.textContent = "必借物品庫存不足，暫時無法申請此教室。";
      }
      if (!data.required.length) add(roomItems, "li", "沒有必借物品。");
      paintBorrowCounts();
    } catch {
      if (version !== roomVersion) return;
      builtIn.textContent = "無法載入教室設備。";
      add(roomItems, "li", "無法載入必借物品。");
    }
  }

  function options(select, rows, kind, placeholder) {
    const value = select.value;
    select.replaceChildren(new Option(placeholder, ""));
    for (const row of rows) {
      select.add(suiteI18n.localized(new Option("", row.id), lang => suiteI18n.name(kind, row, lang)));
    }
    if (Array.from(select.options).some(option => option.value === value) && value) select.value = value;
    else if (select.required && rows.length) select.value = String(rows[0].id);
  }

  function paintStock() {
    const list = $("inventory-list");
    list.replaceChildren();
    for (const item of stock) {
      const row = add(list, "tr");
      const title = itemName(add(row, "th"), item);
      title.scope = "row";
      add(row, "td", item.is_room_key ? "固定 1 把" : item.total_quantity);
      add(row, "td", inventoryCounts.get(item.id) ?? "—");
    }
  }

  async function loadHistory() {
    const version = ++historyVersion;
    const id = adjust.elements.item_id.value;
    const list = $("inventory-history");
    list.replaceChildren();
    if (!id) return;
    try {
      const data = await api(`/reservations/items/${id}/stock-history`);
      if (version !== historyVersion) return;
      for (const change of data) {
        const row = add(list, "tr");
        suiteI18n.localized(add(row, "td"), lang => new Date(change.changed_at).toLocaleString(
          lang === "en" ? "en" : "zh-TW", {timeZone: "Asia/Taipei"}
        ));
        suiteI18n.original(add(row, "td", change.operator));
        add(row, "td", `${change.previous_quantity} → ${change.new_quantity}`);
        add(row, "td", change.delta > 0 ? "+" + change.delta : change.delta);
        suiteI18n.original(add(row, "td", change.reason));
      }
      if (!data.length) add(add(list, "tr"), "td", "沒有庫存異動。").colSpan = 5;
    } catch {
      if (version === historyVersion) add(add(list, "tr"), "td", "無法載入庫存異動。").colSpan = 5;
    }
  }

  async function loadRules() {
    const version = ++rulesVersion;
    const room = required.elements.room_id.value;
    const list = $("inventory-room-items");
    list.replaceChildren();
    options(required.elements.item_id, stock.filter(item => !item.is_room_key && item.is_active &&
      (!item.dedicated_room_id || String(item.dedicated_room_id) === room)), "item", "選擇物品");
    if (!room) return;
    try {
      const data = await api(`/reservations/rooms/${room}/equipment`);
      if (version !== rulesVersion) return;
      for (const item of data.required) {
        const row = add(list, "li");
        itemName(add(row, "span"), item, " × " + item.quantity);
        if (item.is_room_key) continue;
        const remove = add(row, "button", "移除");
        remove.type = "button";
        remove.className = "suite-action suite-action--delete";
        remove.onclick = async () => {
          remove.disabled = true;
          try {
            await api(`/reservations/rooms/${room}/required-items/${item.item_id}`, {method: "DELETE"});
            await refreshBorrowItems();
            await Promise.all([loadRoom(), loadRules()]);
          } catch (error) {
            status.textContent = error.message;
            remove.disabled = false;
          }
        };
      }
      if (!data.required.length) add(list, "li", "沒有必借物品。");
    } catch {
      if (version === rulesVersion) add(list, "li", "無法載入必借物品。");
    }
  }

  async function loadAdminAvailability() {
    const version = ++inventoryVersion;
    const query = interval(...["on_date", "start_time", "end_time"].map(key => period.elements[key].value));
    inventoryCounts = new Map();
    paintStock();
    adminAvailabilityStatus.textContent = query ? "正在查詢時段可借量…" : "請選擇有效日期與時段，以查詢可借量。";
    if (!query) return;
    try {
      const data = await availability(query);
      if (version !== inventoryVersion) return;
      inventoryCounts = data;
      adminAvailabilityStatus.textContent = "";
      paintStock();
    } catch {
      if (version === inventoryVersion) adminAvailabilityStatus.textContent = "無法查詢可借量，仍可輸入數量。";
    }
  }

  async function loadAdmin() {
    try {
      stock = await api("/reservations/items?include_inactive=true");
      for (const select of document.querySelectorAll("[data-inventory-rooms]")) {
        options(select, getRooms(), "room", select.required ? "請選擇借用教室" : "不限教室");
      }
      options(adjust.elements.item_id, stock.filter(item => !item.is_room_key), "item", "選擇物品");
      await Promise.all([loadHistory(), loadRules(), loadAdminAvailability()]);
    } catch (error) {
      status.textContent = error.message;
    }
  }

  function bind(form, save) {
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      status.textContent = "";
      try {
        await save(Object.fromEntries(new FormData(form)));
        status.textContent = "已儲存。";
      } catch (error) {
        status.textContent = error.message;
      } finally {
        submit.disabled = false;
      }
    });
  }

  borrowDate.addEventListener("change", loadBorrowAvailability);
  borrower.addEventListener("period-change", loadBorrowAvailability);
  $("form-room-select").addEventListener("change", loadRoom);
  $("selected-items-container").addEventListener("change", paintBorrowCounts);
  period.addEventListener("submit", event => { event.preventDefault(); loadAdminAvailability(); });
  period.addEventListener("change", () => {
    ++inventoryVersion;
    inventoryCounts = new Map();
    paintStock();
    adminAvailabilityStatus.textContent = "時段已變更，請重新查詢。";
  });
  adjust.elements.item_id.addEventListener("change", loadHistory);
  required.elements.room_id.addEventListener("change", loadRules);

  bind(create, async values => {
    await api("/reservations/items", {method: "POST", body: JSON.stringify({
      ...values, total_quantity: Number(values.total_quantity),
      dedicated_room_id: Number(values.dedicated_room_id) || null,
    })});
    create.reset();
    await refreshBorrowItems();
    await loadAdmin();
  });
  bind(adjust, async ({item_id, delta, reason}) => {
    await api(`/reservations/items/${item_id}/stock`, {
      method: "PATCH", body: JSON.stringify({delta: Number(delta), reason}),
    });
    adjust.elements.delta.value = "";
    adjust.elements.reason.value = "";
    await Promise.all([loadAdmin(), loadBorrowAvailability()]);
  });
  bind(required, async ({room_id, item_id, quantity}) => {
    await api(`/reservations/rooms/${room_id}/required-items/${item_id}`, {
      method: "PUT", body: JSON.stringify({quantity: Number(quantity)}),
    });
    await refreshBorrowItems();
    await Promise.all([loadRoom(), loadRules()]);
  });

  return {loadRoom, loadBorrowAvailability, paintBorrowCounts, loadAdmin};
}
