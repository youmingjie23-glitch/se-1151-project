const suiteNotifications = (() => {
  let activeUser = null;
  let generation = 0;
  let request = 0;
  let cursor = null;
  const root = document.createElement("div");
  root.hidden = true;
  root.className = "suite-notifications";
  root.innerHTML = `
    <button class="suite-auth-button suite-bell" type="button" aria-label="站內通知" aria-haspopup="dialog" aria-controls="suite-notification-dialog">
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 20a2 2 0 0 0 4 0"/></svg>
      <span class="suite-unread" hidden aria-live="polite"></span>
    </button>`;
  const dialog = document.createElement("dialog");
  dialog.id = "suite-notification-dialog";
  dialog.className = "suite-confirm-dialog suite-notification-dialog";
  dialog.setAttribute("aria-labelledby", "suite-notification-title");
  dialog.innerHTML = `
    <div class="suite-notification-heading">
      <h2 id="suite-notification-title">站內通知</h2>
      <form method="dialog"><button class="suite-action" type="submit">關閉</button></form>
    </div>
    <button data-read-all class="suite-action" type="button">全部標為已讀</button>
    <p role="status" data-notice-status></p>
    <ul data-notices></ul>
    <button data-more-notices class="suite-action" type="button" hidden>載入更多</button>`;

  const bell = root.querySelector("button");
  const badge = root.querySelector(".suite-unread");
  const list = dialog.querySelector("[data-notices]");
  const status = dialog.querySelector("[data-notice-status]");
  const all = dialog.querySelector("[data-read-all]");
  const more = dialog.querySelector("[data-more-notices]");

  function node(tag, contents) {
    const result = document.createElement(tag);
    result.textContent = contents;
    return result;
  }

  async function api(path = "", method = "GET") {
    const response = await fetch("/notifications" + path, {
      method,
      headers: {Authorization: "Bearer " + sessionStorage.getItem(suiteAuth.tokenKey)},
    });
    if (!response.ok) throw new Error();
    return response.status === 204 ? null : response.json();
  }

  function description(row, language) {
    const p = row.payload;
    if (row.kind === "account_approved") return "";
    if (row.kind === "registration") return p.username;
    const en = language === "en";
    const period = `${p.date} ${p.start.slice(0, 5)}–${p.end.slice(0, 5)}`;
    if (row.kind === "schedule_changed") return `${p.title}\n${period}`;
    const room = suiteI18n.name("room", {name: p.room, code: p.code, official_name_en: p.name_en}, language);
    const lines = [`${room} · ${period}`];
    if (row.kind === "reservation_rejected" && p.comment?.trim()) {
      lines.push(`${en ? "Review note" : "審核意見"}\n${p.comment}`);
    }
    if (row.kind.endsWith("_reminder")) {
      const returning = row.kind === "return_reminder";
      const deadline = (returning ? p.end : p.start).slice(0, 5);
      lines.push(`${en ? "Deadline (Taipei)" : "截止時間（臺灣時間）"} · ${p.date} ${deadline}`);
      if (p.items.length) {
        lines.push(p.items.map(item => `${suiteI18n.name("item", item, language)} × ${item.quantity}`).join(en ? ", " : "、"));
      }
    }
    return lines.join("\n");
  }

  const labels = {
    registration: "新帳號待審核",
    account_approved: "帳號已核准",
    reservation_requested: "新借用申請",
    reservation_approved: "借用已核准",
    reservation_rejected: "借用已退件",
    schedule_changed: "管理員已調整排課",
    pickup_reminder: "教室與物品領用提醒",
    return_reminder: "教室與物品歸還提醒",
  };

  function destination(row) {
    switch (row.kind) {
      case "registration": return `/spaces?account_review=${row.subject_id}`;
      case "account_approved": return "/spaces";
      case "reservation_requested": return `/ui?reservation=${row.subject_id}&pending=1`;
      case "schedule_changed": return `/calendar?schedule=${row.subject_id}&date=${row.payload.date}`;
      default: return `/ui?reservation=${row.subject_id}`;
    }
  }

  function card(row) {
    const item = document.createElement("li");
    item.classList.toggle("is-unread", !row.read_at);
    const title = node("strong", labels[row.kind] ?? "站內通知");
    const time = document.createElement("time");
    time.dateTime = row.created_at;
    suiteI18n.localized(time, lang => new Intl.DateTimeFormat(lang, {
      dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Taipei",
    }).format(new Date(row.created_at)));
    const descriptionLine = document.createElement("p");
    suiteI18n.localized(descriptionLine, lang => description(row, lang));
    const actions = document.createElement("div");
    actions.className = "suite-action-row";
    const link = node("a", ["registration", "reservation_requested"].includes(row.kind) ? "前往處理" : "查看紀錄");
    link.href = destination(row);
    link.className = "suite-action";
    link.addEventListener("click", async event => {
      if (row.read_at || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      try {
        await api(`/${row.id}/read`, "PATCH");
        location.assign(link.href);
      } catch {
        status.textContent = "無法更新通知，請重試。";
      }
    });
    actions.append(link);
    if (!row.read_at) {
      const read = node("button", "標為已讀");
      read.type = "button";
      read.className = "suite-action";
      read.addEventListener("click", () => mark(read, `/${row.id}/read`));
      actions.append(read);
    }
    item.append(title, time, descriptionLine, actions);
    return item;
  }

  async function mark(button, path) {
    button.disabled = true;
    try {
      await api(path, "PATCH");
      await refresh();
    } catch {
      status.textContent = "無法更新通知，請重試。";
      button.disabled = false;
    }
  }

  async function refresh({append = false, show = dialog.open} = {}) {
    if (!activeUser) return;
    const ticket = ++request;
    const accountVersion = generation;
    try {
      const data = await api(append && cursor ? `?before=${cursor}` : "");
      if (accountVersion !== generation || ticket !== request) return;
      badge.textContent = data.unread > 99 ? "99+" : String(data.unread);
      badge.hidden = !data.unread;
      all.disabled = !data.unread;
      if (show && dialog.open) {
        if (!append) list.replaceChildren();
        list.append(...data.notifications.map(card));
        cursor = data.next_before;
        more.hidden = !cursor;
        status.textContent = list.childElementCount ? "" : "目前沒有通知。";
      }
    } catch {
      if (show && accountVersion === generation && ticket === request) status.textContent = "無法載入通知。";
    }
  }

  bell.addEventListener("click", () => {
    dialog.showModal();
    status.textContent = "載入中…";
    refresh();
  });
  all.addEventListener("click", () => mark(all, "/read-all"));
  more.addEventListener("click", async () => {
    more.disabled = true;
    await refresh({append: true});
    more.disabled = false;
  });
  window.addEventListener("focus", () => refresh({show: false}));
  setInterval(() => { if (!document.hidden) refresh({show: false}); }, 60000);

  function mount(container) {
    container.prepend(root);
    document.body.append(dialog);
  }

  function render(user) {
    if (activeUser === user?.id) return;
    activeUser = user?.id ?? null;
    generation++;
    badge.hidden = true;
    root.hidden = !user;
    list.replaceChildren();
    more.hidden = true;
    if (!user && dialog.open) dialog.close();
    if (user) refresh({show: false});
  }

  return {mount, render};
})();
