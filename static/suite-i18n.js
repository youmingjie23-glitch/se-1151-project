(() => {
  const storageKey = "se1151_language";
  const translations = new Map(suiteTranslations);
  const attributes = ["alt", "aria-label", "placeholder", "title"];
  const originalText = new WeakMap();
  const originalAttributes = new WeakMap();
  const localizedNodes = new WeakMap();
  const localDemo = location.hostname === "127.0.0.1" && ["8767", "8768"].includes(location.port);
  const patterns = [
    [/^(我的預約（已核准）|已核准借用)｜(已歸還|使用中)$/, (_, status, pickup) =>
      `${translate(status, "en")} · ${translate(pickup, "en")}`],
    [/^管理學院 (B1|[1-5]F)$/, (_, floor) => `School of Management ${floor}`],
    [/^找不到指定物品（ID: (\d+)）$/, (_, id) => `Equipment not found (ID: ${id}).`],
    [/^物品「(.+)」目前未開放借用$/, (_, item) => `“${item}” is currently unavailable.`],
    [/^物品「(.+)」目前已停用，無法核准借用$/, (_, item) => `“${item}” is disabled and cannot be approved.`],
    [/^物品「(.+)」借用數量超過可借用總數（(\d+)）$/, (_, item, total) =>
      `The requested quantity of “${item}” exceeds the available stock (${total}).`],
    [/^物品「(.+)」於此時段可借庫存不足（總數 (\d+)、重疊時段最高已佔用 (\d+)、本次申請 (\d+)）$/,
      (_, item, total, used, requested) => `Not enough “${item}” in this time slot (total ${total}, peak in use ${used}, requested ${requested}).`],
    [/^確定刪除「(.+)」？(?:\n教師：([^\n]+)\n日期時段：(.+))?$/, (_, title, teacher, time) =>
      `Delete “${title}”?${teacher ? `\nInstructor: ${teacher}\nDate and time: ${time}` : ""}`],
    [/^確定要清空「(.+)」的資料嗎？（清空後地圖上的此空間會回到「無資料」狀態）$/, (_, room) =>
      `Delete the record for “${room}”? Its map location will show “No record”.`],
    [/^([^\n]+)｜(\d{4}-\d{2}-\d{2} .+?)｜希望教室：(.+)$/, (_, teacher, time, room) =>
      `${teacher} · ${time} · Preferred room: ${translate(room, "en")}`],
    [/^(.+)｜班別 (.+)｜(.+)$/, (_, code, section, title) => `${code} · Section ${section} · ${title}`],
    [/^([^（]+)（(管理員|教師|一般使用者)）$/, (_, username, role) =>
      `${username} (${translate(role, "en")})`],
    [/^顯示 (\d+) 間$/, (_, count) => `Showing ${count} rooms`],
    [/^(\S+) 共 (\d+) 間固定空間｜有資料 (\d+) 間・無資料 (\d+) 間$/, (_, floor, total, filled, empty) =>
      `${floor}: ${total} rooms · ${filled} with records · ${empty} without records`],
    [/^一般照片 \((\d+)\)$/, (_, count) => `Photos (${count})`],
    [/^(\d+) 人$/, (_, count) => `${count} people`],
    [/^空間編號：(.+)｜有資料$/, (_, code) => `Room number: ${code} · Record exists`],
    [/^已送出預約申請 #(\d+)（狀態：待審核）$/, (_, id) => `Reservation #${id} submitted (pending review).`],
    [/^預約 #(\d+) (已核准通過|已退件|已完成領用登記|已完成歸還登記)$/, (_, id, status) =>
      `Reservation #${id}: ${translate(status, "en")}`],
    [/^教室 ID (\d+)$/, (_, id) => `Room ID ${id}`],
    [/^保留原(關聯|值)（ID (\d+)）$/, (_, kind, id) => `Keep current ${kind === "關聯" ? "link" : "value"} (ID ${id})`],
    [/^(.+)的原值不在選項中，未變更時會保留。$/, (_, fields) =>
      `Current selections are unavailable for ${translate(fields, "en")}. They will be preserved unless changed.`],
    [/^(.+) \((\d+)人\)$/, (_, label, count) => `${label} (${count} people)`],
    [/^(.+)（庫存 (\d+)）$/, (_, label, count) => `${label} (${count} in stock)`],
    [/^(.+) 的所有空間都已有資料。$/, (_, floor) => `All rooms on ${floor} have records.`],
    [/^管理學院 (.+)｜地圖預設類型：(.+)$/, (_, floor, type) =>
      `School of Management ${floor} · Map room type: ${translate(type, "en")}`],
    [/^(.+)｜(\d+ 人|未填人數|尚未建置資料)$/, (_, label, status) =>
      `${translate(label, "en")} · ${translate(status, "en")}`],
    [/^一般照片（最多 (\d+) 張，目前已上傳 (\d+) \/ (\d+) 張）$/, (_, limit, count, total) =>
      `Photos (max ${limit}; ${count} of ${total} uploaded)`],
    [/^一般照片最多只能上傳 (\d+) 張(?:，請先移除既有照片。)?$/, (_, count) =>
      `You can upload up to ${count} photos. Remove an existing photo to make room.`],
    [/^上傳一般照片中（(\d+) \/ (\d+)）…$/, (_, count, total) => `Uploading photos (${count} / ${total})…`],
    [/^已成功上傳 (\d+) 張一般照片！記得點擊「儲存」套用到此空間。$/, (_, count) =>
      `Uploaded ${count} photos. Save to apply them to this room.`],
    [/^已上傳 (\d+) 張照片（達上限 (\d+) 張，略過其餘 (\d+) 張）。記得點擊「儲存」。$/, (_, count, limit, skipped) =>
      `Uploaded ${count} photos and skipped ${skipped} (limit: ${limit}). Save to apply the changes.`],
    [/^(教室照片|已上傳照片) (\d+)$/, (_, label, index) => `${translate(label, "en")} ${index}`],
    [/^請求失敗（(\d+)）$/, (_, code) => `Request failed (${code}).`],
    [/^(載入失敗|清空失敗|刪除失敗|上傳失敗|部分照片上傳失敗|教師|希望教室|希望教室與已核准借用重疊|申請人|事由|申請時間|審核紀錄|審核意見|領用紀錄|歸還紀錄|修改空間資料|新增空間資料|借用物品|可借用物品庫存)：([\s\S]*)$/,
      (_, label, detail) => `${translate(label, "en")}: ${translate(detail, "en")}`],
  ];
  function translate(value, language) {
    if (!value) return value;
    const trimmed = value.trim();
    if (trimmed.startsWith("Value error, ")) {
      return translate(trimmed.slice("Value error, ".length), language);
    }
    if (language !== "en") return value;
    if (!trimmed) return value;
    const replacement = translations.get(trimmed);
    if (replacement) return value.replace(trimmed, () => replacement);
    for (const [pattern, format] of patterns) {
      if (pattern.test(trimmed)) return value.replace(trimmed, () => trimmed.replace(pattern, format));
    }
    if (trimmed.includes("、")) {
      const labels = trimmed.split("、");
      if (labels.every(label => translations.has(label))) return labels.map(label => translations.get(label)).join(", ");
    }
    return value;
  }
  function setValue(node, saved, current, write) {
    const source = saved && current === saved.display ? saved.source : current;
    const display = translate(source, document.documentElement.lang);
    if (display !== current) write(display);
    return { source, display };
  }
  function localize(root) {
    function updateText(node) {
      if (!node.parentElement || node.parentElement.closest("script, style, textarea, [data-original-text]")) return;
      const option = node.parentElement.closest("option");
      if (option && !option.hasAttribute("value")) option.value = option.text;
      originalText.set(node, setValue(node, originalText.get(node), node.data, value => { node.data = value; }));
    }
    function updateAttributes(element) {
      if (element.closest("[data-original-text]")) return;
      const saved = originalAttributes.get(element) ?? new Map();
      for (const attr of attributes) {
        if (element.hasAttribute(attr)) {
          saved.set(attr, setValue(element, saved.get(attr), element.getAttribute(attr),
            value => element.setAttribute(attr, value)));
        } else {
          saved.delete(attr);
        }
      }
      originalAttributes.set(element, saved);
    }
    if (root.nodeType === Node.TEXT_NODE) {
      updateText(root);
    } else if (root.nodeType === Node.ELEMENT_NODE) {
      updateAttributes(root);
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.nodeType === Node.TEXT_NODE) updateText(node);
        else updateAttributes(node);
      }
    }
  }

  const controls = document.querySelector("[data-suite-auth]");
  const select = document.createElement("select");
  select.className = "suite-language";
  select.setAttribute("aria-label", "語言");
  select.innerHTML = '<option value="zh-Hant" lang="zh-Hant">繁體中文</option><option value="en" lang="en">English</option>';
  controls.prepend(select);
  select.value = localStorage.getItem(storageKey) === "en" ? "en" : "zh-Hant";
  function applyLanguage() {
    document.documentElement.lang = select.value;
    for (const node of document.querySelectorAll("[data-suite-localized]")) {
      const format = localizedNodes.get(node);
      if (format) node.textContent = format(select.value);
    }
    localize(document.documentElement);
  }
  select.addEventListener("change", () => {
    localStorage.setItem(storageKey, select.value);
    applyLanguage();
    document.dispatchEvent(new Event("suite-language-change"));
  });
  applyLanguage();
  new MutationObserver(records => {
    for (const record of records) {
      if (record.type === "childList") record.addedNodes.forEach(localize);
      else localize(record.target);
    }
  }).observe(document.documentElement, {
    subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: attributes,
  });
  window.suiteI18n = {
    text: value => translate(value, document.documentElement.lang),
    demoNote(id, field, value, language) {
      const alias = localDemo ? suiteDemoNotes[id]?.[field] : undefined;
      return language === "zh-Hant" && alias && alias[0] === value ? alias[1] : value;
    },
    name(kind, record, language = document.documentElement.lang) {
      const field = kind === "course" ? "title" : "name";
      const original = record[field] ?? "";
      const publishedRoom = kind === "room" ? suitePublishedRoomNames[record.code] : undefined;
      if (kind === "room" && language === "en") {
        return publishedRoom?.en || record.official_name_en || record.code || original;
      }
      if (publishedRoom?.zh) return publishedRoom.zh;
      const localized = record[field + (language === "en" ? "_en" : "_zh_hant")];
      if (localized) return localized;
      if (localDemo && language === "zh-Hant") {
        const alias = suiteDemoNames[kind][record.id];
        if (alias?.[0] === original && (kind !== "room" || alias[2] === record.code)) return alias[1];
      }
      return original;
    },
    original(node) {
      node.dataset.originalText = "";
      return node;
    },
    localized(node, format) {
      node.dataset.originalText = "";
      node.dataset.suiteLocalized = "";
      localizedNodes.set(node, format);
      node.textContent = format(document.documentElement.lang);
      return node;
    },
    clearLocalized(node) {
      localizedNodes.delete(node);
      node.removeAttribute("data-suite-localized");
      node.removeAttribute("data-original-text");
    },
  };
})();
