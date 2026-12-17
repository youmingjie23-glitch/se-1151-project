const suiteAuth = (() => {
  const tokenKey = "se1151_access_token";
  const checking = Boolean(sessionStorage.getItem(tokenKey));
  const header = document.querySelector("[data-suite-header]");
  header.innerHTML = `
    <div class="suite-header-inner">
      <div class="suite-brand">暨大管院系統</div>
      <nav class="suite-nav" aria-label="切換系統模組">
        <a href="/spaces">空間查詢</a>
        <a href="/ui">預約借用</a>
        <a href="/calendar">課程排課</a>
      </nav>
      <div data-suite-auth></div>
    </div>
  `;
  header.querySelector(`a[href="${header.dataset.suiteHeader}"]`).setAttribute("aria-current", "page");
  const scrollTop = () => Math.max(0, window.scrollY);
  let lastScroll = scrollTop();
  let distance = 0;
  let framePending = false;
  const openHeaderControls = CSS.supports("selector(select:open)")
    ? ':focus-visible, [aria-expanded="true"], select:open'
    : ':focus-visible, [aria-expanded="true"]';
  window.addEventListener("scroll", () => {
    if (framePending) return;
    framePending = true;
    requestAnimationFrame(() => {
      framePending = false;
      const position = scrollTop();
      const change = position - lastScroll;
      lastScroll = position;
      if (position < header.offsetHeight || header.querySelector(openHeaderControls) ||
          document.querySelector(".suite-login-dialog[open], .suite-notification-dialog[open], .suite-review-dialog[open]")) {
        distance = 0;
        header.classList.remove("is-scroll-hidden");
        return;
      }
      if (change === 0) return;
      distance = Math.sign(distance) === Math.sign(change) ? distance + change : change;
      if (distance >= 24) {
        header.classList.add("is-scroll-hidden");
        distance = 0;
      } else if (distance <= -14) {
        header.classList.remove("is-scroll-hidden");
        distance = 0;
      }
    });
  }, {passive: true});

  const controls = document.querySelector("[data-suite-auth]");
  controls.classList.add("suite-auth-actions");
  controls.innerHTML = `
    <button id="btn-theme-toggle" class="suite-auth-button" type="button" aria-label="深色模式" aria-pressed="false">
      <span aria-hidden="true">☾</span>
    </button>
    <span class="suite-account" hidden></span>
    <button class="suite-auth-button" type="button" data-review-accounts hidden>帳號審核</button>
    <span class="suite-session-pending" role="status"${checking ? "" : " hidden"}>正在確認登入狀態…</span>
    <button class="suite-auth-button" type="button" data-open-suite-login${checking ? " hidden" : ""}>登入</button>
    <button class="suite-auth-button" type="button" data-suite-logout hidden>登出</button>
    <span class="suite-auth-error" role="status" hidden></span>
  `;

  const themeToggle = controls.querySelector("#btn-theme-toggle");
  const syncThemeToggle = () => {
    const dark = suiteTheme.current() === "dark";
    themeToggle.setAttribute("aria-pressed", String(dark));
    themeToggle.firstElementChild.textContent = dark ? "☀" : "☾";
  };
  themeToggle.addEventListener("click", () => suiteTheme.toggle());
  document.addEventListener("suite-theme-change", syncThemeToggle);
  syncThemeToggle();

  const dialog = document.createElement("dialog");
  dialog.className = "suite-login-dialog";
  dialog.setAttribute("aria-labelledby", "suite-login-title");
  dialog.innerHTML = `
    <form>
      <h2 id="suite-login-title">登入</h2>
      <label>帳號<input name="username" required minlength="3" maxlength="50" autocomplete="username" autofocus></label>
      <label>密碼<input name="password" type="password" required maxlength="128" autocomplete="current-password"></label>
      <p class="suite-auth-error" role="alert" hidden></p>
      <div class="suite-auth-actions">
        <button type="button" class="suite-action" data-cancel>取消</button>
        <button type="submit" class="suite-auth-button suite-auth-primary">登入</button>
      </div>
    </form>
  `;
  document.body.append(dialog);
  const form = dialog.querySelector("form");
  const formError = form.querySelector("[role=alert]");
  const submit = form.querySelector("[type=submit]");
  const account = controls.querySelector(".suite-account");
  const logout = controls.querySelector("[data-suite-logout]");
  const logoutError = controls.querySelector(".suite-auth-error");
  const login = controls.querySelector("[data-open-suite-login]");
  const pending = controls.querySelector(".suite-session-pending");

  const reviewButton = controls.querySelector("[data-review-accounts]");
  suiteNotifications.mount(controls);
  const reviewDialog = document.createElement("dialog");
  reviewDialog.className = "suite-confirm-dialog suite-review-dialog";
  reviewDialog.setAttribute("aria-labelledby", "suite-review-title");
  reviewDialog.innerHTML = `
    <div class="suite-review-heading">
      <h2 id="suite-review-title">待審帳號</h2>
      <form method="dialog"><button class="suite-action" type="submit">關閉</button></form>
    </div>
    <p data-review-status role="status"></p>
    <ul data-review-list></ul>
  `;
  document.body.append(reviewDialog);
  const reviewStatus = reviewDialog.querySelector("[data-review-status]");
  const reviewList = reviewDialog.querySelector("[data-review-list]");
  const requestedLabels = {student: "學生", teacher: "教師"};
  let loadingReviews = false;

  async function reviewRequest(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      headers: {
        Authorization: "Bearer " + sessionStorage.getItem(tokenKey),
        "Content-Type": "application/json",
      },
    });
    if (!response.ok) throw new Error();
    return response.json();
  }

  function reviewActions(applicant, row) {
    const actions = document.createElement("div");
    actions.className = "suite-action-row suite-review-actions";
    const addAction = (label, status, asTeacher = false) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = status === "approved"
        ? "suite-action suite-action--primary"
        : "suite-action suite-action--delete";
      button.textContent = label;
      actions.append(button);
      button.onclick = async () => {
        const buttons = actions.querySelectorAll("button");
        for (const control of buttons) control.disabled = true;
        reviewStatus.textContent = "";
        try {
          await reviewRequest(`/admin/users/${applicant.id}/review`, {
            method: "PATCH",
            body: JSON.stringify({status, approve_as_teacher: asTeacher}),
          });
          const next = row.nextElementSibling || row.previousElementSibling;
          row.remove();
          (next || reviewDialog.querySelector('form button')).focus();
          if (!reviewList.childElementCount) reviewStatus.textContent = "目前沒有待審帳號。";
        } catch {
          reviewStatus.textContent = "無法完成帳號審核，請重試。";
          for (const control of buttons) control.disabled = false;
        }
      };
    };
    addAction(applicant.requested_role === "teacher" ? "核准為一般使用者" : "核准", "approved");
    if (applicant.requested_role === "teacher") addAction("核准為教師", "approved", true);
    addAction("退件", "rejected");
    return actions;
  }

  async function loadReviews() {
    if (loadingReviews) return;
    loadingReviews = true;
    reviewList.replaceChildren();
    reviewStatus.textContent = "載入中…";
    try {
      const applicants = await reviewRequest("/admin/users/pending");
      for (const applicant of applicants) {
        const row = document.createElement("li");
        row.dataset.applicantId = applicant.id;
        row.tabIndex = -1;
        const applicantInfo = document.createElement("div");
        applicantInfo.className = "suite-review-applicant";
        const name = document.createElement("strong");
        name.textContent = applicant.username;
        name.dataset.originalText = "";
        const requestedRole = document.createElement("p");
        const role = document.createElement("span");
        role.textContent = requestedLabels[applicant.requested_role] ?? "未填寫";
        const label = document.createElement("span");
        label.textContent = "申請身分";
        requestedRole.append(label, ": ", role);
        applicantInfo.append(name, requestedRole);
        row.append(applicantInfo, reviewActions(applicant, row));
        reviewList.append(row);
      }
      reviewStatus.textContent = applicants.length ? "" : "目前沒有待審帳號。";
      const requested = new URLSearchParams(location.search).get("account_review");
      const target = Array.from(reviewList.children).find(row => row.dataset.applicantId === requested);
      if (target) {
        target.classList.add("suite-review-target");
        target.focus({preventScroll: true});
        target.scrollIntoView({block: "nearest"});
      }
    } catch {
      reviewStatus.textContent = "無法載入待審帳號。";
    } finally {
      loadingReviews = false;
    }
  }

  reviewButton.addEventListener("click", () => {
    reviewDialog.showModal();
    loadReviews();
  });

  function render(user) {
    const labels = {admin: "管理員", teacher: "教師", user: "一般使用者"};
    account.textContent = user ? `${user.username}（${labels[user.role] ?? user.role}）` : "";
    account.title = account.textContent;
    account.hidden = !user;
    reviewButton.hidden = user?.role !== "admin";
    suiteNotifications.render(user);
    if (!reviewButton.hidden) {
      const target = new URL(location.href);
      if (target.searchParams.has("account_review")) {
        if (!reviewDialog.open) reviewButton.click();
      }
    }
    if (reviewButton.hidden && reviewDialog.open) reviewDialog.close();
    pending.hidden = true;
    if (guest) guest.hidden = Boolean(user);
    login.hidden = Boolean(user);
    logout.hidden = !user;
  }

  const guest = document.querySelector("[data-suite-guest]");
  if (guest) {
    guest.hidden = checking;
    guest.classList.add("suite-guest-card");
    guest.setAttribute("aria-labelledby", "suite-guest-title");
    guest.innerHTML = `
      <h2 id="suite-guest-title">登入系統</h2>
      <p class="suite-guest-description"></p>
      <p class="suite-auth-error" role="status" data-suite-session-status></p>
      <div class="suite-auth-actions">
        <button class="suite-auth-button suite-auth-primary" type="button" data-open-suite-login>登入</button>
        <button class="suite-auth-button" type="button" aria-controls="suite-register-form" aria-expanded="false" data-register>註冊帳號</button>
      </div>
      <form id="suite-register-form" hidden>
        <h3>註冊帳號</h3>
        <p>帳號須經管理員審核通過後才能登入。</p>
        <label>帳號<input name="username" required minlength="3" maxlength="50" autocomplete="username"></label>
        <label>密碼<input name="password" type="password" required minlength="12" maxlength="128" autocomplete="new-password"></label>
        <label>申請身分<select name="requested_role" required>
          <option value="">選擇申請身分</option>
          <option value="student">學生</option>
          <option value="teacher">教師</option>
        </select></label>
        <p class="suite-auth-error" role="alert" hidden></p>
        <button class="suite-action suite-action--primary" type="submit">送出註冊</button>
      </form>
      <p class="suite-register-success" role="status" hidden></p>
    `;
    guest.querySelector(".suite-guest-description").textContent = guest.dataset.suiteGuest;
    const toggle = guest.querySelector("[data-register]");
    const register = guest.querySelector("form");
    const registerError = register.querySelector("[role=alert]");
    const success = guest.querySelector(".suite-register-success");
    const registerSubmit = register.querySelector("[type=submit]");
    toggle.addEventListener("click", () => {
      register.hidden = !register.hidden;
      toggle.setAttribute("aria-expanded", String(!register.hidden));
      if (!register.hidden) register.elements.username.focus();
    });
    register.addEventListener("submit", async event => {
      event.preventDefault();
      registerSubmit.disabled = true;
      registerError.hidden = true;
      success.hidden = true;
      try {
        const response = await fetch("/auth/register", {
          method: "POST",
          headers: {"Content-Type": "application/json"},
          body: JSON.stringify({
            username: register.elements.username.value.trim(),
            password: register.elements.password.value,
            requested_role: register.elements.requested_role.value,
          }),
        });
        const data = await response.json();
        if (!response.ok) {
          const detail = Array.isArray(data.detail) ? data.detail[0]?.msg : data.detail;
          throw new Error(typeof detail === "string" ? detail : "註冊失敗，請確認輸入資料。");
        }
        register.reset();
        register.hidden = true;
        toggle.setAttribute("aria-expanded", "false");
        toggle.focus();
        success.textContent = "帳號已註冊，請等待管理員核准後登入。";
        success.hidden = false;
      } catch (error) {
        registerError.textContent = error instanceof TypeError ? "無法連線，請再試一次。" : error.message;
        registerError.hidden = false;
      } finally {
        registerSubmit.disabled = false;
      }
    });
  }

  for (const button of document.querySelectorAll("[data-open-suite-login]")) {
    button.addEventListener("click", () => {
      form.reset();
      formError.hidden = true;
      dialog.showModal();
    });
  }
  dialog.querySelector("[data-cancel]").addEventListener("click", () => dialog.close());

  form.addEventListener("submit", async event => {
    event.preventDefault();
    submit.disabled = true;
    formError.hidden = true;
    try {
      const response = await fetch("/auth/login", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify({
          username: form.elements.username.value.trim(),
          password: form.elements.password.value,
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(typeof result.detail === "string" ? result.detail : "登入失敗，請確認帳號與密碼。");
      }
      sessionStorage.setItem(tokenKey, result.access_token);
      location.reload();
    } catch (error) {
      formError.textContent = error instanceof TypeError ? "無法連線，請再試一次。" : error.message;
      formError.hidden = false;
    } finally {
      submit.disabled = false;
    }
  });

  logout.addEventListener("click", async () => {
    logout.disabled = true;
    logoutError.hidden = true;
    try {
      const token = sessionStorage.getItem(tokenKey);
      if (token) {
        const response = await fetch("/auth/logout", {
          method: "POST",
          headers: {Authorization: "Bearer " + token},
        });
        if (!response.ok && response.status !== 401) throw new Error();
      }
      sessionStorage.removeItem(tokenKey);
      location.reload();
    } catch {
      logoutError.textContent = "登出失敗，請再試一次。";
      logoutError.hidden = false;
    } finally {
      logout.disabled = false;
    }
  });

  // A restored history entry may have rendered a different session.
  window.addEventListener("pageshow", event => {
    if (event.persisted) location.reload();
  });

  return {tokenKey, dialog, render};
})();

const suiteConfirmDelete = (() => {
  const dialog = document.createElement("dialog");
  dialog.className = "suite-confirm-dialog";
  dialog.setAttribute("aria-labelledby", "suite-confirm-delete-title");
  dialog.setAttribute("aria-describedby", "suite-confirm-delete-message");
  dialog.innerHTML = `
    <form method="dialog">
      <h2 id="suite-confirm-delete-title">刪除確認</h2>
      <p id="suite-confirm-delete-message" data-confirm-message></p>
      <div class="suite-action-row">
        <button class="suite-action" type="submit" value="cancel" autofocus>取消</button>
        <button class="suite-action suite-action--confirm-delete" type="submit" value="delete">確認刪除</button>
      </div>
    </form>
  `;
  document.body.append(dialog);
  const message = dialog.querySelector("[data-confirm-message]");
  message.dataset.originalText = "";
  return text => {
    if (dialog.open) return Promise.resolve(false);
    message.textContent = suiteI18n.text(text);
    dialog.returnValue = "cancel";
    return new Promise(resolve => {
      dialog.addEventListener("close", () => resolve(dialog.returnValue === "delete"), {once: true});
      dialog.showModal();
    });
  };
})();
