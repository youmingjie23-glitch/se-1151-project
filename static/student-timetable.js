const studentTimetable = (() => {
  const section = document.createElement("section");
  section.className = "student-timetable";
  section.hidden = true;
  section.innerHTML = `
    <h2>我的課表</h2>
    <div class="timetable-layout">
      <div>
        <label>搜尋官方課程<input type="search" data-timetable-search></label>
        <ul class="timetable-results"></ul>
      </div>
      <div class="timetable-week">
        <p>拖曳課程到週課表，或使用「加入課表」。</p>
        <p role="status" data-timetable-status></p>
        <div class="timetable-scroll" tabindex="0" aria-label="個人週課表"><table></table></div>
        <ul class="timetable-unscheduled"></ul>
      </div>
    </div>`;
  document.getElementById("week").before(section);
  const search = section.querySelector("input");
  const results = section.querySelector(".timetable-results");
  const week = section.querySelector(".timetable-week");
  const table = week.querySelector("table");
  const unscheduled = week.querySelector(".timetable-unscheduled");
  const status = week.querySelector("[role=status]");
  const slots = new Map();
  let courses = [];
  let token = null;
  let dragging = null;
  let saving = false;

  function element(tag, text) {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }

  const heading = table.createTHead().insertRow();
  for (const label of ["節次", "週一", "週二", "週三", "週四", "週五", "週六", "週日"]) {
    heading.append(element("th", label));
  }
  const body = table.createTBody();
  for (const p of ncnuPeriods) {
    const row = body.insertRow();
    row.append(suiteI18n.original(element("th", `${p.code} · ${p.start}`)));
    for (let day = 1; day <= 7; day++) slots.set(day + p.code, row.insertCell());
  }

  function meetings(course) {
    const keys = new Set();
    for (const [, day, periods] of course.raw_time_code.toLowerCase().matchAll(/([1-7])\s*([a-mxyz]+)/g)) {
      for (const period of periods) if (slots.has(day + period)) keys.add(day + period);
    }
    return keys;
  }

  function highlight(course) {
    for (const cell of slots.values()) cell.classList.remove("timetable-preview");
    if (course) for (const key of meetings(course)) slots.get(key).classList.add("timetable-preview");
  }

  function card(course, selected) {
    const row = element("div", "");
    row.className = "timetable-card";
    row.dataset.courseId = course.id;
    row.append(suiteI18n.original(element("strong", course.title)));
    const button = element("button", selected ? "移除課程" : "加入課表");
    button.type = "button";
    button.className = "suite-action";
    button.onclick = () => change(course, !selected);
    if (!selected) {
      row.draggable = true;
      row.addEventListener("dragstart", event => {
        dragging = course;
        event.dataTransfer.setData("text/plain", String(course.id));
        event.dataTransfer.effectAllowed = "copy";
        highlight(course);
      });
      row.addEventListener("dragend", () => {
        dragging = null;
        highlight(null);
      });
      row.append(suiteI18n.original(element("small",
        [course.course_code, course.section, course.raw_time_code, course.raw_teachers].filter(Boolean).join(" · "))));
    }
    row.append(button);
    return row;
  }

  function renderResults() {
    results.replaceChildren();
    const query = search.value.trim().toLowerCase();
    for (const course of courses) {
      const text = [course.course_code, course.title, course.raw_teachers].join(" ").toLowerCase();
      if (course.selected || !text.includes(query)) continue;
      const li = element("li", "");
      li.append(card(course, false));
      results.append(li);
    }
    if (!results.childElementCount) results.append(element("li", "沒有符合的課程。"));
  }

  function renderWeek() {
    for (const cell of slots.values()) {
      cell.replaceChildren();
      cell.classList.remove("timetable-conflict");
    }
    unscheduled.replaceChildren();
    for (const course of courses.filter(c => c.selected)) {
      const times = meetings(course);
      for (const key of times) slots.get(key).append(card(course, true));
      if (!times.size) {
        const li = element("li", "");
        li.append(element("span", "未公布可辨識的上課時段"), card(course, true));
        unscheduled.append(li);
      }
    }
    for (const cell of slots.values()) {
      if (cell.childElementCount > 1) {
        cell.classList.add("timetable-conflict");
        cell.prepend(element("strong", "衝堂"));
      }
    }
  }

  async function change(course, select) {
    if (!token || saving) return;
    saving = true;
    const session = token;
    try {
      const response = await fetch(`/student-timetable/${course.id}`, {
        method: select ? "PUT" : "DELETE",
        headers: {Authorization: "Bearer " + session},
      });
      if (!response.ok) throw new Error();
      if (token !== session) return;
      course.selected = select;
      renderResults();
      renderWeek();
      status.textContent = select ? "已加入課表。" : "已移除課程。";
    } catch {
      if (token === session) status.textContent = "無法儲存課表，請重試。";
    } finally {
      saving = false;
    }
  }

  week.addEventListener("dragover", event => {
    if (!dragging) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  });
  week.addEventListener("drop", event => {
    if (!dragging) return;
    event.preventDefault();
    const course = dragging;
    dragging = null;
    highlight(null);
    change(course, true);
  });
  search.addEventListener("input", renderResults);

  async function open(account, session) {
    token = account?.role === "user" ? session : null;
    section.hidden = !token;
    if (!token) return;
    status.textContent = "載入中…";
    try {
      const response = await fetch("/student-timetable", {headers: {Authorization: "Bearer " + session}});
      if (!response.ok) throw new Error();
      const rows = await response.json();
      if (token !== session) return;
      courses = rows;
      renderResults();
      renderWeek();
      status.textContent = "";
    } catch {
      if (token === session) status.textContent = "無法載入我的課表。";
    }
  }
  return {open};
})();
